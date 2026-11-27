// Centro de Comando do Titular (ADR-034, Fase 5). Cada secção só se lê com a permissão que a matriz dá
// (scopeOf), por isso o mesmo caso de uso serve a quem tiver outra combinação no futuro; sem a permissão, a
// secção vem null e a interface não a mostra. As decisões (aprovações, despesas), a leitura dos reportes e os
// comentários aos membros autorizam aqui e a base volta a impor quem decide (guardas da migração 011).
import { z } from "zod";
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import type { Permission, StaffRole } from "@/domain/identity/permissions";
import {
  type Alert, type MonthWindow, type OperationalFacts, type ProjectStatus, type RankRow,
  lastMonths, marginPct, operationalAlerts, pipelineCounts, rankMembers, workloadShares,
} from "@/domain/panels/command";
import { isSupervisable } from "@/domain/panels/access";
import { WORK_LIMITS, luandaMonthStart } from "@/domain/panels/work";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";

// ── Portas ────────────────────────────────────────────────────────────────────────────────────

export interface Amount {
  readonly currency: string;
  readonly amountMinor: bigint;
}

export interface KpiFacts {
  /** Facturas (INVOICE) emitidas no mês menos notas de crédito, por moeda. null sem `finance:amounts`. */
  readonly invoiced: readonly Amount[] | null;
  /** Despesas da equipa aprovadas no mês, por moeda. null sem `finance:amounts`. */
  readonly approvedExpenses: readonly Amount[] | null;
  readonly openLeads: number | null;
  readonly pendingProposals: number | null;
  readonly lateProjects: number | null;
  /** Tarefas concluídas no mês com prazo, e quantas a tempo. */
  readonly teamDeadlines: { readonly withDue: number; readonly onTime: number } | null;
}

export interface KpiScope {
  readonly finance: boolean;
  readonly leads: boolean;
  readonly projects: boolean;
  readonly proposals: boolean;
  readonly tasks: boolean;
}

export interface PendingApproval {
  readonly id: string;
  readonly kind: "PROPOSAL" | "QUOTE" | "FINAL_DELIVERABLE";
  readonly summary: string;
  readonly requestedBy: string;
  readonly requestedById: string;
  readonly createdAt: Date;
  /** Proposta (número e título) ou entregável (título). */
  readonly target: string | null;
}

export interface PendingExpense {
  readonly id: string;
  readonly category: string;
  readonly description: string;
  /** null quando quem vê não tem `finance:amounts`. */
  readonly amount: Amount | null;
  readonly spentOn: Date;
  readonly submittedBy: string;
  readonly submittedById: string;
  readonly project: string | null;
}

export interface UnreadReport {
  readonly id: string;
  readonly kind: "UPDATE" | "BLOCKER" | "APPROVAL_REQUEST";
  readonly urgent: boolean;
  readonly message: string;
  readonly author: string;
  readonly createdAt: Date;
  readonly attachment: { readonly id: string; readonly fileName: string } | null;
}

export interface LiveMember {
  readonly userId: string;
  readonly name: string;
  readonly role: StaffRole;
  readonly lastActivityAt: Date | null;
  readonly currentTask: string | null;
  readonly open: number;
  readonly overdue: number;
  readonly urgentReports: number;
}

export interface FeedItem {
  readonly id: string;
  readonly kind: string;
  readonly summary: string;
  readonly occurredAt: Date;
  readonly actorName: string | null;
  readonly actorRole: StaffRole | null;
}

export interface MonthTotals {
  readonly key: string;
  readonly revenueMinor: bigint;
  readonly costsMinor: bigint;
}

export type Decision = "approve" | "reject";

