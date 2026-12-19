// Pagamento em cash e por TPA num pedido de pagamento (ADR-049). Quem recebeu o dinheiro ao balcão dá o pagamento
// por recebido no backoffice: no «Novo pedido» (o pedido nasce pago) ou num pedido por pagar. Pede payment:request
// e payment:override (rbac.md: titular e Financeiro). Quem autoriza é o caso de uso; a base volta a impor tudo
// (migração 032) e grava quem confirmou.
//
// Aqui não há gateway: nada se pede ao EasyPay. O montante é o do pedido, guardado no servidor.
import { z } from "zod";
import type { StorageRequestContext } from "@/application/storage/ports";
import { GATEWAY_CURRENCY } from "@/domain/billing/gateway-amount";
import { merchantRefFromEntropy } from "@/domain/billing/merchant-ref";
import { MANUAL_PAYMENT_KINDS, SLIP_MAX, SLIP_MIN, normalizeSlip, type ManualPaymentKind } from "@/domain/billing/payment-request";
import type { Actor } from "@/domain/identity/authorization";
import {
  FORBIDDEN, ID, KEY_REUSED, NOT_FOUND, NOT_OPEN, canOverridePayments, canRequestPayments, fieldErrorsOf, idempotencyKeySchema, limited,
  parseNewRequest, text, type NewRequestInput, type PaymentsResult,
} from "./payment-requests";
import type { ManualPayment, PaymentsDeps } from "./ports";

const SLIP_USED = { ok: false, code: "conflict", message: "Este talão já foi registado noutro pagamento. Confira o número." } as const;
const SLIP_ERROR = `Escreva o n.º do talão do TPA: ${SLIP_MIN} a ${SLIP_MAX} letras ou algarismos.`;

const kindSchema = z.enum(MANUAL_PAYMENT_KINDS as [ManualPaymentKind, ...ManualPaymentKind[]], { error: "Escolha cash ou TPA." });

/** A forma de pagamento e o talão. Só o TPA leva talão; no cash, o que vier no campo não conta. */
function parseManual(rawMethod: unknown, rawSlip: unknown): { readonly ok: true; readonly value: ManualPayment } | { readonly ok: false; readonly fieldErrors: Record<string, string> } {
  const kind = kindSchema.safeParse(text(rawMethod));
  if (!kind.success) return { ok: false, fieldErrors: { method: "Escolha cash ou TPA." } };
  if (kind.data === "CASH") return { ok: true, value: { kind: "CASH", slip: null } };
  const slip = normalizeSlip(text(rawSlip));
  return slip === null ? { ok: false, fieldErrors: { slip: SLIP_ERROR } } : { ok: true, value: { kind: "POS_TERMINAL", slip } };
}

function allowed(actor: Actor): boolean {
  return canRequestPayments(actor) && canOverridePayments(actor);
}

// ── Novo pedido já pago ─────────────────────────────────────────────────────────────────────────

export interface PaidRequestInput extends NewRequestInput {
  /** «CASH» ou «POS_TERMINAL». */
  readonly method?: unknown;
  /** O n.º do talão, no TPA. */
  readonly slip?: unknown;
}

export type CreatePaidRequestResult = PaymentsResult<{ readonly requestId: string; readonly replayed: boolean; readonly method: ManualPaymentKind }>;

export async function createPaidRequest(deps: PaymentsDeps, actor: Actor, raw: PaidRequestInput, request: StorageRequestContext): Promise<CreatePaidRequestResult> {
  if (!allowed(actor)) return FORBIDDEN;
  const parsed = parseNewRequest(raw);
  const manual = parseManual(raw.method, raw.slip);
  if (!parsed.ok || !manual.ok) {
    return { ok: false, code: "invalid", fieldErrors: { ...(parsed.ok ? {} : parsed.fieldErrors), ...(manual.ok ? {} : manual.fieldErrors) } };
  }
  const blocked = await limited(deps, actor);
  if (blocked) return blocked;

  // O pedido tem sempre um código de link (a base exige-o). Num pedido pago não se mostra: não há nada a pagar.
  const code = deps.codes.create();
  const opened = await deps.store.openPaidRequest(actor, {
    ...parsed.value, currency: GATEWAY_CURRENCY, codeHash: code.hash, merchantRef: merchantRefFromEntropy(deps.entropy.bytes(16)),
  }, manual.value, request);
  switch (opened.outcome) {
    case "client_not_found": return { ok: false, code: "invalid", fieldErrors: { clientId: "Escolha o cliente da lista." } };
    case "project_not_found": return { ok: false, code: "invalid", fieldErrors: { projectId: "Este projecto não é do cliente escolhido." } };
    case "key_reused": return KEY_REUSED;
    case "slip_used": return SLIP_USED;
    default: return { ok: true, requestId: opened.requestId, replayed: opened.outcome === "replayed", method: manual.value.kind };
  }
}

// ── Pedido por pagar, pago ao balcão ────────────────────────────────────────────────────────────

export interface ManualPaymentInput {
  readonly requestId?: unknown;
  readonly method?: unknown;
  readonly slip?: unknown;
  readonly idempotencyKey?: unknown;
}

const recordSchema = z.object({ requestId: z.string().trim().regex(ID), idempotencyKey: idempotencyKeySchema });

/**
 * Dá um pedido por pagar como pago em cash ou TPA. A referência já dada não se cancela no banco: fica até expirar,
 * e se o cliente também a pagar o verificador regista o crédito com o alerta «pago outra vez» (ADR-049 D6).
 */
export async function recordManualPayment(
  deps: PaymentsDeps, actor: Actor, raw: ManualPaymentInput, request: StorageRequestContext,
): Promise<PaymentsResult<{ readonly replayed: boolean; readonly method: ManualPaymentKind }>> {
  if (!allowed(actor)) return FORBIDDEN;
  const parsed = recordSchema.safeParse({ requestId: text(raw.requestId), idempotencyKey: text(raw.idempotencyKey) });
  if (!parsed.success) {
    const fieldErrors = fieldErrorsOf(parsed.error);
    return "requestId" in fieldErrors ? NOT_FOUND : { ok: false, code: "invalid", fieldErrors };
  }
  const manual = parseManual(raw.method, raw.slip);
  if (!manual.ok) return { ok: false, code: "invalid", fieldErrors: manual.fieldErrors };
  const blocked = await limited(deps, actor);
  if (blocked) return blocked;

  const recorded = await deps.store.recordManualPayment(actor, parsed.data.requestId, {
    ...manual.value, merchantRef: merchantRefFromEntropy(deps.entropy.bytes(16)), idempotencyKey: parsed.data.idempotencyKey,
  }, request);
  switch (recorded.outcome) {
    case "not_found": return NOT_FOUND;
    case "not_open": return NOT_OPEN;
    case "key_reused": return KEY_REUSED;
    case "slip_used": return SLIP_USED;
    default: return { ok: true, replayed: recorded.outcome === "replayed", method: manual.value.kind };
  }
}
