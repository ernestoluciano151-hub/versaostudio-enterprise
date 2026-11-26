// Painel do Administrador (ADR-034, Fase 5): tarefas da equipa (quadro e atribuição), calendário, equipamento,
// membros e auditoria. Sem valores financeiros: nenhuma porta daqui devolve dinheiro, e o painel não chama nada
// que o devolva. Cada vista só se lê com a permissão que a matriz dá; sem ela, vem null.
import { z } from "zod";
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import type { Permission, StaffRole } from "@/domain/identity/permissions";
import {
  type Alert, type CalendarItem, type EquipmentState, type OperationalFacts,
  equipmentState, groupByDay, operationalAlerts,
} from "@/domain/panels/command";
import { TASK_PRIORITIES, clip, luandaDay, type TaskPriority, type TaskStatus } from "@/domain/panels/work";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";

// ── Portas ────────────────────────────────────────────────────────────────────────────────────

export interface BoardTask {
  readonly id: string;
  readonly title: string;
  readonly status: TaskStatus;
  readonly priority: TaskPriority;
  readonly dueAt: Date | null;
  readonly assigneeId: string | null;
  readonly assignee: string | null;
  readonly project: string | null;
}

export interface MemberOption {
  readonly userId: string;
  readonly name: string;
  readonly role: StaffRole;
}

export interface ProjectOption {
  readonly id: string;
  readonly label: string;
}

export interface EquipmentRow {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly isActive: boolean;
  readonly periods: readonly { start: Date; end: Date; booking: string }[];
}

export interface MemberRow {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly role: StaffRole;
  readonly isActive: boolean;
  readonly twoFactor: boolean;
  readonly lastLoginAt: Date | null;
}

export interface AuditRow {
  readonly id: string;
  readonly at: Date;
  readonly actor: string | null;
  readonly action: string;
  readonly entityType: string;
  readonly severity: string;
}

export interface NewTask {
  readonly title: string;
  readonly description: string | null;
  readonly priority: TaskPriority;
  readonly dueAt: Date | null;
  readonly assigneeId: string | null;
  readonly projectId: string | null;
}

export interface AdminStore {
  alertFacts(actor: Actor, now: Date, scope: { tasks: boolean; projects: boolean; deletions: boolean; storage: boolean }): Promise<OperationalFacts>;
  /** Abertas e as concluídas desde `doneSince`. */
  boardTasks(actor: Actor, doneSince: Date): Promise<BoardTask[]>;
  members(actor: Actor): Promise<MemberOption[]>;
  openProjects(actor: Actor): Promise<ProjectOption[]>;
  calendar(actor: Actor, from: Date, to: Date, scope: { bookings: boolean; tasks: boolean; projects: boolean; meetings: boolean }): Promise<CalendarItem[]>;
  equipment(actor: Actor, from: Date, to: Date): Promise<EquipmentRow[]>;
  memberDirectory(actor: Actor): Promise<MemberRow[]>;
  audit(actor: Actor, take: number): Promise<AuditRow[]>;

  /** Projecto aberto da organização? */
  projectExists(actor: Actor, projectId: string): Promise<boolean>;
  createTask(actor: Actor, task: NewTask, assigneeName: string | null, request: StorageRequestContext): Promise<{ id: string }>;
  findOpenTask(actor: Actor, taskId: string): Promise<{ id: string; title: string; assigneeId: string | null } | null>;
  /** Muda o responsável se ainda for `from`; feed e aviso ao novo responsável. */
  reassign(actor: Actor, task: { id: string; title: string; assigneeId: string | null }, to: MemberOption | null, request: StorageRequestContext): Promise<"ok" | "conflict">;
}

export interface AdminDeps {
  readonly store: AdminStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

export const ADMIN_RATE_LIMITS = { task: { max: 30, windowSeconds: 600 } } as const;

export type AdminFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "invalid"; readonly message: string }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "conflict" }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number };

export type AdminResult<T = object> = ({ readonly ok: true } & T) | AdminFailure;

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const FORBIDDEN: AdminFailure = { ok: false, code: "forbidden" };
const all = (actor: Actor, p: Permission) => scopeOf(actor, p) === "all";
const DAY_MS = 86_400_000;

// ── Vistas ────────────────────────────────────────────────────────────────────────────────────

