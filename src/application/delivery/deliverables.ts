// Casos de uso dos entregáveis no backoffice (ADR-027): listar, ver, retirar do cliente, tirar um
// ficheiro e eliminar. Cada um autoriza com requirePermission (rbac.md, «Ficheiros e entregas»);
// as alterações passam pelo limite por utilizador (Redis, falha fechada), como a biblioteca.
import { type Actor, ForbiddenError, requirePermission, scopeOf } from "@/domain/identity/authorization";
import type { Permission, Scope } from "@/domain/identity/permissions";
import {
  type ClientView, DELIVERABLE_STATUSES, type DeleteMode, type RetentionState, canDetachFile, canRelease, canRevokeRelease, canWithdraw, clientView,
  deleteConfirmed, deleteMode, parseRetentionDate, retentionState,
} from "@/domain/delivery/deliverable-admin";
import { LIBRARY_PAGE_SIZE, decodeCursor, encodeCursor, purgeDateFor } from "@/domain/storage/library";
import { z } from "zod";
import type { RateLimiter, ReleaseStore, StorageRequestContext } from "@/application/storage/ports";
import type { RawDeletionReason } from "@/domain/governance/deletion";
import {
  type DeletionApproval, type DeletionRequestStore, deletionMode, readReason, requestDeletion,
} from "@/application/governance/deletions";
import { type ReleaseResult, releaseDeliverable, revokeRelease } from "@/application/storage/download";
import type {
  DeliverableChangeOutcome, DeliverableDetail, DeliverableFilters, DeliverableFinance, DeliverableOptions, DeliverableRow, DeliverableStore,
} from "./ports";

export interface DeliverableDeps {
  readonly store: DeliverableStore;
  readonly clock: { now(): Date };
  readonly limiter: RateLimiter;
  /** A libertação administrativa (ST-6.3) já existente; a página só a chama (ADR-028). */
  readonly releases: ReleaseStore;
  /** ADR-033: os pedidos de eliminação de quem não é o OWNER. */
  readonly deletions: DeletionRequestStore;
}

export const DELIVERABLE_RATE_LIMIT = { max: 30, windowSeconds: 60 } as const;

export type DeliverableFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "not_published" }
  | { readonly ok: false; readonly code: "published" }
  | { readonly ok: false; readonly code: "already_purged" }
  | { readonly ok: false; readonly code: "confirmation_required" }
  | { readonly ok: false; readonly code: "confirmation_mismatch" }
  | { readonly ok: false; readonly code: "conflict" }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number }
  | { readonly ok: false; readonly code: "invalid_retention"; readonly reason: "invalid" | "not_future" | "too_far" }
  | { readonly ok: false; readonly code: "invalid_reason"; readonly message: string }
  | { readonly ok: false; readonly code: "not_protected" }
  | { readonly ok: false; readonly code: "already_released" }
  | { readonly ok: false; readonly code: "not_released" }
  | { readonly ok: false; readonly code: "already_requested" };

export type DeliverableResult<T = object> = ({ readonly ok: true } & T) | DeliverableFailure;

function allowed(actor: Actor, permission: Permission): Scope | DeliverableFailure {
  try {
    return requirePermission(actor, permission);
  } catch (error) {
    if (error instanceof ForbiddenError) return { ok: false, code: "forbidden" };
    throw error;
  }
}

const denied = (s: Scope | DeliverableFailure): s is DeliverableFailure => typeof s === "object";

async function allowedChange(deps: DeliverableDeps, actor: Actor, permission: Permission): Promise<Scope | DeliverableFailure> {
  const scope = allowed(actor, permission);
  if (denied(scope)) return scope;
  const hit = await deps.limiter.hit(`deliverables:admin:${actor.userId}`, DELIVERABLE_RATE_LIMIT.max, DELIVERABLE_RATE_LIMIT.windowSeconds);
  if (!hit.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };
  return scope;
}

// ── Listar (filtros no URL) ────────────────────────────────────────────────────────────────────

export interface RawDeliverableQuery {
  readonly estado?: string;
  readonly cliente?: string;
  readonly projecto?: string;
  /** «vencida»: só os que têm a data de retenção passada (ADR-028). */
  readonly retencao?: string;
  readonly cursor?: string;
}

