// O verificador único, em regras (ADR-006 §2 e §3, ADR-046 §3). O webhook, a página aberta e a tarefa periódica
// são só gatilhos: todos acabam aqui, com o que o gateway respondeu à consulta. Função pura: recebe o pagamento
// guardado e a cobrança lida do gateway e diz o que fazer. Nunca recebe o corpo de um aviso.

import { isAwaitingConfirmation, type PaymentStatus } from "./payment-state";

/** Estado de uma cobrança no gateway, já traduzido. */
export type GatewayChargeStatus = "PENDING" | "CAPTURED" | "FAILED" | "UNKNOWN";

/**
 * Estados da AppyPay: «Requested» e «Pending» ficam por confirmar, «Success» é pago, «Failed» falhou. Um estado
 * que não se conhece não muda nada: fica UNKNOWN e alerta.
 */
export function translateGatewayStatus(raw: string | null | undefined): GatewayChargeStatus {
  switch ((raw ?? "").trim().toLowerCase()) {
    case "requested":
    case "pending":
      return "PENDING";
    case "success":
      return "CAPTURED";
    case "failed":
      return "FAILED";
    default:
      return "UNKNOWN";
  }
}

export interface PaymentUnderCheck {
  readonly status: PaymentStatus;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly merchantRef: string;
  /** Validade da referência, como o gateway a devolveu (ADR-046 D4). */
  readonly expiresAt: Date | null;
}

export interface GatewayCharge {
  readonly merchantRef: string;
  readonly status: GatewayChargeStatus;
  /** `null` quando a resposta não trouxe o montante ou não se conseguiu ler. */
  readonly amountMinor: bigint | null;
  readonly currency: string | null;
}

export type VerificationAlert =
  /** O gateway respondeu com um estado que não conhecemos. */
  | "UNKNOWN_STATUS"
  /** A cobrança devolvida não é a deste pagamento. */
  | "REFERENCE_MISMATCH"
  /** Pago, mas o montante ou a moeda não são os guardados. */
  | "AMOUNT_MISMATCH"
  /** O gateway diz pago num pagamento que já fechámos como falhado, expirado ou cancelado. */
  | "CAPTURED_AFTER_CLOSED";

export type VerificationDecision =
  | { readonly action: "capture" }
  | { readonly action: "fail" }
  | { readonly action: "expire" }
  /** Não muda nada agora. Com `alert`, alguém tem de olhar. */
  | { readonly action: "keep"; readonly alert?: VerificationAlert };

/**
 * Tolerância depois da validade da referência antes de a dar por expirada: um pagamento feito no último
 * minuto pode ser confirmado pelo gateway com atraso.
 */
export const EXPIRY_GRACE_MS = 30 * 60 * 1000;

export function decideVerification(payment: PaymentUnderCheck, charge: GatewayCharge, now: Date): VerificationDecision {
  if (charge.merchantRef !== payment.merchantRef) return { action: "keep", alert: "REFERENCE_MISMATCH" };

  if (!isAwaitingConfirmation(payment.status)) {
    const closedUnpaid = payment.status === "FAILED" || payment.status === "EXPIRED" || payment.status === "CANCELLED";
    return closedUnpaid && charge.status === "CAPTURED" ? { action: "keep", alert: "CAPTURED_AFTER_CLOSED" } : { action: "keep" };
  }

  switch (charge.status) {
    case "UNKNOWN":
      return { action: "keep", alert: "UNKNOWN_STATUS" };
    case "CAPTURED":
      // O montante confirmado tem de ser o guardado no servidor (CLAUDE.md, regra 2). Sem montante legível
      // não há confirmação.
      return charge.amountMinor === payment.amountMinor && charge.currency === payment.currency
        ? { action: "capture" }
        : { action: "keep", alert: "AMOUNT_MISMATCH" };
    case "FAILED":
      return { action: "fail" };
    case "PENDING":
      return payment.expiresAt !== null && now.getTime() >= payment.expiresAt.getTime() + EXPIRY_GRACE_MS
        ? { action: "expire" }
        : { action: "keep" };
  }
}