export interface CommandStore {
  kpis(actor: Actor, scope: KpiScope, monthStart: Date, now: Date): Promise<KpiFacts>;
  alertFacts(actor: Actor, now: Date, scope: { tasks: boolean; projects: boolean; deletions: boolean; storage: boolean }): Promise<OperationalFacts>;
  pendingApprovals(actor: Actor): Promise<PendingApproval[]>;
  pendingExpenses(actor: Actor, withAmounts: boolean): Promise<PendingExpense[]>;
  unreadReports(actor: Actor): Promise<UnreadReport[]>;
  projectsByStatus(actor: Actor): Promise<Partial<Record<ProjectStatus, number>>>;
  liveTeam(actor: Actor, now: Date): Promise<LiveMember[]>;
  feed(actor: Actor, role: StaffRole | null, take: number): Promise<FeedItem[]>;
  monthRanking(actor: Actor, monthStart: Date): Promise<RankRow[]>;
  /** Facturado (INVOICE − CREDIT_NOTE) e despesas aprovadas, em AOA, por mês. */
  revenueVsCosts(actor: Actor, months: readonly MonthWindow[]): Promise<MonthTotals[]>;

  /** Decide se ainda estiver pendente; AuditLog, feed e aviso a quem pediu na mesma transacção. */
  decideApproval(actor: Actor, id: string, decision: Decision, note: string | null, request: StorageRequestContext): Promise<"ok" | "not_found" | "own" | "conflict">;
  decideExpense(actor: Actor, id: string, decision: Decision, note: string | null, request: StorageRequestContext): Promise<"ok" | "not_found" | "own" | "conflict">;
  /** Marca o reporte como lido (pelo actor); devolve se mudou. */
  markReportRead(actor: Actor, id: string): Promise<boolean>;
  /** Membro activo da organização (não cliente), ou null. */
  findMember(actor: Actor, userId: string): Promise<{ userId: string; name: string; role: StaffRole } | null>;
  /** Notificação COMMENT ao membro, em nome do actor. */
  comment(actor: Actor, recipientId: string, text: string): Promise<void>;
}

export interface CommandDeps {
  readonly store: CommandStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

export const COMMAND_RATE_LIMITS = {
  decide: { max: 30, windowSeconds: 60 },
  comment: { max: 20, windowSeconds: 600 },
  read: { max: 60, windowSeconds: 60 },
} as const;

export type CommandFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "invalid"; readonly message: string }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "own" }
  | { readonly ok: false; readonly code: "conflict" }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number };

export type CommandResult<T = object> = ({ readonly ok: true } & T) | CommandFailure;

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const FORBIDDEN: CommandFailure = { ok: false, code: "forbidden" };
const all = (actor: Actor, p: Permission) => scopeOf(actor, p) === "all";

async function limited(deps: CommandDeps, actor: Actor, action: keyof typeof COMMAND_RATE_LIMITS): Promise<CommandFailure | null> {
  const { max, windowSeconds } = COMMAND_RATE_LIMITS[action];
  const hit = await deps.limiter.hit(`command:${action}:${actor.userId}`, max, windowSeconds);
  return hit.allowed ? null : { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };
}

// ── Ler ───────────────────────────────────────────────────────────────────────────────────────

export const COMMAND_VIEWS = ["geral", "equipa", "feed", "desempenho", "producao", "metas", "salarios", "trabalho"] as const;
export type CommandView = (typeof COMMAND_VIEWS)[number];
export const COMMAND_VIEW_LABEL: Readonly<Record<CommandView, string>> = {
  geral: "Visão geral", equipa: "Equipa ao vivo", feed: "Actividade", desempenho: "Desempenho", producao: "Produção", metas: "Metas", salarios: "Salários", trabalho: "O meu trabalho",
};

export function parseCommandView(value: unknown): CommandView {
  return typeof value === "string" && (COMMAND_VIEWS as readonly string[]).includes(value) ? (value as CommandView) : "geral";
}

export interface CommandOverview {
  readonly kpis: KpiFacts & { readonly marginPct: number | null; readonly onTimePct: number | null };
  readonly alerts: readonly Alert[];
  readonly approvals: readonly PendingApproval[] | null;
  readonly expenses: readonly PendingExpense[] | null;
  readonly reports: readonly UnreadReport[] | null;
  readonly pipeline: { key: string; label: string; count: number }[] | null;
}

