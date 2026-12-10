// O trabalho de cada membro no seu painel (ADR-034, Fase 4): as tarefas, «O que fiz hoje», «Reportar ao
// Titular» e as notificações. Cada caso de uso autoriza com a matriz (requirePermission/scopeOf) e passa pelo
// limite por utilizador; a base volta a impor a organização (RLS), a autoria e o destinatário (guardas das
// migrações 011 e 012). Em supervisão só se lê, e só o que o supervisor pode ver da equipa toda.
import { z } from "zod";
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import type { Permission } from "@/domain/identity/permissions";
import {
  type MonthPerformance, type ReportKind, type TaskBuckets, type TaskPriority, type TaskStatus,
  REPORT_KINDS, TASK_STATUSES, TIME_LIMITS, WORK_LIMITS, bucketTasks, luandaDay, luandaMonthStart, luandaWeekStartDate, monthPerformance,
  parseDuration, taskStatusChange, workedOnFrom,
} from "@/domain/panels/work";
import type { RateLimiter } from "@/application/storage/ports";
import type { PanelView } from "./open-panel";

// ── Portas ────────────────────────────────────────────────────────────────────────────────────

export interface PanelTask {
  readonly id: string;
  readonly title: string;
  readonly status: TaskStatus;
  readonly priority: TaskPriority;
  readonly dueAt: Date | null;
  readonly completedAt: Date | null;
  readonly project: { readonly code: string; readonly name: string; readonly clientName: string } | null;
  /** Quem atribuiu; null quando foi o sistema (fluxo automático) ou já não é membro. */
  readonly assignedBy: string | null;
}

export interface TaskFacts {
  readonly id: string;
  readonly title: string;
  readonly status: TaskStatus;
  readonly assigneeId: string | null;
  /** Id do utilizador que criou, ou `system`. */
  readonly createdById: string;
}

export interface PanelActivity {
  readonly id: string;
  readonly kind: string;
  readonly summary: string;
  readonly occurredAt: Date;
}

export interface PanelNotification {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly body: string | null;
  /** Nome de quem a originou; null = sistema. */
  readonly from: string | null;
  readonly createdAt: Date;
  readonly readAt: Date | null;
  /** Onde abrir o registo do aviso (ADR-048: o pedido ou a conversa do cliente), quando há um ecrã para ele. */
  readonly href?: string | null;
}

export interface OwnFile {
  readonly id: string;
  readonly fileName: string;
  readonly sizeBytes: number;
}

export interface TimeEntryRow {
  readonly id: string;
  /** O dia (meia-noite UTC, como a coluna `@db.Date`). */
  readonly workedOn: Date;
  readonly minutes: number;
  readonly description: string | null;
}

export interface ReportDraft {
  readonly kind: ReportKind;
  readonly urgent: boolean;
  readonly message: string;
  readonly attachmentFileId: string | null;
}

export interface WorkStore {
  /** Tarefas de `assigneeId`: as abertas e as concluídas desde `doneSince`, por prazo (sem prazo no fim). */
  listTasks(actor: Actor, assigneeId: string, doneSince: Date): Promise<PanelTask[]>;
  findTask(actor: Actor, taskId: string): Promise<TaskFacts | null>;
  /**
   * Muda o estado se ainda for `task.status` (senão «conflict»), escreve TASK_STATUS no feed e avisa quem
   * criou a tarefa (se for outra pessoa, ainda membro activo). Tudo numa transacção.
   */
  changeTaskStatus(actor: Actor, task: TaskFacts, to: TaskStatus): Promise<"ok" | "conflict">;
  /** WORK_LOG no feed, em nome do actor. */
  logWork(actor: Actor, summary: string): Promise<void>;
  /** Actividade de `userId` desde `since`, mais recente primeiro (até 50). */
  listActivities(actor: Actor, userId: string, since: Date): Promise<PanelActivity[]>;
  lastActivityAt(actor: Actor, userId: string): Promise<Date | null>;
  /** Ficheiros que o actor enviou, concluídos, limpos e não eliminados (os 20 mais recentes). */
  listOwnFiles(actor: Actor): Promise<OwnFile[]>;
  /**
   * TeamReport, REPORT_SENT no feed (sem o texto: o feed lê-o quem não lê os reportes) e uma notificação a
   * cada OWNER activo que não seja o autor. Devolve quantos foram avisados.
   */
  sendReport(actor: Actor, draft: ReportDraft): Promise<{ notified: number }>;
  /** As notificações do actor (a base só lhe mostra as suas), mais recentes primeiro, e quantas por ler. */
  listNotifications(actor: Actor, take: number): Promise<{ items: PanelNotification[]; unread: number }>;
  /** Marca como lida uma (id) ou todas (null). Devolve quantas mudaram. */
  markNotificationsRead(actor: Actor, notificationId: string | null): Promise<number>;
  /** As horas de `userId` desde o dia `since` (inclusive), mais recentes primeiro (até 60). */
  listTimeEntries(actor: Actor, userId: string, since: Date): Promise<TimeEntryRow[]>;
  /**
   * TimeEntry em nome do actor e TIME_LOGGED no feed (só a duração: a descrição fica nas horas). «over_day»
   * quando a base recusa por passar das 24 h nesse dia.
   */
  logTime(actor: Actor, entry: { workedOn: Date; minutes: number; description: string | null }): Promise<"ok" | "over_day">;
}

