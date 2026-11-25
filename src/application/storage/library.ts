// Biblioteca de ficheiros (fase 7, ST-7.1 e ST-7.3; ADR-021, proposta aprovada a 20/11).
//
// Regras:
// - Ver (lista, detalhe, histórico): file:read; com âmbito «own», só os projectos atribuídos.
// - Renomear, categoria, mover, nova versão: file:update. Mover só entre projectos do mesmo cliente
//   (D2), o grupo inteiro de versões, e a quota é imposta pela base (trigger da fase 4).
// - Eliminar e restaurar: file:delete. Restaura-se durante 30 dias (D1); depois a tarefa horária
//   tira o objecto do R2. ADR-033: eliminar (e a eliminação definitiva) só o OWNER faz; quem tem a
//   permissão sem deletion:approve cria um pedido que o OWNER aprova. Restaurar não precisa de autorização.
// - Eliminação definitiva à mão: file:purge (só OWNER), de um ficheiro já eliminado, com o nome
//   escrito para confirmar. Primeiro a base (pedido, irreversível, AuditLog CRITICAL), depois o R2,
//   depois purgedAt. Se o R2 falhar, o pedido fica e a tarefa horária conclui.
// - Ficheiros de um entregável publicado não se movem nem se eliminam.
// - ADR-024: libertar o download de um ficheiro «não analisado» enviado por um cliente:
//   file:release_unscanned (só OWNER), com justificação; AuditLog CRITICAL. A base confirma o OWNER.
// - ADR-025: confirmar a partilha com o cliente de um «não analisado» da equipa: deliverable:publish
//   (quem partilha), com a confirmação explícita; AuditLog WARNING. A base confirma o membro activo.
// Cada caso de uso devolve um resultado; nunca lança por regra de negócio.
import { type Actor, ForbiddenError, requirePermission } from "@/domain/identity/authorization";
import type { Permission, Scope } from "@/domain/identity/permissions";
import {
  FILE_KINDS, LIBRARY_PAGE_SIZE, decodeCursor, encodeCursor, purgeConfirmed, purgeDateFor, renamedFileName,
} from "@/domain/storage/library";
import { SCAN_RELEASE_REASON } from "@/domain/storage/scan";
import type { DeletionReasonInput, RawDeletionReason } from "@/domain/governance/deletion";
import {
  type DeletionApproval, type DeletionRequestStore, deletionMode, readReason, requestDeletion,
} from "@/application/governance/deletions";
import { z } from "zod";
import {
  type FileChangeOutcome, type FileDetail, type HistoryEvent, type LibraryFilters, type LibraryOptions, type LibraryRow,
  type LibraryStore, type ObjectStorage, type PurgeStore, type RateLimiter, StorageError, StorageLimitError, type StorageRequestContext,
} from "./ports";

export interface LibraryDeps {
  readonly store: LibraryStore;
  readonly clock: { now(): Date };
  /** Fase 8 (ST-8.1): limite das alterações por utilizador (Redis; falha fechada). */
  readonly limiter: RateLimiter;
  /** ADR-033: os pedidos de eliminação de quem não é o OWNER. */
  readonly deletions: DeletionRequestStore;
}

/** ST-8.1: renomear, mover, categoria, eliminar, restaurar, eliminação definitiva, repetir a verificação. */
export const LIBRARY_RATE_LIMIT = { max: 60, windowSeconds: 60 } as const;

export interface PurgeDeps extends LibraryDeps {
  readonly storage: ObjectStorage;
}

export type LibraryFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "invalid_name"; readonly message: string }
  | { readonly ok: false; readonly code: "in_deliverable" }
  | { readonly ok: false; readonly code: "in_published_deliverable" }
  | { readonly ok: false; readonly code: "category_not_found" }
  | { readonly ok: false; readonly code: "other_client" }
  | { readonly ok: false; readonly code: "quota_exceeded"; readonly scope: "PROJECT" | "CLIENT" | "ORGANIZATION"; readonly freeBytes: bigint }
  | { readonly ok: false; readonly code: "not_deleted" }
  | { readonly ok: false; readonly code: "purge_requested" }
  | { readonly ok: false; readonly code: "confirmation_mismatch" }
  | { readonly ok: false; readonly code: "conflict" }
  | { readonly ok: false; readonly code: "blocked" }
  | { readonly ok: false; readonly code: "not_error" }
  | { readonly ok: false; readonly code: "not_releasable" }
  | { readonly ok: false; readonly code: "not_confirmable" }
  | { readonly ok: false; readonly code: "confirmation_required" }
  | { readonly ok: false; readonly code: "invalid_reason"; readonly message: string }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number }
  | { readonly ok: false; readonly code: "already_requested" };

