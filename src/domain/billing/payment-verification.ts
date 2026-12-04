// O verificador único, em regras (ADR-006 §2 e §3, ADR-046 §3). O webhook, a página aberta e a tarefa periódica
// são só gatilhos: todos acabam aqui, com o que o gateway respondeu à consulta. Função pura: recebe o pagamento
// guardado e a cobrança lida do gateway e diz o que fazer. Nunca recebe o corpo de um aviso.

import { isAwaitingConfirmation, type PaymentStatus } from "./payment-state";

/** Estado de uma cobrança no gateway, já traduzido. */
export type GatewayChargeStatus = "PENDING" | "CAPTURED" | "FAILED" | "EXPIRED" | "UNKNOWN";

/**
 * Estados da AppyPay: «Requested» e «Pending» ficam por confirmar, «Success» é pago, «Failed» e «Cancelled» não
 * foram pagos e «Expired» é a referência fora da validade (a página de erros da documentação lista os cinco). Um
 * estado que não se conhece não muda nada: fica UNKNOWN e alerta.
 */
export function translateGatewayStatus(raw: string | null | undefined): GatewayChargeStatus {
  switch ((raw ?? "").trim().toLowerCase()) {
    case "requested":
    case "pending":
      return "PENDING";
    case "success":
      return "CAPTURED";
    case "failed":
    case "cancelled":
    case "canceled":
      return "FAILED";
    case "expired":
      return "EXPIRED";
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
  /**
   * Comissão do gateway sobre esta cobrança (`applicationFeeAmount` na AppyPay, a confirmar no ambiente de
   * testes). `null` ou ausente quando a resposta não a trouxe ou não se conseguiu ler.
   */
  readonly feeMinor?: bigint | null;
}

export type VerificationAlert =
  /** O gateway respondeu com um estado que não conhecemos. */
  | "UNKNOWN_STATUS"
  /** A cobrança devolvida não é a deste pagamento. */
  | "REFERENCE_MISMATCH"
  /** Pago, mas o montante ou a moeda não são os guardados. */
  | "AMOUNT_MISMATCH"
  /** O gateway diz pago num pagamento que já fechámos como falhado, expirado ou cancelado. */
  | "CAPTURED_AFTER_CLOSED"
  /** Tínhamos a referência e o gateway diz que a cobrança não existe. */
  | "CHARGE_MISSING"
  /** Pago, mas a comissão que o gateway diz é negativa ou maior do que o montante: não entra no livro-razão. */
  | "FEE_OUT_OF_RANGE";

export type VerificationDecision =
  /** `feeMinor` é a comissão a registar (0 sem comissão conhecida); com `alert`, alguém tem de olhar para ela. */
  | { readonly action: "capture"; readonly feeMinor: bigint; readonly alert?: VerificationAlert }
  | { readonly action: "fail" }
  | { readonly action: "expire" }
  /** Não muda nada agora. Com `alert`, alguém tem de olhar. */
  | { readonly action: "keep"; readonly alert?: VerificationAlert };

/**
 * Tolerância depois da validade da referência antes de a dar por expirada: um pagamento feito no último
 * minuto pode ser confirmado pelo gateway com atraso.
 */
export const EXPIRY_GRACE_MS = 30 * 60 * 1000;

/** A validade da referência passou há mais tempo do que a tolerância. Sem data de validade, nunca. */
function pastExpiry(expiresAt: Date | null, now: Date): boolean {
  return expiresAt !== null && now.getTime() >= expiresAt.getTime() + EXPIRY_GRACE_MS;
}

/**
 * A comissão de uma cobrança paga (ADR-046 §5: cada comissão entra no livro-razão). Sem comissão na resposta fica
 * 0 e não se lança nada. Uma comissão negativa ou maior do que o montante não se regista: fica 0 e alerta, e o
 * pagamento confirma-se na mesma, porque o que o cliente pagou não depende dela.
 */
export function captureFee(amountMinor: bigint, feeMinor: bigint | null | undefined): { readonly feeMinor: bigint; readonly alert?: "FEE_OUT_OF_RANGE" } {
  if (feeMinor === null || feeMinor === undefined) return { feeMinor: 0n };
  if (feeMinor < 0n || feeMinor > amountMinor) return { feeMinor: 0n, alert: "FEE_OUT_OF_RANGE" };
  return { feeMinor };
}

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
        ? { action: "capture", ...captureFee(payment.amountMinor, charge.feeMinor) }
        : { action: "keep", alert: "AMOUNT_MISMATCH" };
    case "FAILED":
      return { action: "fail" };
    case "EXPIRED":
      // O gateway já não deixa pagar. Com a validade guardada espera-se a tolerância na mesma: um pagamento do
      // último minuto pode aparecer confirmado com atraso.
      return payment.expiresAt === null || pastExpiry(payment.expiresAt, now) ? { action: "expire" } : { action: "keep" };
    case "PENDING":
      return pastExpiry(payment.expiresAt, now) ? { action: "expire" } : { action: "keep" };
  }
}

/**
 * Tempo que um pagamento pode ficar sem cobrança no gateway antes de ser dado por falhado. Cobre o pedido que
 * ficou a meio (tempo limite, rede) e a cobrança que o gateway ainda não mostra na consulta.
 */
export const INITIATED_GRACE_MS = 15 * 60 * 1000;

/**
 * O gateway respondeu que a cobrança deste pagamento não existe. Um pagamento iniciado que nunca chegou a ter
 * cobrança falha depois da tolerância, para não prender o pedido (ADR-046 D11: um só pagamento em curso). Um
 * pagamento que já tinha referência não falha por isto: alerta, e expira com a validade, como os outros.
 */
export function decideMissingCharge(
  payment: Pick<PaymentUnderCheck, "status" | "expiresAt"> & { readonly initiatedAt: Date },
  now: Date,
): VerificationDecision {
  if (!isAwaitingConfirmation(payment.status)) return { action: "keep" };
  if (payment.status === "INITIATED") {
    return now.getTime() >= payment.initiatedAt.getTime() + INITIATED_GRACE_MS ? { action: "fail" } : { action: "keep" };
  }
  return pastExpiry(payment.expiresAt, now) ? { action: "expire" } : { action: "keep", alert: "CHARGE_MISSING" };
}