export interface WorkDeps {
  readonly store: WorkStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

export const WORK_RATE_LIMITS = {
  status: { max: 60, windowSeconds: 60 },
  log: { max: 20, windowSeconds: 60 },
  report: { max: 10, windowSeconds: 600 },
  read: { max: 60, windowSeconds: 60 },
  time: { max: 30, windowSeconds: 600 },
} as const;

export type WorkFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "invalid"; readonly message: string }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "conflict" }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number };

export type WorkResult<T = object> = ({ readonly ok: true } & T) | WorkFailure;

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const FORBIDDEN: WorkFailure = { ok: false, code: "forbidden" };

async function limited(deps: WorkDeps, actor: Actor, action: keyof typeof WORK_RATE_LIMITS): Promise<WorkFailure | null> {
  const { max, windowSeconds } = WORK_RATE_LIMITS[action];
  const hit = await deps.limiter.hit(`panels:${action}:${actor.userId}`, max, windowSeconds);
  return hit.allowed ? null : { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };
}

const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? "Dados inválidos.";

// ── Ler o painel ──────────────────────────────────────────────────────────────────────────────

export interface MemberPanelData {
  readonly subjectId: string;
  /** null: quem vê não tem acesso às tarefas deste painel (a secção não aparece). */
  readonly tasks: (TaskBuckets<PanelTask> & { readonly performance: MonthPerformance }) | null;
  /** «O que fiz hoje»; null sem acesso. */
  readonly today: readonly PanelActivity[] | null;
  readonly lastActivityAt: Date | null;
  /** Só no próprio painel. */
  readonly notifications: { readonly items: readonly PanelNotification[]; readonly unread: number } | null;
  /** Anexos possíveis para o reporte (vazio quando não pode reportar ou não tem ficheiros). */
  readonly files: readonly OwnFile[];
  /** «Registo de horas» desta semana (desde segunda); null sem acesso. */
  readonly time: { readonly entries: readonly TimeEntryRow[]; readonly weekMinutes: number } | null;
  readonly can: { readonly updateTasks: boolean; readonly logWork: boolean; readonly report: boolean; readonly logTime: boolean };
}

type ReadableView = Extract<PanelView, { kind: "own" | "supervise" }>;

