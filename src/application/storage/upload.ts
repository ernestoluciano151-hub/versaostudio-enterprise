// Uploads directos para o R2 (ST-5.1 e ST-5.2; ADR-016 §2.3 a §2.6; STORAGE-ARCHITECTURE.md §5.1 a
// §5.3 e §5.6). A aplicação autoriza, reserva, assina e verifica; os bytes vão do browser para o
// R2. Cada caso de uso devolve um resultado (nunca lança por regra de negócio); a rota traduz o
// código para HTTP.
//
// Regras:
// - file:upload; com âmbito «own», só nos projectos a que o actor está atribuído.
// - A chave é gerada aqui (org/{org}/files/{id}); o browser nunca a escolhe nem a vê.
// - A quota é reservada pela base ao criar o FileObject (migração 004).
// - Só o autor continua, conclui ou cancela o seu upload; para os outros, 404.
// - A conclusão confirma partes, tamanho, ETag e assinatura do formato. O que não bate é apagado do
//   R2 e fica FAILED; o ficheiro nunca fica disponível.
// - Os URLs assinados vão para o browser e nunca para registos (ST-8.2).
import { type Actor, ForbiddenError, audienceOf, requirePermission } from "@/domain/identity/authorization";
import { FILE_TYPES, SNIFF_BYTES, declaredMimeAcceptable, extensionOf, matchesSignature } from "@/domain/storage/file-type";
import { compositeEtag } from "@/domain/storage/integrity";
import { objectKey } from "@/domain/storage/object-key";
import { maxUploadBytes } from "@/domain/storage/scan";
import { safeFileName } from "@/domain/storage/download-name";
import { formatBytes } from "@/domain/storage/storage-policy";
import { expectedPartBytes, multipartPlanOf, planUpload } from "@/domain/storage/upload-plan";
import {
  type ObjectStorage, type RateLimiter, StorageError, StorageLimitError, type StorageRequestContext, type UploadCleanupStore,
  type UploadOptionsView, type UploadRecord, type UploadStore,
} from "./ports";
import type {
  CompleteUploadResponse, PartUrlsInput, PartUrlsResponse, StartUploadInput, StartUploadResponse, UploadStatusResponse,
} from "./upload-contract";

export interface UploadDeps {
  readonly store: UploadStore;
  readonly storage: ObjectStorage;
  readonly limiter: RateLimiter;
  readonly ids: { newId(): string };
  readonly clock: { now(): Date };
}

/** Prazo dos URLs de envio (ADR-005, mantido no ADR-016): 15 min. */
export const UPLOAD_URL_SECONDS = 15 * 60;
/** Um upload por concluir há mais de 24 h é abandonado (ARQ §5.6). */
export const ABANDON_AFTER_MS = 24 * 60 * 60 * 1000;

/** Limites por utilizador e por minuto (ARQ §9). */
export const UPLOAD_RATE_LIMITS = {
  start: { max: 30, windowSeconds: 60 },
  parts: { max: 120, windowSeconds: 60 },
  other: { max: 60, windowSeconds: 60 },
} as const;

export type UploadFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "invalid_input"; readonly message: string }
  | { readonly ok: false; readonly code: "unsupported_type"; readonly message: string }
  | { readonly ok: false; readonly code: "too_large"; readonly limitBytes: bigint }
  | { readonly ok: false; readonly code: "quota"; readonly scope: "PROJECT" | "CLIENT" | "ORGANIZATION"; readonly limitBytes: bigint; readonly freeBytes: bigint }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number }
  | { readonly ok: false; readonly code: "conflict"; readonly message: string }
  | { readonly ok: false; readonly code: "incomplete"; readonly missingParts: readonly number[] }
  | { readonly ok: false; readonly code: "rejected"; readonly reason: string }
  | { readonly ok: false; readonly code: "unavailable" };

export type UploadResult<T> = ({ readonly ok: true } & T) | UploadFailure;

const fail = <C extends UploadFailure["code"]>(failure: Extract<UploadFailure, { code: C }>): Extract<UploadFailure, { code: C }> => failure;

async function guard(deps: UploadDeps, actor: Actor, limit: keyof typeof UPLOAD_RATE_LIMITS): Promise<UploadFailure | { ok: true; scope: "all" | "own" }> {
  let scope: "all" | "own";
  try {
    scope = requirePermission(actor, "file:upload");
  } catch (error) {
    if (error instanceof ForbiddenError) return fail({ ok: false, code: "forbidden" });
    throw error;
  }
  const { max, windowSeconds } = UPLOAD_RATE_LIMITS[limit];
  const hit = await deps.limiter.hit(`files:${limit}:${actor.userId}`, max, windowSeconds);
  if (!hit.allowed) return fail({ ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds });
  return { ok: true, scope };
}

