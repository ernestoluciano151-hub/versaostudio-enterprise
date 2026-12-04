// Livro-razão de uma fatura (ADR-013 §4). Só se acrescenta: o sentido está em `direction`, nunca
// no sinal do valor. Saldo em dívida = débitos − créditos. Corrigir = estornar (mesmo valor, sentido
// oposto, mesmas ligações) e lançar de novo; nunca alterar nem apagar.
//
//   emissão:          DÉBITO  total da fatura      (o cliente passa a dever)
//   pagamento:        CRÉDITO valor recebido
//   reembolso:        DÉBITO  valor devolvido      (volta a dever, se a fatura continuar válida)
//   nota de crédito:  CRÉDITO total da nota, na fatura original
//   anulação:         estorno de cada movimento ainda não estornado → saldo 0

export type LedgerDirection = "DEBIT" | "CREDIT";

export type LedgerEntryType =
  | "PAYMENT_RECEIVED" | "REFUND_ISSUED" | "FEE_CHARGED" | "INVOICE_ISSUED"
  | "CREDIT_NOTE" | "ADJUSTMENT" | "FX_DIFFERENCE" | "WRITE_OFF"
  /** Débito de um pedido de pagamento (ADR-046). Os movimentos do pedido estão em payment-request.ts. */
  | "PAYMENT_REQUESTED";

export interface LedgerEntry {
  readonly id: string;
  readonly entryType: LedgerEntryType;
  readonly direction: LedgerDirection;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly invoiceId: string | null;
  readonly paymentId: string | null;
  readonly refundId: string | null;
  readonly reversalOfId: string | null;
}

export type NewLedgerEntry = Omit<LedgerEntry, "id">;

export class LedgerRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerRuleError";
  }
}

const opposite = (d: LedgerDirection): LedgerDirection => (d === "DEBIT" ? "CREDIT" : "DEBIT");

/** Débitos − créditos. */
export function balance(entries: readonly Pick<LedgerEntry, "direction" | "amountMinor">[]): bigint {
  return entries.reduce((sum, e) => sum + (e.direction === "DEBIT" ? e.amountMinor : -e.amountMinor), 0n);
}

function entry(fields: Omit<NewLedgerEntry, "paymentId" | "refundId" | "reversalOfId"> & Partial<NewLedgerEntry>): NewLedgerEntry {
  if (fields.amountMinor <= 0n) throw new LedgerRuleError("Um movimento tem valor positivo; o sentido diz se é débito ou crédito.");
  return { paymentId: null, refundId: null, reversalOfId: null, ...fields };
}

export const invoiceIssued = (invoiceId: string, totalMinor: bigint, currency: string): NewLedgerEntry =>
  entry({ entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: totalMinor, currency, invoiceId });

export const paymentReceived = (invoiceId: string, paymentId: string, amountMinor: bigint, currency: string): NewLedgerEntry =>
  entry({ entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor, currency, invoiceId, paymentId });

export const refundIssued = (invoiceId: string, paymentId: string, refundId: string, amountMinor: bigint, currency: string): NewLedgerEntry =>
  entry({ entryType: "REFUND_ISSUED", direction: "DEBIT", amountMinor, currency, invoiceId, paymentId, refundId });

export const creditNote = (originalInvoiceId: string, totalMinor: bigint, currency: string): NewLedgerEntry =>
  entry({ entryType: "CREDIT_NOTE", direction: "CREDIT", amountMinor: totalMinor, currency, invoiceId: originalInvoiceId });

/** Estorno de um movimento: mesmo valor, moeda e ligações, sentido oposto. Nunca de um estorno. */
export function reversalOf(original: LedgerEntry, existing: readonly LedgerEntry[]): NewLedgerEntry {
  if (original.reversalOfId !== null) throw new LedgerRuleError("Um estorno não se estorna; registe um movimento novo.");
  if (existing.some((e) => e.reversalOfId === original.id)) throw new LedgerRuleError("Este movimento já foi estornado.");
  return {
    entryType: "ADJUSTMENT",
    direction: opposite(original.direction),
    amountMinor: original.amountMinor,
    currency: original.currency,
    invoiceId: original.invoiceId,
    paymentId: original.paymentId,
    refundId: original.refundId,
    reversalOfId: original.id,
  };
}

/** Anular uma fatura: estornar tudo o que ainda não foi estornado. O saldo fica 0. */
export function voidInvoice(entries: readonly LedgerEntry[]): NewLedgerEntry[] {
  const reversed = new Set(entries.flatMap((e) => (e.reversalOfId ? [e.reversalOfId] : [])));
  const reversals = entries.filter((e) => e.reversalOfId === null && !reversed.has(e.id)).map((e) => reversalOf(e, entries));
  const after = [...entries, ...reversals];
  if (balance(after) !== 0n) throw new LedgerRuleError("Anulação não deixou o saldo a zero.");
  return reversals;
}

export type InvoiceStatus = "ISSUED" | "PARTIALLY_PAID" | "PAID";

/**
 * Estado de cobrança de uma fatura emitida e não anulada. `paidMinor` = recebido líquido de
 * reembolsos. Uma nota de crédito reduz o saldo sem pagamento: a fatura continua ISSUED.
 */
export function collectionStatus(totalMinor: bigint, dueMinor: bigint, paidMinor: bigint): InvoiceStatus {
  if (dueMinor < 0n) throw new LedgerRuleError("Saldo negativo: recebido mais do que o devido; registe o excesso à parte.");
  if (dueMinor > totalMinor) throw new LedgerRuleError("Saldo acima do total da fatura.");
  if (paidMinor < 0n || paidMinor > totalMinor) throw new LedgerRuleError("Valor pago fora do intervalo da fatura.");
  if (dueMinor === 0n) return "PAID";
  return paidMinor > 0n ? "PARTIALLY_PAID" : "ISSUED";
}
