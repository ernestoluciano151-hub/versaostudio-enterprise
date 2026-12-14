// O verificador único (ADR-006 §2 e §3, ADR-046 §3). O webhook, a página aberta e a tarefa periódica são só
// gatilhos: todos acabam em `verifyPayment`, que consulta a cobrança no gateway e só então muda o estado
// (CLAUDE.md, regra 3). Nada aqui recebe o corpo de um aviso. As regras estão em domain/billing; aqui fica a
// ordem dos passos e o que se grava.
import { gatewayDescription } from "@/domain/billing/gateway-description";
import { isSiteMerchantRef } from "@/domain/billing/merchant-ref";
import type { PaymentStatus } from "@/domain/billing/payment-state";
import { decideMissingCharge, decideVerification, type VerificationDecision } from "@/domain/billing/payment-verification";
import {
  REQUESTED_VALIDITY_HOURS, type GatewayChargeSnapshot, type PaymentAlertKind, type PaymentUnderWatch, type PaymentsDeps, type ReferenceView,
  type VerifierDeps,
} from "./ports";

/** A página aberta pergunta de 5 em 5 segundos; o gateway é consultado, no máximo, uma vez de 10 em 10 por pagamento. */
export const VERIFY_THROTTLE = { max: 1, windowSeconds: 10 } as const;

export type VerifyResult =
  | { readonly outcome: "not_found" }
  /** Identificador de outro sistema da mesma aplicação do EasyPay (D9). */
  | { readonly outcome: "ignored" }
  | { readonly outcome: "throttled"; readonly status: PaymentStatus }
  /** O gateway não respondeu: nada muda, e o ciclo seguinte volta a tentar. */
  | { readonly outcome: "gateway_unavailable"; readonly status: PaymentStatus }
  | { readonly outcome: "checked"; readonly status: PaymentStatus; readonly changed: boolean; readonly alert: PaymentAlertKind | null };

interface Applied {
  readonly status: PaymentStatus;
  readonly changed: boolean;
  readonly alert: PaymentAlertKind | null;
  /** Os dados para pagar, se o pagamento ficou pendente com referência nesta chamada. */
  readonly reference: ReferenceView | null;
}

async function raise(deps: Pick<PaymentsDeps, "alerts">, payment: PaymentUnderWatch, kind: PaymentAlertKind): Promise<void> {
  await deps.alerts.raise({ kind, organizationId: payment.organizationId, paymentId: payment.paymentId, merchantRef: payment.merchantRef });
}

async function applyDecision(
  deps: VerifierDeps, payment: PaymentUnderWatch, decision: VerificationDecision,
  detail: { readonly providerRef: string | null; readonly rawStatus: string | null; readonly missing: boolean },
): Promise<Pick<Applied, "status" | "changed" | "alert">> {
  switch (decision.action) {
    case "capture": {
      const captured = await deps.store.capturePayment(payment, { providerRef: detail.providerRef, rawStatus: detail.rawStatus, feeMinor: decision.feeMinor });
      if (captured.alert !== null) await raise(deps, payment, captured.alert);
      // A comissão fora do intervalo só alerta quando foi esta chamada a confirmar: o pagamento já confirmado não volta a ela.
      const feeAlert = captured.applied ? decision.alert ?? null : null;
      if (feeAlert !== null) await raise(deps, payment, feeAlert);
      return { status: captured.status, changed: captured.applied, alert: captured.alert ?? feeAlert };
    }
    case "fail":
    case "expire": {
      const to = decision.action === "fail" ? "FAILED" : "EXPIRED";
      const code = decision.action === "expire" ? "reference_expired" : detail.missing ? "charge_not_created" : "gateway_failed";
      const closed = await deps.store.closePayment(payment, to, { code, rawStatus: detail.rawStatus });
      return { status: closed.status, changed: closed.applied, alert: null };
    }
    case "keep": {
      if (decision.alert !== undefined) await raise(deps, payment, decision.alert);
      return { status: payment.status, changed: false, alert: decision.alert ?? null };
    }
  }
}

/**
 * O que fazer com a cobrança que o gateway devolveu. Um pagamento iniciado que encontra a sua cobrança ganha
 * a referência, desde que o montante seja o guardado: uma referência de outro montante nunca é mostrada.
 */
