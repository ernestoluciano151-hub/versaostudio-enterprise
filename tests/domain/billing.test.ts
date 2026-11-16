import { describe, expect, it } from "vitest";
import { InvoiceRuleError, computeInvoiceTotals, taxRound } from "@/domain/billing/invoice-totals";
import {
  LedgerRuleError,
  balance,
  collectionStatus,
  creditNote,
  invoiceIssued,
  paymentReceived,
  refundIssued,
  reversalOf,
  voidInvoice,
  type LedgerEntry,
  type NewLedgerEntry,
} from "@/domain/billing/ledger";

const kz = (kwanzas: number) => BigInt(kwanzas) * 100n;

describe("totais da fatura", () => {
  it("IVA 14 % sobre o subtotal, arredondado metade para cima", () => {
    const t = computeInvoiceTotals([
      { quantity: 1, unitAmountMinor: kz(150_000), taxRateBps: 1400 }, // sessão de estúdio
      { quantity: 3, unitAmountMinor: kz(25_000), taxRateBps: 1400 },  // horas de edição
    ]);
    expect(t.subtotalMinor).toBe(kz(225_000));
    expect(t.taxMinor).toBe(kz(31_500));
    expect(t.totalMinor).toBe(kz(256_500));
  });

  it("arredondamento: 0,5 cêntimo sobe, abaixo desce", () => {
    expect(taxRound(25n, 1400)).toBe(4n); // 3,5 → 4
    expect(taxRound(24n, 1400)).toBe(3n); // 3,36 → 3
    expect(taxRound(0n, 1400)).toBe(0n);
    expect(() => taxRound(-1n, 1400)).toThrow(InvoiceRuleError);
  });

  it("várias taxas: IVA por taxa", () => {
    const t = computeInvoiceTotals([
      { quantity: 1, unitAmountMinor: 1001n, taxRateBps: 1400 },
      { quantity: 1, unitAmountMinor: 1001n, taxRateBps: 500 },
      { quantity: 1, unitAmountMinor: 1001n, taxRateBps: 0 },
    ]);
    expect(t.taxMinor).toBe(140n + 50n + 0n);
    expect(t.totalMinor).toBe(3003n + 190n);
    expect(t.taxRateBps).toBe(1400);
  });

  it("desconto global: IVA sobre o valor descontado; só com uma taxa", () => {
    const t = computeInvoiceTotals([{ quantity: 2, unitAmountMinor: kz(50_000), taxRateBps: 1400 }], kz(10_000));
    expect(t.taxMinor).toBe(kz(12_600));
    expect(t.totalMinor).toBe(kz(102_600));
    expect(() => computeInvoiceTotals([
      { quantity: 1, unitAmountMinor: 100n, taxRateBps: 1400 },
      { quantity: 1, unitAmountMinor: 100n, taxRateBps: 0 },
    ], 10n)).toThrow(/uma taxa/);
  });

  it("valores máximos sem perda (bigint)", () => {
    const t = computeInvoiceTotals([{ quantity: 1000, unitAmountMinor: 9_000_000_000_000_000n, taxRateBps: 1400 }]);
    expect(t.subtotalMinor).toBe(9_000_000_000_000_000_000n);
    expect(t.taxMinor).toBe(1_260_000_000_000_000_000n);
  });

  it.each([
    ["sem linhas", () => computeInvoiceTotals([])],
    ["quantidade 0", () => computeInvoiceTotals([{ quantity: 0, unitAmountMinor: 1n, taxRateBps: 1400 }])],
    ["quantidade fraccionária", () => computeInvoiceTotals([{ quantity: 1.5, unitAmountMinor: 1n, taxRateBps: 1400 }])],
    ["preço negativo", () => computeInvoiceTotals([{ quantity: 1, unitAmountMinor: -1n, taxRateBps: 1400 }])],
    ["taxa acima de 100 %", () => computeInvoiceTotals([{ quantity: 1, unitAmountMinor: 1n, taxRateBps: 10001 }])],
    ["desconto negativo", () => computeInvoiceTotals([{ quantity: 1, unitAmountMinor: 1n, taxRateBps: 1400 }], -1n)],
    ["desconto acima do subtotal", () => computeInvoiceTotals([{ quantity: 1, unitAmountMinor: 1n, taxRateBps: 1400 }], 2n)],
  ])("recusa: %s", (_label, run) => {
    expect(run).toThrow(InvoiceRuleError);
  });
});