export const ADMIN_VIEWS = ["tarefas", "calendario", "equipamento", "pedidos", "equipa", "auditoria", "trabalho"] as const;
export type AdminView = (typeof ADMIN_VIEWS)[number];
export const ADMIN_VIEW_LABEL: Readonly<Record<AdminView, string>> = {
  tarefas: "Tarefas", calendario: "Calendário", equipamento: "Equipamento", pedidos: "Requisições", equipa: "Membros", auditoria: "Auditoria",
  trabalho: "O meu trabalho",
};

export function parseAdminView(value: unknown): AdminView {
  return typeof value === "string" && (ADMIN_VIEWS as readonly string[]).includes(value) ? (value as AdminView) : "tarefas";
}

export const BOARD_COLUMNS = ["TODO", "IN_PROGRESS", "REVIEW", "DONE"] as const satisfies readonly TaskStatus[];

export interface Board {
  readonly alerts: readonly Alert[];
  readonly columns: { status: (typeof BOARD_COLUMNS)[number]; tasks: BoardTask[] }[];
  /** Para atribuir: só com `task:assign` a toda a equipa. */
  readonly members: readonly MemberOption[] | null;
  readonly projects: readonly ProjectOption[] | null;
}

/** Quadro de tarefas da equipa: abertas e as concluídas nos últimos 7 dias. */
export async function loadBoard(deps: AdminDeps, actor: Actor): Promise<Board | null> {
  if (!all(actor, "task:read")) return null;
  const now = deps.clock.now();
  const facts = await deps.store.alertFacts(actor, now, {
    tasks: true, projects: all(actor, "project:read"), deletions: all(actor, "deletion:approve"), storage: scopeOf(actor, "org:read") !== null,
  });
  const tasks = await deps.store.boardTasks(actor, new Date(luandaDay(now).start.getTime() - 7 * DAY_MS));
  const canAssign = all(actor, "task:assign");
  const members = canAssign ? await deps.store.members(actor) : null;
  const projects = canAssign && all(actor, "project:read") ? await deps.store.openProjects(actor) : null;
  return {
    alerts: operationalAlerts(facts),
    columns: BOARD_COLUMNS.map((status) => ({ status, tasks: tasks.filter((t) => t.status === status) })),
    members, projects,
  };
}

export const CALENDAR_DAYS = 14;

/** Próximos 14 dias: captações (reservas), reuniões, prazos de tarefas e datas previstas de projectos. */
export async function loadCalendar(deps: AdminDeps, actor: Actor) {
  const scope = {
    bookings: all(actor, "booking:read"), tasks: all(actor, "task:read"), projects: all(actor, "project:read"), meetings: all(actor, "lead:read"),
  };
  if (!scope.bookings && !scope.tasks && !scope.projects && !scope.meetings) return null;
  const now = deps.clock.now();
  const from = luandaDay(now).start;
  const to = new Date(from.getTime() + CALENDAR_DAYS * DAY_MS);
  return groupByDay(await deps.store.calendar(actor, from, to, scope), now, CALENDAR_DAYS);
}

export interface EquipmentView {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly state: EquipmentState;
  readonly next: { start: Date; end: Date } | null;
  readonly upcoming: readonly { start: Date; end: Date; booking: string }[];
}

/** Inventário (recursos do tipo equipamento) com o estado agora e as reservas dos próximos 30 dias. */
export async function loadEquipment(deps: AdminDeps, actor: Actor): Promise<EquipmentView[] | null> {
  if (!all(actor, "resource:read") || !all(actor, "booking:read")) return null;
  const now = deps.clock.now();
  const rows = await deps.store.equipment(actor, now, new Date(now.getTime() + 30 * DAY_MS));
  return rows.map((r) => {
    const { state, next } = equipmentState(r.isActive, r.periods, now);
    return { id: r.id, name: r.name, description: r.description, state, next, upcoming: r.periods };
  });
}

export async function loadMemberDirectory(deps: AdminDeps, actor: Actor) {
  if (!all(actor, "user:read")) return null;
  return deps.store.memberDirectory(actor);
}

/** Os últimos 50 registos, sem o antes/depois (pode ter valores que o administrador não vê). */
export async function loadAudit(deps: AdminDeps, actor: Actor) {
  if (!all(actor, "audit:read")) return null;
  return deps.store.audit(actor, 50);
}