const aoa = (rows: readonly Amount[] | null) => rows?.find((r) => r.currency === "AOA")?.amountMinor ?? 0n;

/** «Visão geral»: indicadores, alertas, a fila de aprovações, os reportes por ler e o pipeline. Em sequência (uma ligação de cada vez). */
export async function loadOverview(deps: CommandDeps, actor: Actor): Promise<CommandOverview> {
  const now = deps.clock.now();
  const finance = all(actor, "finance:amounts");
  const scope: KpiScope = {
    finance, leads: scopeOf(actor, "lead:read") !== null, projects: all(actor, "project:read"),
    proposals: all(actor, "proposal:read"), tasks: all(actor, "task:read"),
  };
  const kpis = await deps.store.kpis(actor, scope, luandaMonthStart(now), now);
  const facts = await deps.store.alertFacts(actor, now, {
    tasks: scope.tasks, projects: scope.projects, deletions: all(actor, "deletion:approve"), storage: scopeOf(actor, "org:read") !== null,
  });
  const approvals = all(actor, "approval:decide") ? await deps.store.pendingApprovals(actor) : null;
  const expenses = all(actor, "expense:approve") ? await deps.store.pendingExpenses(actor, finance) : null;
  const reports = all(actor, "report:read") ? await deps.store.unreadReports(actor) : null;
  const pipeline = scope.projects ? pipelineCounts(await deps.store.projectsByStatus(actor)) : null;
  const deadlines = kpis.teamDeadlines;
  return {
    kpis: {
      ...kpis,
      marginPct: finance ? marginPct(aoa(kpis.invoiced), aoa(kpis.approvedExpenses)) : null,
      onTimePct: deadlines && deadlines.withDue > 0 ? Math.round((deadlines.onTime / deadlines.withDue) * 100) : null,
    },
    alerts: operationalAlerts(facts),
    approvals, expenses, reports, pipeline,
  };
}

/** A fila das despesas por decidir, para quem as aprova (o titular no Centro de Comando, o financeiro no painel dele). */
export async function loadPendingExpenses(deps: CommandDeps, actor: Actor) {
  if (!all(actor, "expense:approve")) return null;
  return deps.store.pendingExpenses(actor, all(actor, "finance:amounts"));
}

/** «Equipa ao vivo»: precisa do feed da equipa e das tarefas de todos. */
export async function loadLiveTeam(deps: CommandDeps, actor: Actor) {
  if (!all(actor, "activity:read_team") || !all(actor, "task:read")) return null;
  return workloadShares(await deps.store.liveTeam(actor, deps.clock.now()));
}

export async function loadFeed(deps: CommandDeps, actor: Actor, role: StaffRole | null) {
  if (!all(actor, "activity:read_team")) return null;
  return deps.store.feed(actor, role, 60);
}

export interface PerformanceView {
  readonly ranking: ReturnType<typeof rankMembers<RankRow>> | null;
  /** null sem `analytics:financial` e `finance:amounts`. */
  readonly revenueVsCosts: (MonthTotals & { readonly label: string })[] | null;
}

export async function loadPerformance(deps: CommandDeps, actor: Actor): Promise<PerformanceView> {
  const now = deps.clock.now();
  const ranking = all(actor, "task:read") ? rankMembers(await deps.store.monthRanking(actor, luandaMonthStart(now))) : null;
  let revenueVsCosts: PerformanceView["revenueVsCosts"] = null;
  if (all(actor, "analytics:financial") && all(actor, "finance:amounts")) {
    const months = lastMonths(now, 6);
    const totals = new Map((await deps.store.revenueVsCosts(actor, months)).map((t) => [t.key, t]));
    revenueVsCosts = months.map((m) => ({ key: m.key, label: m.label, revenueMinor: totals.get(m.key)?.revenueMinor ?? 0n, costsMinor: totals.get(m.key)?.costsMinor ?? 0n }));
  }
  return { ranking, revenueVsCosts };
}

// ── Decidir ───────────────────────────────────────────────────────────────────────────────────