const isMultipart = (r: UploadRecord): r is UploadRecord & { partSizeBytes: bigint } => r.partSizeBytes !== null;
const isOpen = (r: UploadRecord) => r.status === "PENDING" || r.status === "UPLOADING";

function partCountOf(r: UploadRecord): number {
  return isMultipart(r) ? multipartPlanOf(r.sizeBytes, r.partSizeBytes).partCount : 1;
}

function expired(deps: UploadDeps, r: UploadRecord): boolean {
  return deps.clock.now().getTime() - r.uploadedAt.getTime() > ABANDON_AFTER_MS;
}

// ── Iniciar (ARQ §5.1) ───────────────────────────────────────────────────────────────────────────

export async function startUpload(deps: UploadDeps, actor: Actor, input: StartUploadInput, request: StorageRequestContext): Promise<UploadResult<StartUploadResponse>> {
  const g = await guard(deps, actor, "start");
  if (!g.ok) return g;
  // Nova versão (ST-7.3): substituir é alterar o ficheiro, por isso exige também file:update.
  let scope = g.scope;
  if (input.replacesFileId) {
    try {
      if (requirePermission(actor, "file:update") === "own") scope = "own";
    } catch (error) {
      if (error instanceof ForbiddenError) return fail({ ok: false, code: "forbidden" });
      throw error;
    }
    if (input.deliverableId) return fail({ ok: false, code: "invalid_input", message: "Uma nova versão não entra num entregável no envio; associe-a depois." });
  }

  const fileName = safeFileName(input.fileName);
  const ext = extensionOf(fileName);
  const policy = await deps.store.policy(actor);
  if (!ext || !policy.allowedExtensions.includes(ext)) {
    return fail({ ok: false, code: "unsupported_type", message: `Tipos aceites: ${policy.allowedExtensions.join(", ")}.` });
  }
  if (!declaredMimeAcceptable(ext, input.mimeType)) {
    return fail({ ok: false, code: "unsupported_type", message: "O tipo do ficheiro não corresponde à extensão." });
  }

  const sizeBytes = BigInt(input.sizeBytes);
  const maxFileBytes = maxUploadBytes(policy.maxFileBytes, audienceOf(actor));
  const plan = planUpload(sizeBytes, { maxFileBytes, partBytes: policy.partSizeBytes, multipartThresholdBytes: policy.multipartThresholdBytes });
  if (plan === "empty") return fail({ ok: false, code: "invalid_input", message: "O ficheiro está vazio." });
  if (plan === "too_large") return fail({ ok: false, code: "too_large", limitBytes: maxFileBytes });

  const version = input.replacesFileId ? await deps.store.versionTarget(actor, input.replacesFileId, scope) : null;
  if (input.replacesFileId && (!version || version.projectId !== input.projectId)) return fail({ ok: false, code: "not_found" });

  const target = await deps.store.uploadTarget(actor, {
    // A versão herda a categoria do ficheiro (mesmo que a categoria já esteja desactivada).
    projectId: input.projectId, deliverableId: input.deliverableId ?? null, categoryId: version ? null : input.categoryId ?? null,
  }, scope);
  if (!target) return fail({ ok: false, code: "not_found" });

  const fileId = deps.ids.newId();
  const key = objectKey(actor.organizationId, fileId);
  const type = FILE_TYPES[ext];
  try {
    await deps.store.createPending(actor, {
      id: fileId, storageKey: key, projectId: target.projectId, clientId: target.clientId,
      deliverableId: input.deliverableId ?? null, categoryId: version ? version.categoryId : input.categoryId ?? null,
      fileName, mimeType: type.mime, kind: type.kind, sizeBytes, partSizeBytes: plan.mode === "multipart" ? plan.partBytes : null,
      versionOfId: version?.rootId ?? null,
    }, request);
  } catch (error) {
    if (error instanceof StorageLimitError) {
      if (error.kind === "file_too_large") return fail({ ok: false, code: "too_large", limitBytes: error.detail.limitBytes });
      const occupied = error.detail.occupiedBytes ?? error.detail.limitBytes;
      return fail({
        ok: false, code: "quota", scope: error.detail.scope ?? "ORGANIZATION", limitBytes: error.detail.limitBytes,
        freeBytes: occupied >= error.detail.limitBytes ? 0n : error.detail.limitBytes - occupied,
      });
    }
    throw error;
  }

  if (plan.mode === "multipart") {
    try {
      const uploadId = await deps.storage.createMultipartUpload({ key, contentType: type.mime });
      await deps.store.setMultipartUploadId(actor, fileId, uploadId);
    } catch (error) {
      if (!(error instanceof StorageError)) throw error;
      await deps.store.reject(actor, fileId, "armazenamento indisponível ao iniciar o envio em partes", request);
      return fail({ ok: false, code: "unavailable" });
    }
  }

  return {
    ok: true, fileId, mode: plan.mode, sizeBytes: sizeBytes.toString(),
    partSizeBytes: (plan.mode === "multipart" ? plan.partBytes : sizeBytes).toString(),
    partCount: plan.mode === "multipart" ? plan.partCount : 1,
  };
}

