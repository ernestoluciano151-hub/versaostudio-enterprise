// Eliminação com autorização prévia (ADR-033 D2 e D3).
//
// - Quem tem a permissão de eliminar de um tipo (lead:delete, file:delete, file:purge, deliverable:delete) e
//   também deletion:approve (o OWNER) elimina já: a autorização fica registada como «directa», na mesma
//   transacção da eliminação.
// - Quem tem só a permissão de eliminar cria um pedido pendente. Nada se apaga até o OWNER aprovar.
// - Aprovar executa a eliminação em nome de quem aprova, com as regras de cada tipo, e regista a aprovação na
//   mesma transacção. Recusar, cancelar (quem pediu) e caducar (14 dias; o do titular dos dados não caduca).
// - A base repete o essencial: só um OWNER activo elimina com sessão, só com a autorização registada, e
//   ninguém decide o próprio pedido (migração 20261125090000).
// Cada caso de uso devolve um resultado; nunca lança por regra de negócio.
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import type { Permission } from "@/domain/identity/permissions";
import {
  DELETION_NOTE_MAX, DELETION_REASON_MESSAGES, type DeletionReasonInput, type DeletionStatus, type DeletionTarget, type RawDeletionReason,
  luandaDay, parseDeletionReason, pendingExpiry,
} from "@/domain/governance/deletion";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";

/** Como a eliminação foi autorizada. Os stores registam-na na transacção da própria eliminação. */
export type DeletionApproval =
  | { readonly kind: "direct"; readonly reason: DeletionReasonInput }
  | { readonly kind: "approve"; readonly requestId: string; readonly reason: DeletionReasonInput };

export interface DeletionRequestRow {
  readonly id: string;
  readonly entityType: DeletionTarget;
  readonly entityId: string;
  readonly reason: DeletionReasonInput;
  readonly status: DeletionStatus;
  readonly direct: boolean;
  readonly requestedById: string;
  readonly requestedByName: string;
  readonly decidedByName: string | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
  readonly expiresAt: Date | null;
  readonly createdAt: Date;
  /** O que se elimina, lido do registo enquanto existe (nome da pessoa, do ficheiro, título). */
  readonly label: string | null;
  /** Para o link no ecrã: o detalhe do ficheiro ou do entregável. */
  readonly href: string | null;
}

export type PendingSummary = { readonly requestId: string; readonly requestedByName: string; readonly createdAt: Date };

export interface DeletionRequestStore {
  /** Cria o pedido pendente (e o AuditLog «deletion.request»). Antes, marca como caducados os pendentes vencidos do mesmo registo. */
  create(actor: Actor, type: DeletionTarget, entityId: string, reason: DeletionReasonInput, expiresAt: Date | null, request: StorageRequestContext):
    Promise<{ id: string } | "duplicate" | "not_found">;
  get(actor: Actor, requestId: string): Promise<DeletionRequestRow | null>;
  /** Recusa (OWNER, não quem pediu) ou cancela (quem pediu). */
  decide(actor: Actor, requestId: string, decision: "REJECTED" | "CANCELLED", note: string | null, request: StorageRequestContext):
    Promise<"ok" | "not_found" | "conflict">;
  /** Pendentes primeiro (os do titular dos dados à frente) e as decisões recentes. Marca os vencidos como caducados. */
  list(actor: Actor, now: Date): Promise<{ pending: readonly DeletionRequestRow[]; recent: readonly DeletionRequestRow[] }>;
  /** Pedidos pendentes destes registos, para o ecrã de cada tipo. */
  pendingFor(actor: Actor, type: DeletionTarget, ids: readonly string[], now: Date): Promise<ReadonlyMap<string, PendingSummary>>;
  countPending(actor: Actor, now: Date): Promise<number>;
}