/** O que cada um vê no painel. No próprio, o que é seu; em supervisão, o que a matriz dá sobre toda a equipa. */
export async function loadMemberPanel(deps: WorkDeps, actor: Actor, view: ReadableView): Promise<MemberPanelData> {
  const own = view.kind === "own";
  const subjectId = own ? actor.userId : view.subject.userId;
  const scope = (p: Permission) => scopeOf(actor, p);
  const reach = (p: Permission) => (own ? scope(p) !== null : scope(p) === "all");

  const now = deps.clock.now();
  const canTasks = reach("task:read");
  // O próprio feed lê-o quem regista; o de outro, quem lê o da equipa.
  const canFeed = own ? scope("activity:log") !== null : scope("activity:read_team") === "all";
  const canReport = own && actor.role !== "OWNER" && scope("report:create") !== null;
  const canAttach = canReport && (scope("file:read") !== null || scope("file:upload") !== null);

  // Em sequência, não em paralelo: cada leitura é uma transacção curta, e um painel não deve ocupar várias
  // ligações do pool ao mesmo tempo (com a actualização automática da Fase 9, seriam muitas). Em paralelo, o e2e
  // com três browsers esgotou o pool (P2028) noutras páginas.
  const tasks = canTasks ? await deps.store.listTasks(actor, subjectId, luandaMonthStart(now)) : null;
  const today = canFeed ? await deps.store.listActivities(actor, subjectId, luandaDay(now).start) : null;
  const lastActivityAt = canFeed ? await deps.store.lastActivityAt(actor, subjectId) : null;
  const notifications = own ? await deps.store.listNotifications(actor, 20) : null;
  const files = canAttach ? await deps.store.listOwnFiles(actor) : [];
  // As próprias horas lê-as quem as regista (ou lê as suas); as de outro, quem lê as da equipa.
  const canTime = own ? scope("time:log") !== null || scope("time:read") !== null : scope("time:read") === "all";
  const entries = canTime ? await deps.store.listTimeEntries(actor, subjectId, luandaWeekStartDate(now)) : null;

  return {
    subjectId,
    tasks: tasks ? { ...bucketTasks(tasks, now), performance: monthPerformance(tasks, now) } : null,
    today,
    lastActivityAt,
    notifications,
    files,
    time: entries ? { entries, weekMinutes: entries.reduce((sum, e) => sum + e.minutes, 0) } : null,
    can: {
      updateTasks: own && canTasks && scope("task:update") !== null,
      logWork: own && scope("activity:log") !== null,
      report: canReport,
      logTime: own && scope("time:log") !== null,
    },
  };
}

// ── Mudar o estado de uma tarefa ──────────────────────────────────────────────────────────────

export async function updateTaskStatus(deps: WorkDeps, actor: Actor, taskId: string, rawStatus: string): Promise<WorkResult<{ status: TaskStatus }>> {
  const scope = scopeOf(actor, "task:update");
  if (!scope) return FORBIDDEN;
  const status = z.enum(TASK_STATUSES).safeParse(rawStatus);
  if (!status.success) return { ok: false, code: "invalid", message: "Escolha um estado da lista." };
  if (!ID.test(taskId)) return { ok: false, code: "not_found" };
  const blocked = await limited(deps, actor, "status");
  if (blocked) return blocked;

  const task = await deps.store.findTask(actor, taskId);
  if (!task) return { ok: false, code: "not_found" };
  // «own»: só as tarefas de que é responsável. Não diz se a tarefa existe.
  if (scope === "own" && task.assigneeId !== actor.userId) return { ok: false, code: "not_found" };
  const change = taskStatusChange(task.status, status.data, scopeOf(actor, "task:assign") === "all");
  if (change === "forbidden") return FORBIDDEN;
  if (change === "same") return { ok: true, status: task.status };
  const r = await deps.store.changeTaskStatus(actor, task, status.data);
  return r === "ok" ? { ok: true, status: status.data } : { ok: false, code: "conflict" };
}

// ── «O que fiz hoje» ──────────────────────────────────────────────────────────────────────────

const noTags = (v: string) => !/[<>]/.test(v);

export const workLogSchema = z.string().trim()
  .min(3, "Escreva o que fez (pelo menos 3 caracteres).")
  .max(WORK_LIMITS.workLog, `Até ${WORK_LIMITS.workLog} caracteres.`)
  .refine(noTags, "Sem os sinais < e >.");

export async function logWork(deps: WorkDeps, actor: Actor, raw: string): Promise<WorkResult> {
  if (!scopeOf(actor, "activity:log")) return FORBIDDEN;
  const summary = workLogSchema.safeParse(raw);
  if (!summary.success) return { ok: false, code: "invalid", message: firstIssue(summary.error) };
  const blocked = await limited(deps, actor, "log");
  if (blocked) return blocked;
  await deps.store.logWork(actor, summary.data);
  return { ok: true };
}

