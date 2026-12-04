// Download de ficheiros (ST-6.2) e libertação administrativa (ST-6.3). ADR-016 §2.8, ADR-019,
// STORAGE-ARCHITECTURE.md §5.5.
//
// Ordem, sempre esta (o URL assinado é o último passo, depois de todas as verificações):
//   1. file:download (requirePermission) e limite de frequência;
//   2. ficheiro concluído, da organização e dentro da posse, numa só query (senão 404);
//   2b. fase 8 (ADR-022), ADR-024 e ADR-025: CLEAN; NOT_SCANNED de um cliente só libertado por um
//      OWNER; NOT_SCANNED da equipa para o cliente só com a partilha confirmada (scanGate); senão
//      409, sem o nome da ameaça;
//   3. cliente: entregável publicado, no prazo e no limite; protegido → saldo do livro-razão ≤ 0 em
//      todas as moedas e pelo menos uma cobrança registada (ADR-046 D10), salvo libertação administrativa (senão 402);
//   4. FileAccessLog DOWNLOAD (sem o URL), depois o URL GET de 5 min com o nome original.
// Uma recusa depois do passo 2 fica em FileAccessLog ACCESS_DENIED, com o motivo.
import { type DownloadDenial, decideDownload } from "@/domain/delivery/download-policy";
import { type Actor, ForbiddenError, audienceOf, requirePermission } from "@/domain/identity/authorization";
import { attachmentDisposition } from "@/domain/storage/download-name";
import { scanGate } from "@/domain/storage/scan";
import type { DownloadStore, ObjectStorage, RateLimiter, ReleaseStore, StorageRequestContext } from "./ports";

export interface DownloadDeps {
  readonly store: DownloadStore;
  readonly storage: ObjectStorage;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

/** Prazo do URL de download (ADR-005, mantido no ADR-016; o R2ObjectStorage recusa mais). */
export const DOWNLOAD_URL_SECONDS = 5 * 60;
/** ARQ §9: 60 pedidos de download por minuto e por utilizador. */
export const DOWNLOAD_RATE_LIMIT = { max: 60, windowSeconds: 60 } as const;

export type DownloadFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "payment_required" }
  | { readonly ok: false; readonly code: "expired" }
  | { readonly ok: false; readonly code: "limit_reached" }
  | { readonly ok: false; readonly code: "not_verified" }
  | { readonly ok: false; readonly code: "blocked" }
  | { readonly ok: false; readonly code: "not_released" }
  | { readonly ok: false; readonly code: "not_confirmed" }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number }
  | { readonly ok: false; readonly code: "unavailable" };

export type DownloadResult = { readonly ok: true; readonly url: string; readonly expiresInSeconds: number } | DownloadFailure;

const DENIAL: Record<DownloadDenial, DownloadFailure> = {
  NOT_FOUND: { ok: false, code: "not_found" },
  PAYMENT_REQUIRED: { ok: false, code: "payment_required" },
  EXPIRED: { ok: false, code: "expired" },
  LIMIT_REACHED: { ok: false, code: "limit_reached" },
};

const SCAN_DENIAL: Record<Exclude<ReturnType<typeof scanGate>, "allowed">, { reason: string; failure: DownloadFailure }> = {
  pending: { reason: "SCAN_PENDING", failure: { ok: false, code: "not_verified" } },
  blocked: { reason: "SCAN_BLOCKED", failure: { ok: false, code: "blocked" } },
  // ADR-024: NOT_SCANNED enviado por um cliente, sem libertação de um OWNER.
  not_released: { reason: "SCAN_NOT_RELEASED", failure: { ok: false, code: "not_released" } },
  // ADR-025: NOT_SCANNED da equipa, ao cliente, sem a partilha confirmada.
  not_confirmed: { reason: "SCAN_SHARE_NOT_CONFIRMED", failure: { ok: false, code: "not_confirmed" } },
};

