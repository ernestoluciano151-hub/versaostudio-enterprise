// Textos dos pedidos de pagamento no backoffice (ADR-046). Puro, para testar sem browser. O estado vai sempre em
// texto; a cor só acompanha (verde pago, âmbar por pagar, vermelho cancelado ou falhado).
import type { ReferenceIssue } from "@/application/billing/verify-payment";
import type { ManualPaymentKind, PaymentRequestStatus, ReferenceDisplay } from "@/domain/billing/payment-request";
import type { PaymentStatus } from "@/domain/billing/payment-state";
import type { Tone } from "../../_components/panel/primitives";

export const REQUEST_STATUS: Readonly<Record<PaymentRequestStatus, { readonly label: string; readonly tone: Tone }>> = {
  OPEN: { label: "Por pagar", tone: "warning" },
  PAID: { label: "Pago", tone: "success" },
  CANCELLED: { label: "Cancelado", tone: "danger" },
};

export const PAYMENT_STATUS: Readonly<Record<PaymentStatus, { readonly label: string; readonly tone: Tone }>> = {
  INITIATED: { label: "A pedir a referência", tone: "warning" },
  PENDING: { label: "À espera do pagamento", tone: "warning" },
  CAPTURED: { label: "Pago", tone: "success" },
  FAILED: { label: "Falhou", tone: "danger" },
  EXPIRED: { label: "Expirou", tone: "neutral" },
  CANCELLED: { label: "Cancelado", tone: "danger" },
  PARTIALLY_REFUNDED: { label: "Reembolsado em parte", tone: "neutral" },
  REFUNDED: { label: "Reembolsado", tone: "neutral" },
  DISPUTED: { label: "Em disputa", tone: "danger" },
};

/** O que dizer da referência do pedido por pagar, no lugar dos dados quando não há referência válida. */
export const REFERENCE_STATE_TEXT: Readonly<Record<Exclude<ReferenceDisplay, "active">, string>> = {
  expired: "A referência expirou ou falhou. A dívida continua: gere uma referência nova para o cliente.",
  none: "Ainda não há referência. O gateway não respondeu; a verificação de 5 em 5 minutos tenta outra vez, ou gere uma referência nova.",
};

export const REFERENCE_ISSUE_TEXT: Readonly<Record<ReferenceIssue, string>> = {
  gateway_rejected: "O gateway recusou a referência. O pedido ficou registado; tente gerar uma referência nova daqui a pouco.",
  gateway_unconfirmed: "O gateway não confirmou a referência a tempo. O pedido ficou registado; a verificação resolve em poucos minutos.",
};

/** Cash e TPA (ADR-049): como aparecem nos formulários. */
export const MANUAL_METHOD_TEXT: Readonly<Record<ManualPaymentKind, { readonly label: string; readonly hint: string; readonly paid: string }>> = {
  CASH: { label: "Cash", hint: "O cliente pagou em dinheiro, ao balcão.", paid: "Pago em cash." },
  POS_TERMINAL: { label: "TPA", hint: "O cliente pagou com cartão no TPA do estúdio. Precisa do n.º do talão.", paid: "Pago por TPA." },
};

/** Os filtros da lista, como ligações (?estado=…). */
export const STATUS_FILTERS: readonly { readonly key: PaymentRequestStatus | ""; readonly label: string }[] = [
  { key: "", label: "Todos" },
  { key: "OPEN", label: "Por pagar" },
  { key: "PAID", label: "Pagos" },
  { key: "CANCELLED", label: "Cancelados" },
];

export function filterHref(key: PaymentRequestStatus | ""): string {
  return key === "" ? "/admin/pagamentos" : `/admin/pagamentos?estado=${key}`;
}

/** O filtro pedido no endereço, se for um dos conhecidos. */
export function currentFilter(raw: string | string[] | undefined): PaymentRequestStatus | "" {
  return STATUS_FILTERS.find((f) => f.key !== "" && f.key === raw)?.key ?? "";
}

/** Avisos depois de uma acção que redirecciona (?feito=…): só textos fixos, nada do endereço vai para a página. */
export const DONE_NOTICES = {
  cancelado: "Pedido cancelado. A dívida desapareceu e o motivo ficou registado.",
  referencia: "Referência nova gerada. Copie a mensagem e envie-a ao cliente.",
  activa: "A referência actual ainda é válida: não foi gerada outra.",
  pago: "Ao verificar, o pedido já estava pago.",
  rejeitada: REFERENCE_ISSUE_TEXT.gateway_rejected,
  por_confirmar: REFERENCE_ISSUE_TEXT.gateway_unconfirmed,
  balcao: "Pagamento ao balcão registado. O pedido ficou pago e o cliente recebe o comprovativo por e-mail.",
} as const;