async function applyCharge(deps: VerifierDeps, payment: PaymentUnderWatch, charge: GatewayChargeSnapshot): Promise<Applied> {
  const detail = { providerRef: charge.providerRef, rawStatus: charge.rawStatus, missing: false };
  let current = payment;
  let changed = false;
  let reference: ReferenceView | null = null;

  if (current.status === "INITIATED" && charge.merchantRef === current.merchantRef) {
    const wrongAmount = charge.amountMinor !== null && (charge.amountMinor !== current.amountMinor || charge.currency !== current.currency);
    if (wrongAmount && charge.status !== "CAPTURED") {
      const closed = await deps.store.closePayment(current, "FAILED", { code: "amount_mismatch", rawStatus: charge.rawStatus });
      await raise(deps, current, "AMOUNT_MISMATCH");
      return { status: closed.status, changed: closed.applied, alert: "AMOUNT_MISMATCH", reference: null };
    }
    if (!wrongAmount && charge.reference !== null) {
      const attached = await deps.store.attachReference(current, { ...charge.reference, providerRef: charge.providerRef, rawStatus: charge.rawStatus });
      changed = attached.applied;
      if (attached.status === "PENDING") {
        reference = charge.reference;
        current = { ...current, status: "PENDING", expiresAt: charge.reference.expiresAt };
      } else {
        current = { ...current, status: attached.status };
      }
    }
  }

  const applied = await applyDecision(deps, current, decideVerification(current, charge, deps.clock.now()), detail);
  return { status: applied.status, changed: changed || applied.changed, alert: applied.alert, reference: applied.status === "PENDING" ? reference : null };
}

/**
 * Verifica um pagamento contra o gateway. `throttle` é para o gatilho público (a página aberta); o webhook, a
 * tarefa periódica e o backoffice consultam sempre.
 */
export async function verifyPayment(deps: VerifierDeps, payment: PaymentUnderWatch, options: { readonly throttle: boolean }): Promise<VerifyResult> {
  if (options.throttle) {
    const hit = await deps.limiter.hit(`payments:verify:${payment.paymentId}`, VERIFY_THROTTLE.max, VERIFY_THROTTLE.windowSeconds);
    if (!hit.allowed) return { outcome: "throttled", status: payment.status };
  }
  // O identificador da cobrança no gateway, se a referência já foi criada: a consulta vai por ele primeiro.
  const providerRef = payment.status === "PENDING" ? await deps.store.findProviderRef(payment) : null;
  const lookup = await deps.gateway.getCharge(payment.merchantRef, providerRef);
  if (lookup.outcome === "unavailable") return { outcome: "gateway_unavailable", status: payment.status };
  if (lookup.outcome === "not_found") {
    const applied = await applyDecision(deps, payment, decideMissingCharge(payment, deps.clock.now()), { providerRef: null, rawStatus: null, missing: true });
    return { outcome: "checked", ...applied };
  }
  const applied = await applyCharge(deps, payment, lookup.charge);
  return { outcome: "checked", status: applied.status, changed: applied.changed, alert: applied.alert };
}

/** Gatilho do webhook: pelo identificador que o aviso traz. O que o aviso diz do estado não entra aqui. */
export async function verifyByMerchantRef(deps: VerifierDeps, merchantRef: string): Promise<VerifyResult> {
  if (!isSiteMerchantRef(merchantRef)) return { outcome: "ignored" };
  const payment = await deps.store.findWatch({ merchantRef });
  if (payment === null) return { outcome: "not_found" };
  return verifyPayment(deps, payment, { throttle: false });
}

// ── Pedir a cobrança ────────────────────────────────────────────────────────────────────────────

export type ReferenceIssue =
  /** O gateway recusou a cobrança. O pedido fica por pagar; gera-se outra referência mais tarde. */
  | "gateway_rejected"
  /** Não se sabe se a cobrança ficou criada. O pagamento fica iniciado e a verificação resolve. */
  | "gateway_unconfirmed";

export interface ChargeOutcome {
  readonly status: PaymentStatus;
  readonly reference: ReferenceView | null;
  readonly issue: ReferenceIssue | null;
}

function chargeOutcome(applied: Applied): ChargeOutcome {
  if (applied.reference !== null) return { status: applied.status, reference: applied.reference, issue: null };
  return { status: applied.status, reference: null, issue: applied.status === "FAILED" ? "gateway_rejected" : applied.status === "INITIATED" ? "gateway_unconfirmed" : null };
}