const idParam = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

/** Filtros válidos; um valor inválido é ignorado (a página nunca falha por um URL mexido). */
export function parseDeliverableQuery(raw: RawDeliverableQuery): DeliverableFilters {
  const pick = <T>(schema: z.ZodType<T>, value: string | undefined): T | null => {
    const r = schema.safeParse(value);
    return r.success ? r.data : null;
  };
  const status = pick(z.enum(DELIVERABLE_STATUSES), raw.estado);
  return {
    status,
    clientId: pick(idParam, raw.cliente),
    projectId: pick(idParam, raw.projecto),
    // Um eliminado nunca tem a retenção «vencida»: o filtro cai com o estado «Eliminado».
    retention: raw.retencao === "vencida" && status !== "PURGED" ? "due" : null,
  };
}

export interface DeliverableListPage {
  readonly rows: readonly DeliverableRow[];
  readonly nextCursor: string | null;
  readonly options: DeliverableOptions;
  readonly filters: DeliverableFilters;
}

export async function listDeliverables(deps: DeliverableDeps, actor: Actor, raw: RawDeliverableQuery): Promise<DeliverableResult<{ page: DeliverableListPage }>> {
  const scope = allowed(actor, "deliverable:read");
  if (denied(scope)) return scope;
  const filters = parseDeliverableQuery(raw);
  const c = decodeCursor(raw.cursor);
  const [listing, options] = await Promise.all([
    deps.store.list(actor, scope, filters, c && { createdAt: c.uploadedAt, id: c.id }, LIBRARY_PAGE_SIZE),
    deps.store.options(actor, scope),
  ]);
  const last = listing.rows.at(-1);
  const nextCursor = listing.hasMore && last ? encodeCursor({ uploadedAt: last.createdAt, id: last.id }) : null;
  return { ok: true, page: { rows: listing.rows, nextCursor, options, filters } };
}

// ── Ver ─────────────────────────────────────────────────────────────────────────────────────────

export interface DeliverablePage {
  readonly deliverable: DeliverableDetail;
  /** O que o cliente vê agora (a mesma decisão do download). Sem valores. */
  readonly clientView: ClientView;
  /** D3 (ajustado a 21/11): saldo e factura só para quem tem ledger:read (OWNER, ADMIN, FINANCE). */
  readonly finance: DeliverableFinance | null;
  /** O que a eliminação faria agora (D2); null = já eliminado. */
  readonly deleteMode: DeleteMode | null;
  /** ADR-028: «due» = a data de retenção passou; pede revisão, nada se elimina sozinho. */
  readonly retention: RetentionState;
}

export async function getDeliverablePage(deps: DeliverableDeps, actor: Actor, id: string): Promise<DeliverableResult<{ page: DeliverablePage }>> {
  const scope = allowed(actor, "deliverable:read");
  if (denied(scope)) return scope;
  if (!idParam.safeParse(id).success) return { ok: false, code: "not_found" };
  const d = await deps.store.find(actor, scope, id);
  if (!d) return { ok: false, code: "not_found" };
  // Os factos financeiros carregam-se sempre (decidem a etiqueta), mas só saem para quem os pode ver.
  const finance = await deps.store.finance(actor, d.projectId);
  const view = clientView({
    status: d.status, publishedAt: d.publishedAt, accessType: d.accessType, isProtected: d.isProtected, expiresAt: d.expiresAt,
    downloadLimit: d.downloadLimit, downloadCount: d.downloadCount, released: d.releasedAt !== null,
    balances: finance.balances, hasRegisteredCharge: finance.hasRegisteredCharge, now: deps.clock.now(),
  });
  const canSeeFinance = scopeOf(actor, "ledger:read") !== null;
  return {
    ok: true,
    page: {
      deliverable: d, clientView: view, finance: canSeeFinance ? finance : null, deleteMode: deleteMode(d, d.hasAccessLogs),
      retention: retentionState(d, deps.clock.now()),
    },
  };
}

// ── Alterar ─────────────────────────────────────────────────────────────────────────────────────

