// Casos de uso dos entregáveis no backoffice (ADR-027): listar, ver, retirar do cliente, tirar um
// ficheiro e eliminar. Cada um autoriza com requirePermission (rbac.md, «Ficheiros e entregas»);
// as alterações passam pelo limite por utilizador (Redis, falha fechada), como a biblioteca.
import { type Actor, ForbiddenError, requirePermission, scopeOf } from "@/domain/identity/authorization";
import type { Permission, Scope } from "@/domain/identity/permissions";
import {
  type ClientView, DELIVERABLE_STATUSES, type DeleteMode, canDetachFile, canWithdraw, clientView, deleteConfirmed, deleteMode,
} from "@/domain/delivery/deliverable-admin";
import { LIBRARY_PAGE_SIZE, decodeCursor, encodeCursor, purgeDateFor } from "@/domain/storage/library";
import { z } from "zod";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";
import type {
  DeliverableChangeOutcome, DeliverableDetail, DeliverableFilters, DeliverableFinance, DeliverableOptions, DeliverableRow, DeliverableStore,
} from "./ports";

export interface DeliverableDeps {
  readonly store: DeliverableStore;
  readonly clock: { now(): Date };
  readonly limiter: RateLimiter;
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
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number };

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
  readonly cursor?: string;
}

const idParam = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

/** Filtros válidos; um valor inválido é ignorado (a página nunca falha por um URL mexido). */
export function parseDeliverableQuery(raw: RawDeliverableQuery): DeliverableFilters {
  const pick = <T>(schema: z.ZodType<T>, value: string | undefined): T | null => {
    const r = schema.safeParse(value);
    return r.success ? r.data : null;
  };
  return {
    status: pick(z.enum(DELIVERABLE_STATUSES), raw.estado),
    clientId: pick(idParam, raw.cliente),
    projectId: pick(idParam, raw.projecto),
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
    balances: finance.balances, hasIssuedInvoice: finance.hasIssuedInvoice, now: deps.clock.now(),
  });
  const canSeeFinance = scopeOf(actor, "ledger:read") !== null;
  return {
    ok: true,
    page: { deliverable: d, clientView: view, finance: canSeeFinance ? finance : null, deleteMode: deleteMode(d, d.hasAccessLogs) },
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

/** D2: eliminar, com o título escrito. Só OWNER e ADMIN (deliverable:delete). */
export async function deleteDeliverable(
  deps: DeliverableDeps, actor: Actor, id: string, typedTitle: string, request: StorageRequestContext,
): Promise<DeliverableResult<{ mode: DeleteMode; files: number; filePurgeAt: Date }>> {
  const scope = await allowedChange(deps, actor, "deliverable:delete");
  if (denied(scope)) return scope;
  const d = await deps.store.find(actor, scope, id);
  if (!d) return { ok: false, code: "not_found" };
  if (deleteMode(d, d.hasAccessLogs) === null) return { ok: false, code: "already_purged" };
  if (!deleteConfirmed(d.title, typedTitle)) return { ok: false, code: "confirmation_mismatch" };
  const filePurgeAt = purgeDateFor(deps.clock.now());
  const r = await deps.store.remove(actor, scope, id, typedTitle, filePurgeAt, request);
  switch (r.outcome) {
    case "ok": return { ok: true, mode: r.mode, files: r.files, filePurgeAt };
    case "not_found": return { ok: false, code: "not_found" };
    case "not_allowed": return { ok: false, code: "already_purged" };
    case "confirmation_mismatch": return { ok: false, code: "confirmation_mismatch" };
    case "conflict": return { ok: false, code: "conflict" };
  }
}