/**
 * Pede ao gateway a cobrança de um pagamento iniciado. Com `consultFirst`, consulta primeiro pelo identificador:
 * é o que impede uma segunda cobrança quando o pedido anterior ficou a meio ou é repetido.
 */
export async function requestCharge(deps: VerifierDeps, payment: PaymentUnderWatch, options: { readonly consultFirst: boolean }): Promise<ChargeOutcome> {
  if (payment.status !== "INITIATED") return { status: payment.status, reference: null, issue: null };
  if (options.consultFirst) {
    const lookup = await deps.gateway.getCharge(payment.merchantRef);
    if (lookup.outcome === "unavailable") return { status: payment.status, reference: null, issue: "gateway_unconfirmed" };
    if (lookup.outcome === "found") return chargeOutcome(await applyCharge(deps, payment, lookup.charge));
  }
  const created = await deps.gateway.createCharge({
    merchantRef: payment.merchantRef, amountMinor: payment.amountMinor, currency: payment.currency,
    description: gatewayDescription(payment.description), validityHours: REQUESTED_VALIDITY_HOURS,
  });
  if (created.outcome === "unconfirmed") return { status: payment.status, reference: null, issue: "gateway_unconfirmed" };
  if (created.outcome === "rejected") {
    // Uma recusa não prova que a cobrança não existe: dois pedidos iguais ao mesmo tempo (duplo clique) pedem a
    // mesma cobrança e o gateway recusa o identificador repetido ao segundo. Consulta antes de fechar.
    const existing = await deps.gateway.getCharge(payment.merchantRef);
    if (existing.outcome === "unavailable") return { status: payment.status, reference: null, issue: "gateway_unconfirmed" };
    if (existing.outcome === "found") return chargeOutcome(await applyCharge(deps, payment, existing.charge));
    const closed = await deps.store.closePayment(payment, "FAILED", { code: `gateway_rejected:${created.code}`.slice(0, 100), rawStatus: null });
    return { status: closed.status, reference: null, issue: closed.status === "FAILED" ? "gateway_rejected" : null };
  }
  return chargeOutcome(await applyCharge(deps, payment, created.charge));
}

// ── Tarefa periódica ────────────────────────────────────────────────────────────────────────────

export const RECONCILE_BATCH = 200;
/** Com o gateway em baixo, a tarefa pára depois de três falhas seguidas e volta no ciclo seguinte. */
export const RECONCILE_MAX_UNAVAILABLE = 3;

export interface ReconcileSummary {
  readonly checked: number;
  readonly captured: number;
  readonly failed: number;
  readonly expired: number;
  readonly alerts: number;
  readonly unavailable: number;
  readonly errors: number;
  readonly stoppedEarly: boolean;
}

/** Verifica os pagamentos por confirmar (de 5 em 5 minutos). O erro de um pagamento não pára os outros. */
export async function reconcileAwaitingPayments(deps: VerifierDeps, limit: number = RECONCILE_BATCH): Promise<ReconcileSummary> {
  const payments = await deps.store.listAwaiting(limit);
  const summary = { checked: 0, captured: 0, failed: 0, expired: 0, alerts: 0, unavailable: 0, errors: 0, stoppedEarly: false };
  let unavailableInARow = 0;
  for (const payment of payments) {
    let result: VerifyResult;
    try {
      result = await verifyPayment(deps, payment, { throttle: false });
    } catch {
      summary.errors += 1;
      continue;
    }
    if (result.outcome === "gateway_unavailable") {
      summary.unavailable += 1;
      unavailableInARow += 1;
      if (unavailableInARow >= RECONCILE_MAX_UNAVAILABLE) {
        summary.stoppedEarly = true;
        break;
      }
      continue;
    }
    unavailableInARow = 0;
    if (result.outcome !== "checked") continue;
    summary.checked += 1;
    if (result.alert !== null) summary.alerts += 1;
    if (!result.changed) continue;
    if (result.status === "CAPTURED") summary.captured += 1;
    else if (result.status === "FAILED") summary.failed += 1;
    else if (result.status === "EXPIRED") summary.expired += 1;
  }
  return summary;
}