function change(o: DeliverableChangeOutcome, notAllowed: DeliverableFailure): DeliverableResult {
  switch (o) {
    case "ok": return { ok: true };
    case "not_found": return { ok: false, code: "not_found" };
    case "not_allowed": return notAllowed;
    case "conflict": return { ok: false, code: "conflict" };
  }
}

/** D1: «Retirar do cliente» → ARCHIVED. Exige a confirmação marcada. */
export async function withdrawDeliverable(deps: DeliverableDeps, actor: Actor, id: string, confirmed: boolean, request: StorageRequestContext): Promise<DeliverableResult> {
  const scope = await allowedChange(deps, actor, "deliverable:publish");
  if (denied(scope)) return scope;
  if (!confirmed) return { ok: false, code: "confirmation_required" };
  const d = await deps.store.find(actor, scope, id);
  if (!d) return { ok: false, code: "not_found" };
  if (!canWithdraw(d)) return { ok: false, code: "not_published" };
  return change(await deps.store.withdraw(actor, scope, id, request), { ok: false, code: "not_published" });
}

/** Tirar um ficheiro: só com o entregável fora do cliente. O ficheiro fica na biblioteca. */
export async function detachDeliverableFile(deps: DeliverableDeps, actor: Actor, id: string, fileId: string, request: StorageRequestContext): Promise<DeliverableResult> {
  const scope = await allowedChange(deps, actor, "deliverable:publish");
  if (denied(scope)) return scope;
  const d = await deps.store.find(actor, scope, id);
  if (!d) return { ok: false, code: "not_found" };
  if (d.status === "PURGED") return { ok: false, code: "already_purged" };
  if (!canDetachFile(d)) return { ok: false, code: "published" };
  return change(await deps.store.detachFile(actor, scope, id, fileId, request), { ok: false, code: "published" });
}

/**
 * D2: eliminar, com o título escrito (deliverable:delete). ADR-033: o OWNER elimina já, com o motivo; os
 * outros criam um pedido que o OWNER aprova.
 */
export async function deleteDeliverable(
  deps: DeliverableDeps, actor: Actor, id: string, typedTitle: string, rawReason: RawDeletionReason, request: StorageRequestContext,
): Promise<DeliverableResult<{ requested: false; mode: DeleteMode; files: number; filePurgeAt: Date }> | { ok: true; requested: true; requestId: string }> {
  const scope = await allowedChange(deps, actor, "deliverable:delete");
  if (denied(scope)) return scope;
  const d = await deps.store.find(actor, scope, id);
  if (!d) return { ok: false, code: "not_found" };
  if (deleteMode(d, d.hasAccessLogs) === null) return { ok: false, code: "already_purged" };
  if (!deleteConfirmed(d.title, typedTitle)) return { ok: false, code: "confirmation_mismatch" };
  const reason = readReason(rawReason, deps.clock.now());
  if (!reason.ok) return reason;
  if (deletionMode(actor, "DELIVERABLE") === "request") {
    const r = await requestDeletion(deps, actor, "DELIVERABLE", id, reason.value, request);
    if (r.ok) return { ok: true, requested: true, requestId: r.requestId };
    if (r.code === "duplicate") return { ok: false, code: "already_requested" };
    if (r.code === "rate_limited") return { ok: false, code: "rate_limited", retryAfterSeconds: r.retryAfterSeconds ?? 60 };
    return { ok: false, code: "not_found" };
  }
  return runDeliverableDelete(deps, actor, id, typedTitle, { kind: "direct", reason: reason.value }, request);
}

/** A eliminação já autorizada. `typedTitle` null na aprovação de um pedido (o título foi confirmado ao pedir). */
export async function runDeliverableDelete(
  deps: DeliverableDeps, actor: Actor, id: string, typedTitle: string | null, approval: DeletionApproval, request: StorageRequestContext,
): Promise<DeliverableResult<{ requested: false; mode: DeleteMode; files: number; filePurgeAt: Date }>> {
  const scope = allowed(actor, "deliverable:delete");
  if (denied(scope)) return scope;
  const filePurgeAt = purgeDateFor(deps.clock.now());
  const r = await deps.store.remove(actor, scope, id, typedTitle, filePurgeAt, approval, request);
  switch (r.outcome) {
    case "ok": return { ok: true, requested: false, mode: r.mode, files: r.files, filePurgeAt };
    case "not_found": return { ok: false, code: "not_found" };
    case "not_allowed": return { ok: false, code: "already_purged" };
    case "confirmation_mismatch": return { ok: false, code: "confirmation_mismatch" };
    case "conflict": return { ok: false, code: "conflict" };
  }
}