let seq = 0;
const posted = (e: NewLedgerEntry): LedgerEntry => ({ id: `le-${++seq}`, ...e });

describe("livro-razão de uma fatura", () => {
  const total = kz(256_500);

  it("emissão, pagamento parcial, pagamento final: saldo e estado", () => {
    const entries = [posted(invoiceIssued("inv", total, "AOA"))];
    expect(balance(entries)).toBe(total);
    expect(collectionStatus(total, balance(entries), 0n)).toBe("ISSUED");

    entries.push(posted(paymentReceived("inv", "pay-1", kz(100_000), "AOA")));
    expect(balance(entries)).toBe(kz(156_500));
    expect(collectionStatus(total, balance(entries), kz(100_000))).toBe("PARTIALLY_PAID");

    entries.push(posted(paymentReceived("inv", "pay-2", kz(156_500), "AOA")));
    expect(balance(entries)).toBe(0n);
    expect(collectionStatus(total, 0n, total)).toBe("PAID");
  });

  it("reembolso volta a pôr o valor em dívida", () => {
    const entries = [
      posted(invoiceIssued("inv", total, "AOA")),
      posted(paymentReceived("inv", "pay-1", total, "AOA")),
      posted(refundIssued("inv", "pay-1", "ref-1", kz(56_500), "AOA")),
    ];
    expect(balance(entries)).toBe(kz(56_500));
    expect(collectionStatus(total, kz(56_500), kz(200_000))).toBe("PARTIALLY_PAID");
  });

  it("nota de crédito reduz o saldo sem pagamento: a fatura continua emitida", () => {
    const entries = [posted(invoiceIssued("inv", total, "AOA")), posted(creditNote("inv", kz(56_500), "AOA"))];
    expect(balance(entries)).toBe(kz(200_000));
    expect(collectionStatus(total, kz(200_000), 0n)).toBe("ISSUED");
  });

  it("estorno: mesmo valor e ligações, sentido oposto; uma vez; nunca de um estorno", () => {
    const payment = posted(paymentReceived("inv", "pay-1", kz(1_000), "AOA"));
    const reversal = reversalOf(payment, [payment]);
    expect(reversal).toMatchObject({ direction: "DEBIT", amountMinor: kz(1_000), invoiceId: "inv", paymentId: "pay-1", reversalOfId: payment.id });
    const r = posted(reversal);
    expect(balance([payment, r])).toBe(0n);
    expect(() => reversalOf(payment, [payment, r])).toThrow(/já foi estornado/);
    expect(() => reversalOf(r, [payment, r])).toThrow(/não se estorna/);
  });

  it("anulação estorna o que falta e deixa o saldo a zero", () => {
    const issued = posted(invoiceIssued("inv", total, "AOA"));
    const pay = posted(paymentReceived("inv", "pay-1", kz(100_000), "AOA"));
    const payReversal = posted(reversalOf(pay, [issued, pay]));
    const entries = [issued, pay, payReversal];
    const reversals = voidInvoice(entries);
    expect(reversals).toHaveLength(1); // só a emissão; o pagamento já estava estornado
    expect(reversals[0]).toMatchObject({ direction: "CREDIT", reversalOfId: issued.id });
    expect(balance([...entries, ...reversals.map(posted)])).toBe(0n);
  });

  it("recusa valores não positivos e saldos impossíveis", () => {
    expect(() => paymentReceived("inv", "pay", 0n, "AOA")).toThrow(LedgerRuleError);
    expect(() => paymentReceived("inv", "pay", -5n, "AOA")).toThrow(LedgerRuleError);
    expect(() => collectionStatus(total, -1n, total)).toThrow(/Saldo negativo/);
    expect(() => collectionStatus(total, total + 1n, 0n)).toThrow(/acima do total/);
    expect(() => collectionStatus(total, 0n, total + 1n)).toThrow(/pago fora/);
  });
});