// ── Registo de horas ──────────────────────────────────────────────────────────────────────────

export const timeEntrySchema = z.object({
  day: z.string().trim(),
  duration: z.string().trim().min(1, "Indique a duração (por exemplo 1h30)."),
  description: z.string().trim().max(TIME_LIMITS.description, `Até ${TIME_LIMITS.description} caracteres.`).refine(noTags, "Sem os sinais < e >.")
    .transform((v) => (v ? v : null)),
});

/** Horas do próprio, num dia de hoje para trás (até 31 dias), no máximo 24 h por dia (a base soma). */
export async function logTime(deps: WorkDeps, actor: Actor, raw: z.input<typeof timeEntrySchema>): Promise<WorkResult<{ minutes: number }>> {
  if (!scopeOf(actor, "time:log")) return FORBIDDEN;
  const parsed = timeEntrySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "invalid", message: firstIssue(parsed.error) };
  const minutes = parseDuration(parsed.data.duration);
  if (minutes === null) return { ok: false, code: "invalid", message: "Duração como 45m, 1h30 ou 1:30 (até 24 horas)." };
  const day = workedOnFrom(parsed.data.day, deps.clock.now());
  if (!day.ok) return { ok: false, code: "invalid", message: day.message };
  const blocked = await limited(deps, actor, "time");
  if (blocked) return blocked;
  const r = await deps.store.logTime(actor, { workedOn: day.date, minutes, description: parsed.data.description });
  return r === "ok" ? { ok: true, minutes } : { ok: false, code: "invalid", message: "Esse dia já passa das 24 horas registadas." };
}

// ── «Reportar ao Titular» ─────────────────────────────────────────────────────────────────────

export const reportSchema = z.object({
  kind: z.enum(REPORT_KINDS, { error: "Escolha o tipo: actualização, bloqueio ou pedido de aprovação." }),
  urgent: z.boolean(),
  message: z.string().trim()
    .min(5, "Escreva a mensagem (pelo menos 5 caracteres).")
    .max(WORK_LIMITS.reportMessage, `Até ${WORK_LIMITS.reportMessage} caracteres.`)
    .refine(noTags, "Sem os sinais < e >."),
  attachmentFileId: z.string().regex(ID, "Escolha um ficheiro da lista.").nullable(),
});

export async function reportToOwner(
  deps: WorkDeps, actor: Actor, raw: { kind: string; urgent: boolean; message: string; attachmentFileId: string | null },
): Promise<WorkResult<{ notified: number }>> {
  // O titular não reporta a si próprio.
  if (actor.role === "OWNER" || !scopeOf(actor, "report:create")) return FORBIDDEN;
  const draft = reportSchema.safeParse(raw);
  if (!draft.success) return { ok: false, code: "invalid", message: firstIssue(draft.error) };
  const blocked = await limited(deps, actor, "report");
  if (blocked) return blocked;
  if (draft.data.attachmentFileId) {
    // A base volta a verificar (TeamReport_attachment_guard); aqui dá uma mensagem clara.
    const files = await deps.store.listOwnFiles(actor);
    if (!files.some((f) => f.id === draft.data.attachmentFileId)) return { ok: false, code: "invalid", message: "Escolha um ficheiro seu, já verificado, da lista." };
  }
  const r = await deps.store.sendReport(actor, draft.data);
  return { ok: true, notified: r.notified };
}

// ── Notificações ──────────────────────────────────────────────────────────────────────────────

/**
 * Marca como lida uma notificação do próprio (id) ou todas (null). Não há permissão na matriz: cada membro
 * da equipa (requireStaff) só toca nas suas, e a base só deixa o destinatário (política e guarda da 012).
 */
export async function markNotificationsRead(deps: WorkDeps, actor: Actor, notificationId: string | null): Promise<WorkResult<{ changed: number }>> {
  if (notificationId !== null && !ID.test(notificationId)) return { ok: false, code: "not_found" };
  const blocked = await limited(deps, actor, "read");
  if (blocked) return blocked;
  return { ok: true, changed: await deps.store.markNotificationsRead(actor, notificationId) };
}