export type LibraryResult<T = object> = ({ readonly ok: true } & T) | LibraryFailure;

/** ADR-033: o pedido ficou à espera do OWNER; nada foi eliminado. */
export type DeletionRequested = { readonly ok: true; readonly requested: true; readonly requestId: string };

function allowed(actor: Actor, permission: Permission): Scope | LibraryFailure {
  try {
    return requirePermission(actor, permission);
  } catch (error) {
    if (error instanceof ForbiddenError) return { ok: false, code: "forbidden" };
    throw error;
  }
}
const denied = (s: Scope | LibraryFailure): s is LibraryFailure => typeof s !== "string";

/** Permissão e depois o limite de frequência (o limite só gasta pedidos de quem pode alterar). */
async function allowedChange(deps: LibraryDeps, actor: Actor, permission: Permission): Promise<Scope | LibraryFailure> {
  const scope = allowed(actor, permission);
  if (denied(scope)) return scope;
  const hit = await deps.limiter.hit(`files:library:${actor.userId}`, LIBRARY_RATE_LIMIT.max, LIBRARY_RATE_LIMIT.windowSeconds);
  if (!hit.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };
  return scope;
}

// ── Filtros (vêm do URL: tudo texto, tudo validado) ─────────────────────────────────────────────

const idParam = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const dateParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const mbParam = z.string().regex(/^\d{1,7}$/);
const MiB = 1024n * 1024n;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface RawLibraryQuery {
  readonly cliente?: string;
  readonly projecto?: string;
  readonly categoria?: string;
  readonly tipo?: string;
  readonly desde?: string;
  readonly ate?: string;
  readonly minMb?: string;
  readonly maxMb?: string;
  readonly q?: string;
  readonly eliminados?: string;
  readonly cursor?: string;
}

/** Filtros válidos; um valor inválido é ignorado (a página nunca falha por um URL mexido). */
export function parseLibraryQuery(raw: RawLibraryQuery): LibraryFilters {
  const pick = <T>(schema: z.ZodType<T>, value: string | undefined): T | null => {
    const r = schema.safeParse(value);
    return r.success ? r.data : null;
  };
  const day = (value: string | undefined, plusOne = false): Date | null => {
    const d = pick(dateParam, value);
    if (!d) return null;
    const t = Date.parse(`${d}T00:00:00+01:00`); // Africa/Luanda
    return Number.isNaN(t) ? null : new Date(t + (plusOne ? DAY_MS : 0));
  };
  const mb = (value: string | undefined): bigint | null => {
    const v = pick(mbParam, value);
    return v === null ? null : BigInt(v) * MiB;
  };
  const text = raw.q?.replace(/\s+/g, " ").trim().slice(0, 100) ?? "";
  return {
    clientId: pick(idParam, raw.cliente),
    projectId: pick(idParam, raw.projecto),
    categoryId: pick(idParam, raw.categoria),
    kind: pick(z.enum(FILE_KINDS), raw.tipo),
    from: day(raw.desde),
    to: day(raw.ate, true),
    minBytes: mb(raw.minMb),
    maxBytes: mb(raw.maxMb),
    text: text === "" ? null : text,
    deleted: raw.eliminados === "1",
  };
}

// ── Ver ─────────────────────────────────────────────────────────────────────────────────────────

export interface LibraryPage {
  readonly rows: readonly LibraryRow[];
  readonly nextCursor: string | null;
  readonly options: LibraryOptions;
  readonly filters: LibraryFilters;
}

export async function listLibrary(deps: LibraryDeps, actor: Actor, raw: RawLibraryQuery): Promise<LibraryResult<{ page: LibraryPage }>> {
  const scope = allowed(actor, "file:read");
  if (denied(scope)) return scope;
  const filters = parseLibraryQuery(raw);
  const [listing, options] = await Promise.all([
    deps.store.list(actor, scope, filters, decodeCursor(raw.cursor), LIBRARY_PAGE_SIZE),
    deps.store.options(actor, scope),
  ]);
  return { ok: true, page: { rows: listing.rows, nextCursor: listing.nextCursor ? encodeCursor(listing.nextCursor) : null, options, filters } };
}

