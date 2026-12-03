// Pedido de pagamento (ADR-046 D2, D10, D11). O comercial cria-o no backoffice; o cliente paga por referência.
// Funções puras: as regras do pedido e os movimentos que ele lança no livro-razão.
//
//   criar o pedido:      DÉBITO  montante do pedido     (o cliente passa a dever; no projecto, se houver)
//   pagamento confirmado: CRÉDITO montante recebido
//   cancelar por pagar:   estorno do débito              (a dívida desaparece; fica o registo)
//
// A referência expira; o pedido e a dívida não (D11). Só o cancelamento, com motivo, tira a dívida.

import { GATEWAY_CURRENCY } from "./gateway-amount";
import { isAwaitingConfirmation, type PaymentStatus } from "./payment-state";

export type PaymentRequestStatus = "OPEN" | "PAID" | "CANCELLED";

export const REQUEST_DESCRIPTION_MIN = 3;
export const REQUEST_DESCRIPTION_MAX = 200;
export const CANCEL_REASON_MIN = 10;
export const CANCEL_REASON_MAX = 500;

export class PaymentRequestRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentRequestRuleError";
  }
}

export type NewRequestViolation = "DESCRIPTION_LENGTH" | "AMOUNT_NOT_POSITIVE" | "CURRENCY_NOT_SUPPORTED";

export interface NewRequestInput {
  readonly description: string;
  readonly amountMinor: bigint;
  readonly currency: string;
}

/** O que impede criar o pedido. Lista vazia = pode criar. */
export function newRequestViolations(input: NewRequestInput): NewRequestViolation[] {
  const violations: NewRequestViolation[] = [];
  const length = input.description.trim().length;
  if (length < REQUEST_DESCRIPTION_MIN || length > REQUEST_DESCRIPTION_MAX) violations.push("DESCRIPTION_LENGTH");
  if (input.amountMinor <= 0n) violations.push("AMOUNT_NOT_POSITIVE");
  if (input.currency !== GATEWAY_CURRENCY) violations.push("CURRENCY_NOT_SUPPORTED");
  return violations;
}

/** Só se cancela um pedido por pagar. Um pedido pago corrige-se com um reembolso, que é outro processo (D7). */
export function canCancelRequest(status: PaymentRequestStatus): boolean {
  return status === "OPEN";
}

export function isValidCancelReason(reason: string): boolean {
  const length = reason.trim().length;
  return length >= CANCEL_REASON_MIN && length <= CANCEL_REASON_MAX;
}

/**
 * Nova referência no mesmo pedido (D11): só num pedido por pagar em que nenhum pagamento esteja em curso
 * nem confirmado. Garante um só pagamento em curso por pedido.
 */
export function canIssueNewReference(status: PaymentRequestStatus, payments: readonly PaymentStatus[]): boolean {
  if (status !== "OPEN") return false;
  return !payments.some((p) => isAwaitingConfirmation(p) || p === "CAPTURED");
}

export type CaptureAlert =
  /** Entrou dinheiro num pedido que tinha sido cancelado: fica como crédito do cliente e alguém decide. */
  | "PAID_AFTER_CANCEL"
  /** Segundo pagamento confirmado no mesmo pedido. */
  | "PAID_TWICE";

/** O que acontece ao pedido quando um pagamento seu é confirmado. O crédito entra sempre no livro-razão. */
export function requestAfterCapture(status: PaymentRequestStatus): { readonly status: PaymentRequestStatus; readonly alert?: CaptureAlert } {
  if (status === "OPEN") return { status: "PAID" };
  return { status, alert: status === "CANCELLED" ? "PAID_AFTER_CANCEL" : "PAID_TWICE" };
}

// ── Livro-razão ──

export type RequestLedgerEntryType = "PAYMENT_REQUESTED" | "PAYMENT_RECEIVED" | "ADJUSTMENT";

export interface RequestLedgerEntry {
  readonly entryType: RequestLedgerEntryType;
  readonly direction: "DEBIT" | "CREDIT";
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly paymentRequestId: string;
  /** Projecto do pedido; `null` num serviço avulso, sem projecto. */
  readonly projectId: string | null;
  readonly paymentId: string | null;
  readonly reversalOfId: string | null;
}

export interface RequestForLedger {
  readonly id: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly projectId: string | null;
}

function positive(amountMinor: bigint): bigint {
  if (amountMinor <= 0n) throw new PaymentRequestRuleError("Um movimento tem valor positivo; o sentido diz se é débito ou crédito.");
  return amountMinor;
}

/** Criar o pedido: o cliente passa a dever o montante. */
export function requestDebit(request: RequestForLedger): RequestLedgerEntry {
  return {
    entryType: "PAYMENT_REQUESTED", direction: "DEBIT", amountMinor: positive(request.amountMinor), currency: request.currency,
    paymentRequestId: request.id, projectId: request.projectId, paymentId: null, reversalOfId: null,
  };
}

/**
 * Pagamento confirmado: crédito do que foi recebido. O verificador já comparou o montante com o guardado;
 * aqui recusa-se, por segurança, um pagamento que não seja o montante exacto do pedido.
 */
export function requestCredit(request: RequestForLedger, payment: { readonly id: string; readonly amountMinor: bigint; readonly currency: string }): RequestLedgerEntry {
  if (payment.amountMinor !== request.amountMinor || payment.currency !== request.currency) {
    throw new PaymentRequestRuleError("O pagamento não tem o montante e a moeda do pedido.");
  }
  return {
    entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: positive(payment.amountMinor), currency: payment.currency,
    paymentRequestId: request.id, projectId: request.projectId, paymentId: payment.id, reversalOfId: null,
  };
}

/** Cancelar um pedido por pagar: estorno do débito, com as mesmas ligações e o sentido oposto. */
export function requestDebitReversal(debit: RequestLedgerEntry & { readonly id: string }): RequestLedgerEntry {
  if (debit.entryType !== "PAYMENT_REQUESTED" || debit.direction !== "DEBIT" || debit.reversalOfId !== null) {
    throw new PaymentRequestRuleError("Só se estorna o débito original do pedido.");
  }
  return {
    entryType: "ADJUSTMENT", direction: "CREDIT", amountMinor: debit.amountMinor, currency: debit.currency,
    paymentRequestId: debit.paymentRequestId, projectId: debit.projectId, paymentId: null, reversalOfId: debit.id,
  };
}
