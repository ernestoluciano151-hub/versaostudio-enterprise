// Totais de uma fatura, em inteiros na unidade menor (ADR-013 §4). A base de dados repete o
// cálculo no COMMIT (assert_invoice_consistent); os testes da base comparam os dois.
//
// Regras:
//   linha:      total = quantidade × preço unitário (sem IVA)
//   subtotal:   soma das linhas
//   desconto:   global, só com uma taxa de IVA em todas as linhas; nunca acima do subtotal
//   IVA:        por taxa, arredondado metade para cima ao cêntimo; com desconto, sobre (subtotal − desconto)
//   total:      subtotal − desconto + IVA

export interface InvoiceLineInput {
  readonly quantity: number;
  readonly unitAmountMinor: bigint;
  /** Pontos base: 1400 = 14 %. */
  readonly taxRateBps: number;
}

export interface InvoiceTotals {
  readonly lines: ReadonlyArray<{ readonly totalMinor: bigint; readonly taxRateBps: number }>;
  readonly subtotalMinor: bigint;
  readonly discountMinor: bigint;
  readonly taxRateBps: number;
  readonly taxMinor: bigint;
  readonly totalMinor: bigint;
}

export class InvoiceRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvoiceRuleError";
  }
}

/** IVA arredondado metade para cima (valores nunca negativos). */
export function taxRound(baseMinor: bigint, rateBps: number): bigint {
  if (baseMinor < 0n) throw new InvoiceRuleError("Base de IVA negativa.");
  return (baseMinor * BigInt(rateBps) + 5000n) / 10000n;
}

function assertRate(rateBps: number): void {
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10000) {
    throw new InvoiceRuleError(`Taxa de IVA inválida: ${rateBps} pontos base.`);
  }
}

export function computeInvoiceTotals(lines: readonly InvoiceLineInput[], discountMinor = 0n): InvoiceTotals {
  if (lines.length === 0) throw new InvoiceRuleError("Uma fatura tem pelo menos uma linha.");
  if (discountMinor < 0n) throw new InvoiceRuleError("Desconto negativo.");

  const computed = lines.map((line) => {
    if (!Number.isInteger(line.quantity) || line.quantity < 1) throw new InvoiceRuleError("Quantidade tem de ser um inteiro ≥ 1.");
    if (line.unitAmountMinor < 0n) throw new InvoiceRuleError("Preço unitário negativo.");
    assertRate(line.taxRateBps);
    return { totalMinor: BigInt(line.quantity) * line.unitAmountMinor, taxRateBps: line.taxRateBps };
  });

  const subtotalMinor = computed.reduce((sum, l) => sum + l.totalMinor, 0n);
  if (discountMinor > subtotalMinor) throw new InvoiceRuleError("Desconto acima do subtotal.");

  const rates = [...new Set(computed.map((l) => l.taxRateBps))].sort((a, b) => a - b);
  let taxMinor: bigint;
  if (discountMinor > 0n) {
    if (rates.length > 1) throw new InvoiceRuleError("Desconto global só com uma taxa de IVA; com várias, aplique o desconto às linhas.");
    taxMinor = taxRound(subtotalMinor - discountMinor, rates[0] ?? 0);
  } else {
    taxMinor = rates.reduce((sum, rate) => {
      const net = computed.filter((l) => l.taxRateBps === rate).reduce((s, l) => s + l.totalMinor, 0n);
      return sum + taxRound(net, rate);
    }, 0n);
  }

  return {
    lines: computed,
    subtotalMinor,
    discountMinor,
    // Taxa da fatura: a única taxa, ou a mais alta quando há várias (só informativa nesse caso).
    taxRateBps: rates[rates.length - 1] ?? 0,
    taxMinor,
    totalMinor: subtotalMinor - discountMinor + taxMinor,
  };
}