export interface FilePage {
  readonly file: FileDetail;
  readonly history: readonly HistoryEvent[];
  readonly options: LibraryOptions;
}

export async function getFilePage(deps: LibraryDeps, actor: Actor, fileId: string): Promise<LibraryResult<{ page: FilePage }>> {
  const scope = allowed(actor, "file:read");
  if (denied(scope)) return scope;
  const file = await deps.store.detail(actor, scope, fileId);
  if (!file) return { ok: false, code: "not_found" };
  const [history, options] = await Promise.all([deps.store.history(actor, scope, fileId, 100), deps.store.options(actor, scope)]);
  return { ok: true, page: { file, history, options } };
}

// ── Alterar ─────────────────────────────────────────────────────────────────────────────────────

const OUTCOME: Record<Exclude<FileChangeOutcome, "ok" | "unchanged">, LibraryFailure> = {
  not_found: { ok: false, code: "not_found" },
  in_deliverable: { ok: false, code: "in_deliverable" },
  in_published_deliverable: { ok: false, code: "in_published_deliverable" },
  category_not_found: { ok: false, code: "category_not_found" },
  other_client: { ok: false, code: "other_client" },
  conflict: { ok: false, code: "conflict" },
};

function outcome(o: FileChangeOutcome): LibraryResult<{ changed: boolean }> {
  if (o === "ok") return { ok: true, changed: true };
  if (o === "unchanged") return { ok: true, changed: false };
  return OUTCOME[o];
}

const RENAME_MESSAGES = {
  empty: "Escreva um nome.",
  too_long: "O nome pode ter até 180 caracteres.",
  extension_changed: "A extensão não muda: o tipo do ficheiro foi confirmado no envio.",
} as const;

export async function renameFile(deps: LibraryDeps, actor: Actor, fileId: string, requested: string, request: StorageRequestContext): Promise<LibraryResult<{ changed: boolean }>> {
  const scope = await allowedChange(deps, actor, "file:update");
  if (denied(scope)) return scope;
  const file = await deps.store.detail(actor, scope, fileId);
  if (!file || file.purgedAt) return { ok: false, code: "not_found" };
  const r = renamedFileName(file.fileName, requested);
  if (!r.ok) return { ok: false, code: "invalid_name", message: RENAME_MESSAGES[r.problem] };
  return outcome(await deps.store.rename(actor, scope, fileId, r.name, request));
}

export async function setFileCategory(deps: LibraryDeps, actor: Actor, fileId: string, categoryId: string | null, request: StorageRequestContext): Promise<LibraryResult<{ changed: boolean }>> {
  const scope = await allowedChange(deps, actor, "file:update");
  if (denied(scope)) return scope;
  return outcome(await deps.store.setCategory(actor, scope, fileId, categoryId, request));
}

export async function moveFile(deps: LibraryDeps, actor: Actor, fileId: string, projectId: string, request: StorageRequestContext): Promise<LibraryResult<{ changed: boolean }>> {
  const scope = await allowedChange(deps, actor, "file:update");
  if (denied(scope)) return scope;
  try {
    return outcome(await deps.store.move(actor, scope, fileId, projectId, request));
  } catch (error) {
    if (error instanceof StorageLimitError && error.kind === "quota") {
      const occupied = error.detail.occupiedBytes ?? error.detail.limitBytes;
      return { ok: false, code: "quota_exceeded", scope: error.detail.scope ?? "PROJECT", freeBytes: occupied >= error.detail.limitBytes ? 0n : error.detail.limitBytes - occupied };
    }
    throw error;
  }
}

/** Pedido pendente (ADR-033): o limite já foi gasto por allowedChange; requestDeletion volta a contar. */
async function asRequest(deps: LibraryDeps, actor: Actor, type: "FILE" | "FILE_PURGE", fileId: string, reason: DeletionReasonInput, request: StorageRequestContext): Promise<DeletionRequested | LibraryFailure> {
  const r = await requestDeletion(deps, actor, type, fileId, reason, request);
  if (r.ok) return { ok: true, requested: true, requestId: r.requestId };
  if (r.code === "duplicate") return { ok: false, code: "already_requested" };
  if (r.code === "rate_limited") return { ok: false, code: "rate_limited", retryAfterSeconds: r.retryAfterSeconds ?? 60 };
  return { ok: false, code: "not_found" };
}