// ── Criar e atribuir tarefas ──────────────────────────────────────────────────────────────────

const noTags = (v: string) => !/[<>]/.test(v);
const optionalId = z.string().trim().transform((v) => (v ? v : null)).refine((v) => v === null || ID.test(v), "Escolha da lista.");

export const newTaskSchema = z.object({
  title: z.string().trim().min(3, "Escreva o título (pelo menos 3 caracteres).").max(200, "Até 200 caracteres.").refine(noTags, "Sem os sinais < e >."),
  description: z.string().trim().max(4000, "Até 4000 caracteres.").refine(noTags, "Sem os sinais < e >.").transform((v) => (v ? v : null)),
  priority: z.enum(TASK_PRIORITIES, { error: "Escolha a prioridade." }),
  due: z.string().trim().refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida."),
  assigneeId: optionalId,
  projectId: optionalId,
});

/** «2026-11-30» → o fim desse dia em Luanda (23:59, UTC+1). */
export function dueFromDate(value: string): Date | null {
  if (!value) return null;
  const d = new Date(`${value}T22:59:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? null : d;
}

export async function createTask(
  deps: AdminDeps, actor: Actor, raw: Record<keyof z.input<typeof newTaskSchema>, string>, request: StorageRequestContext,
): Promise<AdminResult<{ id: string }>> {
  if (!all(actor, "task:assign")) return FORBIDDEN;
  const parsed = newTaskSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "invalid", message: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const d = parsed.data;
  const dueAt = dueFromDate(d.due);
  if (d.due && !dueAt) return { ok: false, code: "invalid", message: "Data inválida." };
  if (dueAt && dueAt < luandaDay(deps.clock.now()).start) return { ok: false, code: "invalid", message: "O prazo não pode ser no passado." };
  const blocked = await deps.limiter.hit(`admin:task:${actor.userId}`, ADMIN_RATE_LIMITS.task.max, ADMIN_RATE_LIMITS.task.windowSeconds);
  if (!blocked.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: blocked.retryAfterSeconds };
  let assignee: MemberOption | null = null;
  if (d.assigneeId) {
    assignee = (await deps.store.members(actor)).find((m) => m.userId === d.assigneeId) ?? null;
    if (!assignee) return { ok: false, code: "invalid", message: "Escolha um membro activo da equipa." };
  }
  if (d.projectId && !(all(actor, "project:read") && (await deps.store.projectExists(actor, d.projectId)))) {
    return { ok: false, code: "invalid", message: "Escolha um projecto da lista." };
  }
  const created = await deps.store.createTask(
    actor, { title: d.title, description: d.description, priority: d.priority, dueAt, assigneeId: assignee?.userId ?? null, projectId: d.projectId }, assignee?.name ?? null, request,
  );
  return { ok: true, id: created.id };
}

export async function reassignTask(deps: AdminDeps, actor: Actor, taskId: string, rawAssignee: string, request: StorageRequestContext): Promise<AdminResult> {
  if (!all(actor, "task:assign")) return FORBIDDEN;
  if (!ID.test(taskId)) return { ok: false, code: "not_found" };
  const assigneeId = rawAssignee.trim();
  if (assigneeId && !ID.test(assigneeId)) return { ok: false, code: "invalid", message: "Escolha da lista." };
  const blocked = await deps.limiter.hit(`admin:task:${actor.userId}`, ADMIN_RATE_LIMITS.task.max, ADMIN_RATE_LIMITS.task.windowSeconds);
  if (!blocked.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: blocked.retryAfterSeconds };
  const task = await deps.store.findOpenTask(actor, taskId);
  if (!task) return { ok: false, code: "not_found" };
  let to: MemberOption | null = null;
  if (assigneeId) {
    to = (await deps.store.members(actor)).find((m) => m.userId === assigneeId) ?? null;
    if (!to) return { ok: false, code: "invalid", message: "Escolha um membro activo da equipa." };
  }
  if ((to?.userId ?? null) === task.assigneeId) return { ok: true };
  const r = await deps.store.reassign(actor, { ...task, title: clip(task.title, 200) }, to, request);
  return r === "ok" ? { ok: true } : { ok: false, code: "conflict" };
}