const noTags = (v: string) => !/[<>]/.test(v);

export const decisionSchema = z.object({
  decision: z.enum(["approve", "reject"], { error: "Escolha aprovar ou rejeitar." }),
  note: z.string().trim().max(300, "Até 300 caracteres.").refine(noTags, "Sem os sinais < e >.").transform((v) => (v ? v : null)),
}).refine((d) => d.decision === "approve" || d.note !== null, { message: "Para rejeitar, diga porquê (fica com quem pediu).", path: ["note"] });

async function decide(
  deps: CommandDeps, actor: Actor, permission: Permission, id: string, raw: { decision: string; note: string },
  run: (d: Decision, note: string | null) => Promise<"ok" | "not_found" | "own" | "conflict">,
): Promise<CommandResult<{ decision: Decision }>> {
  if (!all(actor, permission)) return FORBIDDEN;
  const parsed = decisionSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "invalid", message: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  if (!ID.test(id)) return { ok: false, code: "not_found" };
  const blocked = await limited(deps, actor, "decide");
  if (blocked) return blocked;
  // Aprovar não leva nota (a base apaga-a); rejeitar leva sempre.
  const note = parsed.data.decision === "reject" ? parsed.data.note : null;
  const r = await run(parsed.data.decision, note);
  return r === "ok" ? { ok: true, decision: parsed.data.decision } : { ok: false, code: r };
}

/** Propostas, orçamentos e entregáveis finais: só o titular (`approval:decide`), nunca o próprio pedido. */
export function decideApproval(deps: CommandDeps, actor: Actor, id: string, raw: { decision: string; note: string }, request: StorageRequestContext) {
  return decide(deps, actor, "approval:decide", id, raw, (d, note) => deps.store.decideApproval(actor, id, d, note, request));
}

/** Despesas: o titular e o gestor financeiro (`expense:approve`), nunca a própria. */
export function decideExpense(deps: CommandDeps, actor: Actor, id: string, raw: { decision: string; note: string }, request: StorageRequestContext) {
  return decide(deps, actor, "expense:approve", id, raw, (d, note) => deps.store.decideExpense(actor, id, d, note, request));
}

export async function markReportRead(deps: CommandDeps, actor: Actor, id: string): Promise<CommandResult> {
  if (!all(actor, "report:read")) return FORBIDDEN;
  if (!ID.test(id)) return { ok: false, code: "not_found" };
  const blocked = await limited(deps, actor, "read");
  if (blocked) return blocked;
  return (await deps.store.markReportRead(actor, id)) ? { ok: true } : { ok: false, code: "not_found" };
}

// ── Comentar (titular e administrador, a partir da supervisão) ────────────────────────────────

export const commentSchema = z.string().trim()
  .min(3, "Escreva o comentário (pelo menos 3 caracteres).")
  .max(WORK_LIMITS.notificationBody, `Até ${WORK_LIMITS.notificationBody} caracteres.`)
  .refine(noTags, "Sem os sinais < e >.");

/** Um comentário a um membro, que lhe chega às notificações. Quem supervisiona; nunca a si próprio. */
export async function commentOnMember(deps: CommandDeps, actor: Actor, memberId: string, raw: string): Promise<CommandResult> {
  if (!all(actor, "panel:supervise")) return FORBIDDEN;
  const text = commentSchema.safeParse(raw);
  if (!text.success) return { ok: false, code: "invalid", message: text.error.issues[0]?.message ?? "Dados inválidos." };
  if (!ID.test(memberId) || memberId === actor.userId) return { ok: false, code: "not_found" };
  const blocked = await limited(deps, actor, "comment");
  if (blocked) return blocked;
  const member = await deps.store.findMember(actor, memberId);
  if (!member) return { ok: false, code: "not_found" };
  // O comentário nasce da supervisão; o titular não é supervisionado (ADR-039).
  if (!isSupervisable(member.role)) return FORBIDDEN;
  await deps.store.comment(actor, member.userId, text.data);
  return { ok: true };
}