/**
 * Eliminar (file:delete). O OWNER elimina já, com o motivo registado; os outros criam um pedido (ADR-033).
 * Restaura-se durante 30 dias.
 */
export async function deleteFile(
  deps: LibraryDeps, actor: Actor, fileId: string, rawReason: RawDeletionReason, request: StorageRequestContext,
): Promise<LibraryResult<{ requested: false; changed: boolean; purgeAt: Date }> | DeletionRequested> {
  const scope = await allowedChange(deps, actor, "file:delete");
  if (denied(scope)) return scope;
  const reason = readReason(rawReason, deps.clock.now());
  if (!reason.ok) return reason;
  if (deletionMode(actor, "FILE") === "request") {
    const file = await deps.store.detail(actor, scope, fileId);
    if (!file || file.purgedAt) return { ok: false, code: "not_found" };
    if (file.deletedAt) return { ok: true, requested: false, changed: false, purgeAt: file.purgeAt ?? purgeDateFor(deps.clock.now()) };
    if (file.deliverable?.published) return { ok: false, code: "in_published_deliverable" };
    return asRequest(deps, actor, "FILE", fileId, reason.value, request);
  }
  return runFileDelete(deps, actor, fileId, { kind: "direct", reason: reason.value }, request);
}

/** A eliminação já autorizada (directa ou aprovação de um pedido). */
export async function runFileDelete(
  deps: LibraryDeps, actor: Actor, fileId: string, approval: DeletionApproval, request: StorageRequestContext,
): Promise<LibraryResult<{ requested: false; changed: boolean; purgeAt: Date }>> {
  const scope = allowed(actor, "file:delete");
  if (denied(scope)) return scope;
  const purgeAt = purgeDateFor(deps.clock.now());
  const r = outcome(await deps.store.softDelete(actor, scope, fileId, purgeAt, approval, request));
  return r.ok ? { ...r, requested: false, purgeAt } : r;
}

export async function restoreFile(deps: LibraryDeps, actor: Actor, fileId: string, request: StorageRequestContext): Promise<LibraryResult<{ changed: boolean }>> {
  const scope = await allowedChange(deps, actor, "file:delete");
  if (denied(scope)) return scope;
  const o = await deps.store.restore(actor, scope, fileId, request);
  if (o === "blocked") return { ok: false, code: "blocked" };
  return o === "purge_requested" ? { ok: false, code: "purge_requested" } : outcome(o);
}

/** Fase 8 (ADR-022): repetir a verificação de um ficheiro em ERROR (file:update). */
export async function rescanFile(deps: LibraryDeps, actor: Actor, fileId: string, request: StorageRequestContext): Promise<LibraryResult> {
  const scope = await allowedChange(deps, actor, "file:update");
  if (denied(scope)) return scope;
  const r = await deps.store.requestRescan(actor, scope, fileId, request);
  if (r === "ok") return { ok: true };
  return { ok: false, code: r };
}

/**
 * ADR-024 §2.3: um OWNER liberta o download de um ficheiro NOT_SCANNED enviado por um cliente.
 * Uma vez; não se retira (um engano corrige-se eliminando o ficheiro).
 */
export async function releaseUnscannedFile(deps: LibraryDeps, actor: Actor, fileId: string, reason: string, request: StorageRequestContext): Promise<LibraryResult> {
  const scope = await allowedChange(deps, actor, "file:release_unscanned");
  if (denied(scope)) return scope;
  const text = reason.trim();
  const length = [...text].length;
  if (length < SCAN_RELEASE_REASON.min || length > SCAN_RELEASE_REASON.max) {
    return { ok: false, code: "invalid_reason", message: `A justificação tem de ter entre ${SCAN_RELEASE_REASON.min} e ${SCAN_RELEASE_REASON.max} caracteres.` };
  }
  const r = await deps.store.releaseUnscanned(actor, scope, fileId, text, request);
  if (r === "ok") return { ok: true };
  return { ok: false, code: r };
}

/**
 * ADR-025 §2.1: quem partilha (deliverable:publish) confirma que um ficheiro NOT_SCANNED da equipa
 * pode chegar ao cliente. `confirmed` é a caixa marcada no formulário: sem ela, nada muda.
 */