// ── URLs das partes (ARQ §5.2) ──────────────────────────────────────────────────────────────────

export async function requestPartUrls(deps: UploadDeps, actor: Actor, fileId: string, input: PartUrlsInput): Promise<UploadResult<PartUrlsResponse>> {
  const g = await guard(deps, actor, "parts");
  if (!g.ok) return g;
  const r = await deps.store.find(actor, fileId);
  if (!r) return fail({ ok: false, code: "not_found" });
  if (!isOpen(r)) return fail({ ok: false, code: "conflict", message: "Este envio já terminou." });
  if (expired(deps, r)) return fail({ ok: false, code: "conflict", message: "Este envio expirou (mais de 24 h). Comece de novo." });

  const numbers = input.parts.map((p) => p.partNumber);
  if (new Set(numbers).size !== numbers.length) return fail({ ok: false, code: "invalid_input", message: "Parte repetida no pedido." });
  const partCount = partCountOf(r);
  if (numbers.some((n) => n > partCount)) return fail({ ok: false, code: "invalid_input", message: `Este envio tem ${partCount} parte(s).` });

  const urls: { partNumber: number; url: string }[] = [];
  try {
    if (isMultipart(r)) {
      if (!r.multipartUploadId) return fail({ ok: false, code: "conflict", message: "O envio em partes não foi iniciado." });
      const plan = multipartPlanOf(r.sizeBytes, r.partSizeBytes);
      for (const part of input.parts) {
        urls.push({
          partNumber: part.partNumber,
          url: await deps.storage.presignUploadPart({
            key: r.storageKey, uploadId: r.multipartUploadId, partNumber: part.partNumber,
            contentLength: expectedPartBytes(plan, part.partNumber)!, contentMd5: part.md5, expiresInSeconds: UPLOAD_URL_SECONDS,
          }),
        });
      }
    } else {
      const part = input.parts[0]!;
      urls.push({ partNumber: 1, url: await deps.storage.presignPut({ key: r.storageKey, contentLength: r.sizeBytes, contentMd5: part.md5, expiresInSeconds: UPLOAD_URL_SECONDS }) });
    }
  } catch (error) {
    if (error instanceof StorageError) return fail({ ok: false, code: "unavailable" });
    throw error;
  }
  if (r.status === "PENDING") await deps.store.markUploading(actor, fileId);
  return { ok: true, urls, expiresInSeconds: UPLOAD_URL_SECONDS };
}

// ── Estado e retoma (ARQ §5.2) ──────────────────────────────────────────────────────────────────

export async function uploadStatus(deps: UploadDeps, actor: Actor, fileId: string): Promise<UploadResult<UploadStatusResponse>> {
  const g = await guard(deps, actor, "other");
  if (!g.ok) return g;
  const r = await deps.store.find(actor, fileId);
  if (!r) return fail({ ok: false, code: "not_found" });
  let uploadedParts: { partNumber: number; etag: string }[] = [];
  if (isOpen(r)) {
    try {
      if (isMultipart(r)) {
        if (r.multipartUploadId) {
          uploadedParts = (await deps.storage.listParts({ key: r.storageKey, uploadId: r.multipartUploadId })).map((p) => ({ partNumber: p.partNumber, etag: p.etag }));
        }
      } else {
        const head = await deps.storage.head(r.storageKey);
        if (head) uploadedParts = [{ partNumber: 1, etag: head.etag }];
      }
    } catch (error) {
      if (error instanceof StorageError) return fail({ ok: false, code: "unavailable" });
      throw error;
    }
  }
  return {
    ok: true, fileId: r.id, fileName: r.fileName, status: r.status, mode: isMultipart(r) ? "multipart" : "single",
    sizeBytes: r.sizeBytes.toString(), partSizeBytes: (r.partSizeBytes ?? r.sizeBytes).toString(), partCount: partCountOf(r), uploadedParts,
  };
}

