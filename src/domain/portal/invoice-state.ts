// Facturas como o cliente as vê (ADR-036 Fase 4): paga, por pagar ou vencida. Só documentos emitidos (com
// número e data de emissão); rascunhos e anuladas nunca aparecem. Montantes em bigint na menor unidade
// (CLAUDE.md regra 1). Sem pagamento online nesta fase.

export type InvoiceStatusValue = "DRAFT" | "ISSUED" | "PARTIALLY_PAID" | "PAID" | "OVERDUE" | "VOID";
export type InvoiceTypeValue = "PROFORMA" | "INVOICE" | "RECEIPT" | "CREDIT_NOTE";
export type ClientInvoiceState = "paga" | "por_pagar" | "vencida";

export const INVOICE_STATE_LABELS: Readonly<Record<ClientInvoiceState, string>> = {
  paga: "Paga",
  por_pagar: "Por pagar",
  vencida: "Vencida",
};

export const INVOICE_TYPE_LABELS: Readonly<Record<InvoiceTypeValue, string>> = {
  INVOICE: "Factura",
  RECEIPT: "Recibo",
  PROFORMA: "Factura pró-forma",
  CREDIT_NOTE: "Nota de crédito",
};

export interface InvoiceFacts {
  readonly status: InvoiceStatusValue;
  readonly number: string | null;
  readonly issuedAt: Date | null;
  readonly dueAt: Date | null;
  readonly dueMinor: bigint;
}

export function isInvoiceVisibleToClient(invoice: Pick<InvoiceFacts, "status" | "number" | "issuedAt">): boolean {
  return invoice.status !== "DRAFT" && invoice.status !== "VOID" && invoice.number !== null && invoice.issuedAt !== null;
}

/** Paga quando nada falta; vencida quando passou o prazo (ou a equipa a marcou); senão, por pagar. */
export function clientInvoiceState(invoice: InvoiceFacts, now: Date): ClientInvoiceState {
  if (invoice.status === "PAID" || invoice.dueMinor <= 0n) return "paga";
  if (invoice.status === "OVERDUE" || (invoice.dueAt !== null && invoice.dueAt.getTime() < now.getTime())) return "vencida";
  return "por_pagar";
}

/** Em aberto por moeda (por pagar + vencidas), por ordem de moeda. Um cliente fora de Angola pode ter USD. */
export function openTotals(invoices: readonly (InvoiceFacts & { readonly currency: string })[], now: Date): { currency: string; amountMinor: bigint }[] {
  const totals = new Map<string, bigint>();
  for (const invoice of invoices) {
    if (!isInvoiceVisibleToClient(invoice) || clientInvoiceState(invoice, now) === "paga") continue;
    totals.set(invoice.currency, (totals.get(invoice.currency) ?? 0n) + invoice.dueMinor);
  }
  return [...totals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amountMinor]) => ({ currency, amountMinor }));
}