export async function confirmClientShare(deps: LibraryDeps, actor: Actor, fileId: string, confirmed: boolean, request: StorageRequestContext): Promise<LibraryResult> {
  const scope = await allowedChange(deps, actor, "deliverable:publish");
  if (denied(scope)) return scope;
  if (!confirmed) return { ok: false, code: "confirmation_required" };
  const r = await deps.store.confirmShare(actor, scope, fileId, request);
  if (r === "ok") return { ok: true };
  return { ok: false, code: r };
}

/**
 * Eliminação definitiva à mão (file:purge). `typedName` tem de ser o nome exacto do ficheiro.
 * `removed: false` = o pedido ficou registado mas o R2 falhou; a tarefa horária conclui.
 * ADR-033: quem tiver file:purge sem deletion:approve (uma concessão) cria um pedido.
 */
export async function purgeFile(
  deps: PurgeDeps, actor: Actor, fileId: string, typedName: string, rawReason: RawDeletionReason, request: StorageRequestContext,
): Promise<LibraryResult<{ requested: false; removed: boolean }> | DeletionRequested> {
  const scope = await allowedChange(deps, actor, "file:purge");
  if (denied(scope)) return scope;
  const file = await deps.store.detail(actor, scope, fileId);
  if (!file || file.purgedAt) return { ok: false, code: "not_found" };
  if (!purgeConfirmed(file.fileName, typedName)) return { ok: false, code: "confirmation_mismatch" };
  const reason = readReason(rawReason, deps.clock.now());
  if (!reason.ok) return reason;
  if (deletionMode(actor, "FILE_PURGE") === "request") {
    if (!file.deletedAt) return { ok: false, code: "not_deleted" };
    return asRequest(deps, actor, "FILE_PURGE", fileId, reason.value, request);
  }
  return runFilePurge(deps, actor, fileId, { kind: "direct", reason: reason.value }, request);
}

/** A eliminação definitiva já autorizada: primeiro a base, depois o R2, depois purgedAt. */
export async function runFilePurge(
  deps: PurgeDeps, actor: Actor, fileId: string, approval: DeletionApproval, request: StorageRequestContext,
): Promise<LibraryResult<{ requested: false; removed: boolean }>> {
  const scope = allowed(actor, "file:purge");
  if (denied(scope)) return scope;
  const ticket = await deps.store.requestPurge(actor, scope, fileId, approval, request);
  if (ticket === "not_found") return { ok: false, code: "not_found" };
  if (ticket === "not_deleted") return { ok: false, code: "not_deleted" };
  if (ticket === "conflict") return { ok: false, code: "conflict" };
  try {
    await deps.storage.delete(ticket.storageKey);
  } catch (error) {
    if (error instanceof StorageError) return { ok: true, requested: false, removed: false };
    throw error;
  }
  await deps.store.markPurged(actor, scope, fileId, request);
  return { ok: true, requested: false, removed: true };
}

// ── Eliminação definitiva automática (tarefa horária, sem utilizador) ───────────────────────────

export interface PurgeRunDeps {
  readonly store: PurgeStore;
  readonly storage: ObjectStorage;
  readonly clock: { now(): Date };
}

export interface PurgeRunResult {
  readonly organizationId: string;
  readonly purged: number;
  readonly failed: number;
}

/**
 * Tira do R2 os ficheiros eliminados há mais de 30 dias e conclui os pedidos à mão que ficaram a
 * meio. Um erro do R2 deixa o ficheiro pedido (já não se restaura) para a próxima execução.
 */
export async function purgeDueFiles(deps: PurgeRunDeps, batch = 200): Promise<PurgeRunResult[]> {
  const now = deps.clock.now();
  const out: PurgeRunResult[] = [];
  for (const organizationId of await deps.store.organizations()) {
    let purged = 0;
    let failed = 0;
    for (const f of await deps.store.due(organizationId, now, batch)) {
      if (!f.requested && !(await deps.store.requestPurge(organizationId, f.id, now))) continue;
      try {
        await deps.storage.delete(f.storageKey);
      } catch (error) {
        if (!(error instanceof StorageError)) throw error;
        failed++;
        continue;
      }
      if (await deps.store.markPurged(organizationId, f.id)) purged++;
    }
    out.push({ organizationId, purged, failed });
  }
  return out;
}