// ── Concluir (ARQ §5.3) ─────────────────────────────────────────────────────────────────────────

/** Motivos de recusa: curtos, sem URLs nem credenciais (FileAccessLog.reason, ≤ 200). */
export const REJECT_REASONS = {
  extraParts: "partes a mais no R2",
  partSize: "parte com tamanho diferente do previsto",
  etag: "ETag do objecto diferente do calculado a partir das partes",
  missing: "objecto em falta depois da conclusão",
  size: "tamanho no R2 diferente do declarado",
  format: "o conteúdo não corresponde à extensão do ficheiro",
} as const;

export async function completeUpload(deps: UploadDeps, actor: Actor, fileId: string, sha256: string, request: StorageRequestContext): Promise<UploadResult<CompleteUploadResponse>> {
  const g = await guard(deps, actor, "other");
  if (!g.ok) return g;
  const r = await deps.store.find(actor, fileId);
  if (!r) return fail({ ok: false, code: "not_found" });
  if (r.status === "COMPLETED") return { ok: true, fileId: r.id, status: "COMPLETED", mimeType: r.mimeType };
  if (!isOpen(r)) return fail({ ok: false, code: "conflict", message: "Este envio foi cancelado ou recusado." });

  const ext = extensionOf(r.fileName);
  if (!ext) return reject(deps, actor, r, REJECT_REASONS.format, request);

  try {
    let expectedEtag: string | null = null;
    if (isMultipart(r)) {
      if (!r.multipartUploadId) return fail({ ok: false, code: "incomplete", missingParts: [1] });
      const plan = multipartPlanOf(r.sizeBytes, r.partSizeBytes);
      const parts = await deps.storage.listParts({ key: r.storageKey, uploadId: r.multipartUploadId });
      if (parts.some((p) => p.partNumber > plan.partCount)) return reject(deps, actor, r, REJECT_REASONS.extraParts, request);
      const received = new Set(parts.map((p) => p.partNumber));
      const missing: number[] = [];
      for (let n = 1; n <= plan.partCount && missing.length < 50; n++) if (!received.has(n)) missing.push(n);
      if (missing.length > 0) return fail({ ok: false, code: "incomplete", missingParts: missing });
      if (parts.some((p) => p.sizeBytes !== expectedPartBytes(plan, p.partNumber))) return reject(deps, actor, r, REJECT_REASONS.partSize, request);
      expectedEtag = compositeEtag(parts.map((p) => p.etag));
      let etag: string;
      try {
        etag = await deps.storage.completeMultipartUpload({ key: r.storageKey, uploadId: r.multipartUploadId, parts });
      } catch (error) {
        // Outro pedido concluiu ao mesmo tempo (NoSuchUpload ou o objecto já existe): o browser volta a perguntar.
        if (error instanceof StorageError && (error.code === "not_found" || error.code === "already_exists")) {
          return fail({ ok: false, code: "conflict", message: "A conclusão já está em curso." });
        }
        throw error;
      }
      if (etag !== expectedEtag) return reject(deps, actor, r, REJECT_REASONS.etag, request);
    }

    const head = await deps.storage.head(r.storageKey);
    if (!head) return isMultipart(r) ? reject(deps, actor, r, REJECT_REASONS.missing, request) : fail({ ok: false, code: "incomplete", missingParts: [1] });
    if (head.sizeBytes !== r.sizeBytes) return reject(deps, actor, r, REJECT_REASONS.size, request);
    if (expectedEtag !== null && head.etag !== expectedEtag) return reject(deps, actor, r, REJECT_REASONS.etag, request);
    if (expectedEtag === null && !/^[0-9a-f]{32}$/.test(head.etag)) return reject(deps, actor, r, REJECT_REASONS.etag, request);

    const length = r.sizeBytes < BigInt(SNIFF_BYTES) ? Number(r.sizeBytes) : SNIFF_BYTES;
    const start = await deps.storage.readRange(r.storageKey, 0, length - 1);
    if (!matchesSignature(ext, start)) return reject(deps, actor, r, REJECT_REASONS.format, request);

    const type = FILE_TYPES[ext];
    const done = await deps.store.complete(actor, r.id, { etag: head.etag, sha256, mimeType: type.mime, kind: type.kind }, request);
    if (!done) return fail({ ok: false, code: "conflict", message: "Este envio mudou de estado entretanto." });
    return { ok: true, fileId: r.id, status: "COMPLETED", mimeType: type.mime };
  } catch (error) {
    if (error instanceof StorageError) return fail({ ok: false, code: "unavailable" });
    throw error;
  }
}