export async function downloadFile(deps: DownloadDeps, actor: Actor, fileId: string, request: StorageRequestContext): Promise<DownloadResult> {
  let scope: "all" | "own";
  try {
    scope = requirePermission(actor, "file:download");
  } catch (error) {
    if (error instanceof ForbiddenError) return { ok: false, code: "forbidden" };
    throw error;
  }
  const hit = await deps.limiter.hit(`files:download:${actor.userId}`, DOWNLOAD_RATE_LIMIT.max, DOWNLOAD_RATE_LIMIT.windowSeconds);
  if (!hit.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };

  const audience = audienceOf(actor);
  const target = await deps.store.target(actor, fileId, scope, audience);
  if (!target) return { ok: false, code: "not_found" };

  const gate = scanGate(target.file, audience);
  if (gate !== "allowed") {
    const denial = SCAN_DENIAL[gate];
    await deps.store.logDenied(actor, target, denial.reason, request);
    return denial.failure;
  }

  const decision = decideDownload({
    audience, deliverable: target.deliverable, balances: target.balances, hasRegisteredCharge: target.hasRegisteredCharge, now: deps.clock.now(),
  });
  if (!decision.allowed) {
    await deps.store.logDenied(actor, target, decision.reason, request);
    return DENIAL[decision.reason];
  }
  if (decision.countsTowardLimit && target.file.deliverableId) {
    // Conta cada URL emitido a um cliente (ARQ §5.5). Com limite, dois pedidos ao mesmo tempo para
    // o último download: só um passa.
    if (!(await deps.store.countDownload(actor, target.file.deliverableId))) {
      await deps.store.logDenied(actor, target, "LIMIT_REACHED", request);
      return DENIAL.LIMIT_REACHED;
    }
  }

  let url: string;
  try {
    url = await deps.storage.presignGet({
      key: target.file.storageKey,
      expiresInSeconds: DOWNLOAD_URL_SECONDS,
      contentDisposition: attachmentDisposition(target.file.fileName),
      contentType: target.file.mimeType,
    });
  } catch {
    return { ok: false, code: "unavailable" };
  }
  await deps.store.logDownload(actor, target, request);
  return { ok: true, url, expiresInSeconds: DOWNLOAD_URL_SECONDS };
}

// ── Libertação administrativa (ST-6.3) ──────────────────────────────────────────────────────────

export type ReleaseFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "invalid_input"; readonly message: string }
  | { readonly ok: false; readonly code: "conflict"; readonly message: string };

export type ReleaseResult = { readonly ok: true; readonly released: boolean } | ReleaseFailure;

export const RELEASE_REASON = { min: 10, max: 500 } as const;

function canRelease(actor: Actor): ReleaseFailure | null {
  try {
    requirePermission(actor, "deliverable:release");
    return null;
  } catch (error) {
    if (error instanceof ForbiddenError) return { ok: false, code: "forbidden" };
    throw error;
  }
}

/**
 * Liberta ao cliente um entregável protegido sem o saldo liquidado (projecto sem custo, acordo
 * comercial). Não mexe em facturas, pagamentos nem no livro-razão: o saldo continua o que é.
 */
export async function releaseDeliverable(store: ReleaseStore, actor: Actor, deliverableId: string, reason: string, request: StorageRequestContext): Promise<ReleaseResult> {
  const denied = canRelease(actor);
  if (denied) return denied;
  const text = reason.trim();
  if ([...text].length < RELEASE_REASON.min || [...text].length > RELEASE_REASON.max) {
    return { ok: false, code: "invalid_input", message: `A justificação tem de ter entre ${RELEASE_REASON.min} e ${RELEASE_REASON.max} caracteres.` };
  }
  const current = await store.find(actor, deliverableId);
  if (!current) return { ok: false, code: "not_found" };
  if (!current.isProtected) return { ok: false, code: "conflict", message: "Este entregável não está protegido: não precisa de libertação." };
  if (current.released) return { ok: false, code: "conflict", message: "Este entregável já está libertado." };
  if (!(await store.setRelease(actor, deliverableId, { reason: text }, request))) {
    return { ok: false, code: "conflict", message: "O entregável mudou entretanto. Recarregue e tente de novo." };
  }
  return { ok: true, released: true };
}

/** Retira a libertação: o entregável volta a depender do saldo. Também auditado (CRITICAL). */
export async function revokeRelease(store: ReleaseStore, actor: Actor, deliverableId: string, request: StorageRequestContext): Promise<ReleaseResult> {
  const denied = canRelease(actor);
  if (denied) return denied;
  const current = await store.find(actor, deliverableId);
  if (!current) return { ok: false, code: "not_found" };
  if (!current.released) return { ok: false, code: "conflict", message: "Este entregável não está libertado." };
  if (!(await store.setRelease(actor, deliverableId, null, request))) {
    return { ok: false, code: "conflict", message: "O entregável mudou entretanto. Recarregue e tente de novo." };
  }
  return { ok: true, released: false };
}