export interface DeletionDeps {
  readonly deletions: DeletionRequestStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

/** Pedir, aprovar, recusar, cancelar: por utilizador, como as outras alterações do backoffice. */
export const DELETION_RATE_LIMIT = { max: 30, windowSeconds: 60 } as const;

export const PERMISSION_FOR: Record<DeletionTarget, Permission> = {
  LEAD: "lead:delete",
  FILE: "file:delete",
  FILE_PURGE: "file:purge",
  DELIVERABLE: "deliverable:delete",
};

/** O OWNER (deletion:approve) elimina; quem tem só a permissão do tipo pede. A UI usa isto para o texto do botão. */
export function deletionMode(actor: Pick<Actor, "role" | "grants">, type: DeletionTarget): "direct" | "request" | null {
  if (!scopeOf(actor, PERMISSION_FOR[type])) return null;
  return scopeOf(actor, "deletion:approve") ? "direct" : "request";
}

/** Quem vê a página «Autorizações»: o OWNER e quem pode pedir alguma eliminação. */
export function canSeeDeletions(actor: Pick<Actor, "role" | "grants">): boolean {
  return scopeOf(actor, "deletion:approve") !== null || Object.values(PERMISSION_FOR).some((p) => scopeOf(actor, p) !== null);
}

export type ReasonResult = { readonly ok: true; readonly value: DeletionReasonInput } | { readonly ok: false; readonly code: "invalid_reason"; readonly message: string };

export function readReason(raw: RawDeletionReason, now: Date): ReasonResult {
  const r = parseDeletionReason(raw, luandaDay(now));
  return r.ok ? r : { ok: false, code: "invalid_reason", message: DELETION_REASON_MESSAGES[r.problem] };
}

export type RequestOutcome =
  | { readonly ok: true; readonly requestId: string }
  | { readonly ok: false; readonly code: "duplicate" | "not_found" | "rate_limited"; readonly retryAfterSeconds?: number };

/**
 * Cria o pedido pendente. Quem chama já confirmou a permissão do tipo, o registo e a confirmação escrita;
 * aqui só o limite por utilizador e o pedido (a base volta a confirmar que o registo existe).
 */
export async function requestDeletion(
  deps: DeletionDeps, actor: Actor, type: DeletionTarget, entityId: string, reason: DeletionReasonInput, request: StorageRequestContext,
): Promise<RequestOutcome> {
  const hit = await deps.limiter.hit(`deletions:${actor.userId}`, DELETION_RATE_LIMIT.max, DELETION_RATE_LIMIT.windowSeconds);
  if (!hit.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };
  const r = await deps.deletions.create(actor, type, entityId, reason, pendingExpiry(reason.reason, deps.clock.now()), request);
  return typeof r === "string" ? { ok: false, code: r } : { ok: true, requestId: r.id };
}

// ── Página «Autorizações» ───────────────────────────────────────────────────────────────────────

export type DeletionFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "not_pending" }
  | { readonly ok: false; readonly code: "own_request" }
  | { readonly ok: false; readonly code: "expired" }
  | { readonly ok: false; readonly code: "conflict" }
  | { readonly ok: false; readonly code: "invalid_note"; readonly message: string }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number }
  | { readonly ok: false; readonly code: "execution_failed"; readonly message: string };

export type DeletionResult<T = object> = ({ readonly ok: true } & T) | DeletionFailure;

export async function listDeletions(deps: DeletionDeps, actor: Actor):
  Promise<DeletionResult<{ pending: readonly DeletionRequestRow[]; recent: readonly DeletionRequestRow[]; canApprove: boolean }>> {
  if (!canSeeDeletions(actor)) return { ok: false, code: "forbidden" };
  const r = await deps.deletions.list(actor, deps.clock.now());
  return { ok: true, ...r, canApprove: scopeOf(actor, "deletion:approve") !== null };
}

export async function countPendingDeletions(deps: DeletionDeps, actor: Actor): Promise<number> {
  return scopeOf(actor, "deletion:approve") ? deps.deletions.countPending(actor, deps.clock.now()) : 0;
}

