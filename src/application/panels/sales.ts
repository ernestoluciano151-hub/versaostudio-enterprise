// Painel do Comercial (ADR-036 N4 e N5) e as metas que o titular define (Centro de Comando › Metas). O painel é
// pessoal: os negócios de que a pessoa é responsável. Os valores exigem `finance:amounts` (o comercial tem-no só
// para os seus, 🔒); o feed recebe a mudança de etapa sem valor. A passagem «ganho → produção» é da Fase 8.
import { z } from "zod";
import type { Actor } from "@/domain/identity/authorization";
import {
  LEAD_STATUSES, type LeadStatus, NEGOTIATED_LEAD_STATUSES, OPEN_LEAD_STATUSES, commissionMinor, conversionPct, leadStageTargets, monthDateOf,
  parseMonth, parsePercentBps, targetPct,
} from "@/domain/panels/business";
import { parseAmountMinor } from "@/domain/panels/production";
import { luandaDay, luandaMonthStart } from "@/domain/panels/work";
import { fromLuandaLocal } from "@/domain/panels/production";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";
import {
  type Amount, type BusinessResult, type WriteOutcome, CONFLICT, FORBIDDEN, ID, NOT_FOUND, aoaOf, all, byCurrency, can, invalid, limited, noTags,
  type FormInput,
} from "./business-common";

// ── Portas ────────────────────────────────────────────────────────────────────────────────────

export const ACTIVITY_TYPES = ["CALL", "MEETING", "EMAIL", "WHATSAPP", "SITE_VISIT", "TASK", "NOTE"] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const ACTIVITY_TYPE_LABEL: Readonly<Record<ActivityType, string>> = {
  CALL: "Chamada", MEETING: "Reunião", EMAIL: "E-mail", WHATSAPP: "WhatsApp", SITE_VISIT: "Visita", TASK: "Tarefa", NOTE: "Nota",
};

export interface LeadCard {
  readonly id: string;
  readonly name: string;
  readonly company: string | null;
  readonly status: LeadStatus;
  readonly currency: string;
  /** Só com `finance:amounts`. */
  readonly estimatedValueMinor: bigint | null;
  readonly updatedAt: Date;
  readonly closedAt: Date | null;
  readonly nextFollowUpAt: Date | null;
}

export interface FollowUpRow {
  readonly id: string;
  readonly type: ActivityType;
  readonly subject: string;
  readonly dueAt: Date | null;
  readonly lead: { id: string; name: string } | null;
  readonly client: string | null;
}

export interface SalesKpiFacts {
  readonly negotiated: readonly Amount[];
  readonly wonThisMonth: readonly Amount[];
  readonly won90: number;
  readonly lost90: number;
  /** Pagamentos capturados no mês (menos o reembolsado) de clientes que a pessoa converteu. */
  readonly commissionBase: readonly Amount[];
  readonly target: { targetMinor: bigint; currency: string; commissionBps: number } | null;
}

export interface SellerTarget {
  readonly userId: string;
  readonly name: string;
  readonly target: { targetMinor: bigint; currency: string; commissionBps: number; setBy: string; updatedAt: Date } | null;
}

export interface SalesStore {
  kpis(actor: Actor, q: { ownerId: string; monthStart: Date; month: Date; since: Date }): Promise<SalesKpiFacts>;
  /** Os negócios da pessoa: abertos, e os fechados desde `closedSince`. */
  pipeline(actor: Actor, q: { ownerId: string; closedSince: Date; withValues: boolean }): Promise<LeadCard[]>;
  unassigned(actor: Actor, q: { take: number; withValues: boolean }): Promise<LeadCard[]>;
  followUps(actor: Actor, q: { userId: string; until: Date }): Promise<FollowUpRow[]>;
  pendingProposals(actor: Actor, requestedById: string): Promise<{ id: string; summary: string; createdAt: Date }[]>;
  leadFacts(actor: Actor, id: string): Promise<{ id: string; name: string; status: LeadStatus; ownerId: string | null } | null>;
  moveLead(actor: Actor, lead: { id: string; name: string; status: LeadStatus }, to: LeadStatus, request: StorageRequestContext): Promise<WriteOutcome>;
  setLeadValue(actor: Actor, leadId: string, valueMinor: bigint | null, request: StorageRequestContext): Promise<WriteOutcome>;
  claimLead(actor: Actor, leadId: string, request: StorageRequestContext): Promise<WriteOutcome>;
  addFollowUp(actor: Actor, f: { leadId: string; type: ActivityType; subject: string; dueAt: Date }): Promise<{ id: string }>;
  followUpFacts(actor: Actor, id: string): Promise<{ id: string; userId: string; done: boolean } | null>;
  completeFollowUp(actor: Actor, id: string): Promise<WriteOutcome>;
  sellers(actor: Actor, month: Date): Promise<SellerTarget[]>;
  setTarget(actor: Actor, t: { userId: string; month: Date; targetMinor: bigint; commissionBps: number }, request: StorageRequestContext): Promise<"ok" | "not_seller">;
}