async function reject(deps: UploadDeps, actor: Actor, r: UploadRecord, reason: string, request: StorageRequestContext): Promise<UploadFailure> {
  // Primeiro o R2 (nada fica disponível nem a ocupar), depois a base. Se o R2 falhar aqui, a base
  // fica FAILED na mesma e a reconciliação mostra o objecto órfão.
  try {
    if (r.multipartUploadId) await deps.storage.abortMultipartUpload({ key: r.storageKey, uploadId: r.multipartUploadId });
    await deps.storage.delete(r.storageKey);
  } catch (error) {
    if (!(error instanceof StorageError)) throw error;
  }
  await deps.store.reject(actor, r.id, reason, request);
  return fail({ ok: false, code: "rejected", reason });
}

// ── Cancelar (ARQ §5.6) ─────────────────────────────────────────────────────────────────────────

export async function abortUpload(deps: UploadDeps, actor: Actor, fileId: string, request: StorageRequestContext): Promise<UploadResult<{ status: "ABORTED" }>> {
  const g = await guard(deps, actor, "other");
  if (!g.ok) return g;
  const r = await deps.store.find(actor, fileId);
  if (!r) return fail({ ok: false, code: "not_found" });
  if (r.status === "ABORTED" || r.status === "FAILED") return { ok: true, status: "ABORTED" };
  if (r.status === "COMPLETED") return fail({ ok: false, code: "conflict", message: "Um ficheiro concluído não se cancela; elimina-se." });
  try {
    await removeFromStorage(deps.storage, r);
  } catch (error) {
    if (error instanceof StorageError) return fail({ ok: false, code: "unavailable" });
    throw error;
  }
  await deps.store.abort(actor, r.id, request);
  return { ok: true, status: "ABORTED" };
}

async function removeFromStorage(storage: ObjectStorage, r: UploadRecord): Promise<void> {
  if (r.multipartUploadId) await storage.abortMultipartUpload({ key: r.storageKey, uploadId: r.multipartUploadId });
  // No envio único o objecto pode já lá estar (enviado e nunca concluído).
  await storage.delete(r.storageKey);
}

export interface UploadPage extends UploadOptionsView {
  /** Uploads em curso do actor, para retomar. */
  readonly open: readonly UploadRecord[];
}

/** O que a página de envio precisa. Lança ForbiddenError sem file:upload. */
export async function getUploadPage(deps: Pick<UploadDeps, "store">, actor: Actor): Promise<UploadPage> {
  const scope = requirePermission(actor, "file:upload");
  const [options, open] = await Promise.all([deps.store.uploadOptions(actor, scope, 10), deps.store.openUploads(actor, 20)]);
  return { ...options, open };
}

// ── Limpeza dos abandonados (ARQ §5.6; tarefa de sistema) ────────────────────────────────────────

export interface CleanupDeps {
  readonly store: UploadCleanupStore;
  readonly storage: ObjectStorage;
  readonly clock: { now(): Date };
}

export interface CleanupResult {
  readonly organizationId: string;
  readonly aborted: number;
  readonly failed: number;
}

/**
 * Aborta no R2 e marca ABORTED os uploads PENDING/UPLOADING com mais de 24 h; a reserva sai pelo
 * trigger. A regra de 7 dias do bucket apanha o que escapar. Um erro do R2 deixa o ficheiro como
 * está, para a próxima execução.
 */
export async function cleanupAbandonedUploads(deps: CleanupDeps, batch = 200): Promise<CleanupResult[]> {
  const before = new Date(deps.clock.now().getTime() - ABANDON_AFTER_MS);
  const out: CleanupResult[] = [];
  for (const organizationId of await deps.store.organizations()) {
    let aborted = 0;
    let failed = 0;
    for (const r of await deps.store.stale(organizationId, before, batch)) {
      try {
        await removeFromStorage(deps.storage, r);
      } catch (error) {
        if (!(error instanceof StorageError)) throw error;
        failed++;
        continue;
      }
      if (await deps.store.markAbandoned(organizationId, r.id, `abandonado: sem conclusão há mais de 24 h (${formatBytes(r.sizeBytes)})`)) aborted++;
    }
    out.push({ organizationId, aborted, failed });
  }
  return out;
}