/** Executa a eliminação de um tipo, já autorizada. Ligado na composição aos casos de uso de cada tipo. */
export type DeletionExecutor = (actor: Actor, entityId: string, approval: DeletionApproval, request: StorageRequestContext) =>
  Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;

export interface ApprovalDeps extends DeletionDeps {
  readonly executors: Readonly<Record<DeletionTarget, DeletionExecutor>>;
}

async function limited(deps: DeletionDeps, actor: Actor): Promise<DeletionFailure | null> {
  const hit = await deps.limiter.hit(`deletions:${actor.userId}`, DELETION_RATE_LIMIT.max, DELETION_RATE_LIMIT.windowSeconds);
  return hit.allowed ? null : { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };
}

async function pendingRequest(deps: DeletionDeps, actor: Actor, requestId: string): Promise<DeletionRequestRow | DeletionFailure> {
  const row = await deps.deletions.get(actor, requestId);
  if (!row) return { ok: false, code: "not_found" };
  if (row.status !== "PENDING") return { ok: false, code: "not_pending" };
  if (row.expiresAt && row.expiresAt <= deps.clock.now()) return { ok: false, code: "expired" };
  return row;
}

const failed = (r: DeletionRequestRow | DeletionFailure): r is DeletionFailure => "ok" in r;

/** Aprovar (deletion:approve): elimina agora, em nome de quem aprova. Ninguém aprova o próprio pedido. */
export async function approveDeletion(deps: ApprovalDeps, actor: Actor, requestId: string, request: StorageRequestContext): Promise<DeletionResult<{ type: DeletionTarget }>> {
  if (!scopeOf(actor, "deletion:approve")) return { ok: false, code: "forbidden" };
  const limit = await limited(deps, actor);
  if (limit) return limit;
  const row = await pendingRequest(deps, actor, requestId);
  if (failed(row)) return row;
  if (row.requestedById === actor.userId) return { ok: false, code: "own_request" };
  const r = await deps.executors[row.entityType](actor, row.entityId, { kind: "approve", requestId: row.id, reason: row.reason }, request);
  if (!r.ok) return { ok: false, code: "execution_failed", message: r.message };
  return { ok: true, type: row.entityType };
}

/** Recusar (deletion:approve), com motivo opcional curto. */
export async function rejectDeletion(deps: DeletionDeps, actor: Actor, requestId: string, rawNote: string, request: StorageRequestContext): Promise<DeletionResult> {
  if (!scopeOf(actor, "deletion:approve")) return { ok: false, code: "forbidden" };
  const note = rawNote.trim();
  if ([...note].length > DELETION_NOTE_MAX) return { ok: false, code: "invalid_note", message: DELETION_REASON_MESSAGES.note_too_long };
  if (/[<>]/.test(note)) return { ok: false, code: "invalid_note", message: DELETION_REASON_MESSAGES.note_tags };
  const limit = await limited(deps, actor);
  if (limit) return limit;
  const row = await pendingRequest(deps, actor, requestId);
  if (failed(row)) return row;
  if (row.requestedById === actor.userId) return { ok: false, code: "own_request" };
  const r = await deps.deletions.decide(actor, requestId, "REJECTED", note || null, request);
  return r === "ok" ? { ok: true } : { ok: false, code: r };
}

/** Cancelar: só quem pediu, enquanto está pendente. */
export async function cancelDeletion(deps: DeletionDeps, actor: Actor, requestId: string, request: StorageRequestContext): Promise<DeletionResult> {
  if (!canSeeDeletions(actor)) return { ok: false, code: "forbidden" };
  const limit = await limited(deps, actor);
  if (limit) return limit;
  const row = await deps.deletions.get(actor, requestId);
  if (!row || row.requestedById !== actor.userId) return { ok: false, code: "not_found" };
  if (row.status !== "PENDING") return { ok: false, code: "not_pending" };
  const r = await deps.deletions.decide(actor, requestId, "CANCELLED", null, request);
  return r === "ok" ? { ok: true } : { ok: false, code: r };
}