export interface SalesDeps {
  readonly store: SalesStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

// ── Vistas ────────────────────────────────────────────────────────────────────────────────────

export const SALES_VIEW_LABEL = { pipeline: "Pipeline", seguimento: "Follow-ups", trabalho: "O meu trabalho" } as const;
export type SalesView = keyof typeof SALES_VIEW_LABEL;
export const SALES_VIEWS = Object.keys(SALES_VIEW_LABEL) as SalesView[];
export function parseSalesView(value: unknown): SalesView {
  return typeof value === "string" && Object.hasOwn(SALES_VIEW_LABEL, value) ? (value as SalesView) : "pipeline";
}

const DAY_MS = 86_400_000;
/** O painel comercial é de quem trabalha negócios: ver e mudar pedidos. */
const sells = (actor: Actor) => can(actor, "lead:read") && can(actor, "lead:update");
const seesValues = (actor: Actor) => can(actor, "finance:amounts");

// ── Leituras ──────────────────────────────────────────────────────────────────────────────────

export interface SalesKpis {
  readonly negotiated: readonly Amount[];
  readonly wonThisMonth: readonly Amount[];
  readonly target: { targetMinor: bigint; currency: string; commissionBps: number; pct: number | null } | null;
  readonly conversionPct: number | null;
  readonly closed90: number;
  readonly commission: { baseMinor: bigint; commissionMinor: bigint; bps: number } | null;
}

/** KPIs pessoais. Sem `finance:amounts`, só a taxa de conversão (sem valores). */
export async function loadSalesKpis(deps: SalesDeps, actor: Actor): Promise<{ kpis: SalesKpis; withValues: boolean } | null> {
  if (!sells(actor)) return null;
  const now = deps.clock.now();
  const f = await deps.store.kpis(actor, { ownerId: actor.userId, monthStart: luandaMonthStart(now), month: monthDateOf(now), since: new Date(now.getTime() - 90 * DAY_MS) });
  const withValues = seesValues(actor);
  const won = aoaOf(f.wonThisMonth);
  return {
    withValues,
    kpis: {
      negotiated: withValues ? byCurrency(f.negotiated) : [],
      wonThisMonth: withValues ? byCurrency(f.wonThisMonth) : [],
      target: withValues && f.target ? { ...f.target, pct: targetPct(f.target.targetMinor, won) } : null,
      conversionPct: conversionPct(f.won90, f.lost90),
      closed90: f.won90 + f.lost90,
      commission: withValues && f.target ? (() => {
        const base = aoaOf(f.commissionBase);
        return { baseMinor: base, commissionMinor: commissionMinor(base, f.target.commissionBps), bps: f.target.commissionBps };
      })() : null,
    },
  };
}

export interface SalesPipeline {
  readonly stages: readonly { status: LeadStatus; leads: readonly LeadCard[] }[];
  readonly unassigned: readonly LeadCard[] | null;
  readonly wonThisMonth: readonly LeadCard[];
  readonly withValues: boolean;
  /** Valores nos pedidos sem responsável: só quem vê todos (`finance:amounts` em toda a organização). */
  readonly unassignedWithValues: boolean;
  readonly canClaim: boolean;
}

export async function loadSalesPipeline(deps: SalesDeps, actor: Actor): Promise<SalesPipeline | null> {
  if (!sells(actor)) return null;
  const now = deps.clock.now();
  const withValues = seesValues(actor);
  const monthStart = luandaMonthStart(now);
  const leads = await deps.store.pipeline(actor, { ownerId: actor.userId, closedSince: new Date(Math.min(monthStart.getTime(), now.getTime() - 30 * DAY_MS)), withValues });
  const canClaim = all(actor, "lead:assign");
  // Sem responsável não é «seu»: com `finance:amounts` 🔒 (o comercial), sem valores.
  const unassignedWithValues = all(actor, "finance:amounts");
  return {
    stages: LEAD_STATUSES.map((status) => ({ status, leads: leads.filter((l) => l.status === status) })),
    unassigned: canClaim ? await deps.store.unassigned(actor, { take: 20, withValues: unassignedWithValues }) : null,
    wonThisMonth: leads.filter((l) => l.status === "WON" && l.closedAt && l.closedAt >= monthStart),
    withValues,
    unassignedWithValues,
    canClaim,
  };
}

export async function loadFollowUps(deps: SalesDeps, actor: Actor) {
  if (!sells(actor)) return null;
  const now = deps.clock.now();
  const rows = await deps.store.followUps(actor, { userId: actor.userId, until: luandaDay(now).end });
  const pendingProposals = can(actor, "proposal:read") ? await deps.store.pendingProposals(actor, actor.userId) : null;
  const leads = (await deps.store.pipeline(actor, { ownerId: actor.userId, closedSince: now, withValues: false })).filter((l) => (OPEN_LEAD_STATUSES as readonly LeadStatus[]).includes(l.status));
  return { followUps: rows, pendingProposals, leads };
}

// ── Escritas ──────────────────────────────────────────────────────────────────────────────────

async function ownLead(deps: SalesDeps, actor: Actor, id: string) {
  if (!ID.test(id)) return null;
  const lead = await deps.store.leadFacts(actor, id);
  // No painel pessoal só se mexe nos negócios de que se é responsável.
  return lead && lead.ownerId === actor.userId ? lead : null;
}

export async function moveLeadStage(deps: SalesDeps, actor: Actor, id: string, rawTo: string, request: StorageRequestContext): Promise<BusinessResult<{ status: LeadStatus }>> {
  if (!sells(actor)) return FORBIDDEN;
  if (!(LEAD_STATUSES as readonly string[]).includes(rawTo)) return invalid("Escolha uma etapa da lista.");
  const blocked = await limited(deps.limiter, actor, "sales", "write");
  if (blocked) return blocked;
  const lead = await ownLead(deps, actor, id);
  if (!lead) return NOT_FOUND;
  const to = rawTo as LeadStatus;
  if (!leadStageTargets(lead.status).includes(to)) return CONFLICT;
  const r = await deps.store.moveLead(actor, lead, to, request);
  return r === "ok" ? { ok: true, status: to } : CONFLICT;
}

export async function setLeadValue(deps: SalesDeps, actor: Actor, id: string, rawAmount: string, request: StorageRequestContext): Promise<BusinessResult> {
  if (!sells(actor) || !seesValues(actor)) return FORBIDDEN;
  const amount = parseAmountMinor(rawAmount);
  if (amount === null) return invalid("Valor inválido. Escreva, por exemplo, 500 000 ou 500 000,50.");
  const blocked = await limited(deps.limiter, actor, "sales", "write");
  if (blocked) return blocked;
  const lead = await ownLead(deps, actor, id);
  if (!lead) return NOT_FOUND;
  const r = await deps.store.setLeadValue(actor, lead.id, amount === "empty" ? null : amount, request);
  return r === "ok" ? { ok: true } : CONFLICT;
}

/** «Assumir» um pedido sem responsável (`lead:assign`). Dois ao mesmo tempo: só o primeiro fica. */
export async function claimLead(deps: SalesDeps, actor: Actor, id: string, request: StorageRequestContext): Promise<BusinessResult> {
  if (!sells(actor) || !all(actor, "lead:assign")) return FORBIDDEN;
  if (!ID.test(id)) return NOT_FOUND;
  const blocked = await limited(deps.limiter, actor, "sales", "write");
  if (blocked) return blocked;
  const lead = await deps.store.leadFacts(actor, id);
  if (!lead) return NOT_FOUND;
  if (lead.ownerId !== null) return CONFLICT;
  const r = await deps.store.claimLead(actor, id, request);
  return r === "ok" ? { ok: true } : CONFLICT;
}

export const followUpSchema = z.object({
  leadId: z.string().trim().regex(ID, "Escolha o negócio da lista."),
  type: z.enum(ACTIVITY_TYPES, { error: "Escolha o tipo." }),
  subject: z.string().trim().min(3, "Escreva o assunto (pelo menos 3 caracteres).").max(200, "Até 200 caracteres.").refine(noTags, "Sem os sinais < e >."),
  dueAt: z.string().trim().min(1, "Indique a data e a hora."),
});

export async function addFollowUp(deps: SalesDeps, actor: Actor, raw: FormInput<typeof followUpSchema>): Promise<BusinessResult<{ id: string }>> {
  if (!sells(actor)) return FORBIDDEN;
  const parsed = followUpSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const dueAt = fromLuandaLocal(parsed.data.dueAt);
  if (!dueAt) return invalid("Data ou hora inválida.");
  const now = deps.clock.now();
  if (dueAt.getTime() < luandaDay(now).start.getTime()) return invalid("O follow-up é para hoje ou para depois.");
  if (dueAt.getTime() > now.getTime() + 366 * DAY_MS) return invalid("Marque o follow-up para os próximos 12 meses.");
  const blocked = await limited(deps.limiter, actor, "sales", "write");
  if (blocked) return blocked;
  const lead = await ownLead(deps, actor, parsed.data.leadId);
  if (!lead) return invalid("Escolha um negócio seu da lista.");
  const r = await deps.store.addFollowUp(actor, { leadId: lead.id, type: parsed.data.type, subject: parsed.data.subject, dueAt });
  return { ok: true, id: r.id };
}

export async function completeFollowUp(deps: SalesDeps, actor: Actor, id: string): Promise<BusinessResult> {
  if (!sells(actor)) return FORBIDDEN;
  if (!ID.test(id)) return NOT_FOUND;
  const blocked = await limited(deps.limiter, actor, "sales", "write");
  if (blocked) return blocked;
  const f = await deps.store.followUpFacts(actor, id);
  if (!f || f.userId !== actor.userId) return NOT_FOUND;
  if (f.done) return CONFLICT;
  return (await deps.store.completeFollowUp(actor, id)) === "ok" ? { ok: true } : CONFLICT;
}

// ── Metas (Centro de Comando, só o titular) ───────────────────────────────────────────────────

export async function loadSalesTargets(deps: SalesDeps, actor: Actor, rawMonth: string | undefined): Promise<{ month: Date; sellers: SellerTarget[] } | null> {
  if (!all(actor, "sales:target") || !all(actor, "finance:amounts")) return null;
  const month = (rawMonth ? parseMonth(rawMonth) : null) ?? monthDateOf(deps.clock.now());
  return { month, sellers: await deps.store.sellers(actor, month) };
}

export const targetSchema = z.object({
  userId: z.string().trim().regex(ID, "Escolha o comercial."),
  month: z.string().trim().min(1, "Indique o mês."),
  target: z.string().trim().min(1, "Indique a meta em Kz."),
  commission: z.string().trim().min(1, "Indique a comissão em %."),
});

export async function setSalesTarget(deps: SalesDeps, actor: Actor, raw: FormInput<typeof targetSchema>, request: StorageRequestContext): Promise<BusinessResult> {
  if (!all(actor, "sales:target") || !all(actor, "finance:amounts")) return FORBIDDEN;
  const parsed = targetSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const month = parseMonth(parsed.data.month);
  if (!month) return invalid("Mês inválido.");
  // Metas do mês corrente e dos seguintes: o passado fica como estava (a comissão já foi calculada com ele).
  if (month < monthDateOf(deps.clock.now())) return invalid("Só se define a meta do mês corrente ou dos seguintes.");
  const target = parseAmountMinor(parsed.data.target);
  if (target === null || target === "empty") return invalid("Meta inválida. Escreva, por exemplo, 2 000 000.");
  const bps = parsePercentBps(parsed.data.commission);
  if (bps === null) return invalid("Comissão inválida: de 0 a 100 %, por exemplo 5 ou 2,5.");
  const blocked = await limited(deps.limiter, actor, "sales", "write");
  if (blocked) return blocked;
  const r = await deps.store.setTarget(actor, { userId: parsed.data.userId, month, targetMinor: target, commissionBps: bps }, request);
  return r === "ok" ? { ok: true } : invalid("Escolha um comercial activo da lista.");
}

export { NEGOTIATED_LEAD_STATUSES };