// ── Retenção e libertação, na página (ADR-028) ──────────────────────────────────────────────────

/**
 * Marca (AAAA-MM-DD, dia de Luanda) ou tira (vazio) a data de retenção. Quem elimina é quem a marca:
 * deliverable:delete (OWNER, ADMIN). A data não elimina nada: chegada a data, o entregável aparece em
 * «Retenção vencida» e alguém decide, com a eliminação do ADR-027.
 */
export async function setDeliverableRetention(
  deps: DeliverableDeps, actor: Actor, id: string, rawDate: string, request: StorageRequestContext,
): Promise<DeliverableResult<{ purgeAt: Date | null }>> {
  const scope = await allowedChange(deps, actor, "deliverable:delete");
  if (denied(scope)) return scope;
  const parsed = parseRetentionDate(rawDate, deps.clock.now());
  if (!parsed.ok) return { ok: false, code: "invalid_retention", reason: parsed.reason };
  const d = await deps.store.find(actor, scope, id);
  if (!d) return { ok: false, code: "not_found" };
  if (d.status === "PURGED") return { ok: false, code: "already_purged" };
  const r = change(await deps.store.setRetention(actor, scope, id, parsed.purgeAt, request), { ok: false, code: "already_purged" });
  return r.ok ? { ok: true, purgeAt: parsed.purgeAt } : r;
}

function fromRelease(r: ReleaseResult): DeliverableResult {
  if (r.ok) return { ok: true };
  switch (r.code) {
    case "forbidden": return { ok: false, code: "forbidden" };
    case "not_found": return { ok: false, code: "not_found" };
    case "invalid_input": return { ok: false, code: "invalid_reason", message: r.message };
    case "conflict": return { ok: false, code: "conflict" };
  }
}

/**
 * «Libertar ao cliente» (ST-6.3): o cliente descarrega um entregável protegido sem o saldo liquidado.
 * Reutiliza releaseDeliverable (justificação de 10 a 500 caracteres, AuditLog CRITICAL com o saldo
 * do momento, nada financeiro alterado); aqui acrescentam-se o limite por utilizador e os estados
 * em que a página o oferece.
 */
export async function releaseFromDeliverablePage(deps: DeliverableDeps, actor: Actor, id: string, reason: string, request: StorageRequestContext): Promise<DeliverableResult> {
  const scope = await allowedChange(deps, actor, "deliverable:release");
  if (denied(scope)) return scope;
  const d = await deps.store.find(actor, scope, id);
  if (!d) return { ok: false, code: "not_found" };
  if (d.status === "PURGED") return { ok: false, code: "already_purged" };
  if (!d.isProtected) return { ok: false, code: "not_protected" };
  if (!canRelease(d)) return { ok: false, code: "already_released" };
  return fromRelease(await releaseDeliverable(deps.releases, actor, id, reason, request));
}

/** «Revogar a libertação»: volta a depender do saldo. Exige a confirmação marcada. */
export async function revokeFromDeliverablePage(deps: DeliverableDeps, actor: Actor, id: string, confirmed: boolean, request: StorageRequestContext): Promise<DeliverableResult> {
  const scope = await allowedChange(deps, actor, "deliverable:release");
  if (denied(scope)) return scope;
  if (!confirmed) return { ok: false, code: "confirmation_required" };
  const d = await deps.store.find(actor, scope, id);
  if (!d) return { ok: false, code: "not_found" };
  if (d.status === "PURGED") return { ok: false, code: "already_purged" };
  if (!canRevokeRelease(d)) return { ok: false, code: "not_released" };
  return fromRelease(await revokeRelease(deps.releases, actor, id, request));
}
