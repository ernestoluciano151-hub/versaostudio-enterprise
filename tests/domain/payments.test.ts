import { describe, expect, it } from "vitest";
import { GatewayAmountError, gatewayDecimalToMinor, minorToGatewayDecimal } from "@/domain/billing/gateway-amount";
import { parseGatewayDate, toGatewayDate } from "@/domain/billing/gateway-date";
import { GATEWAY_DESCRIPTION_FALLBACK, GATEWAY_DESCRIPTION_MAX, gatewayDescription } from "@/domain/billing/gateway-description";
import { MERCHANT_REF_LENGTH, MerchantRefError, isSiteMerchantRef, merchantRefFromEntropy } from "@/domain/billing/merchant-ref";
import {
  PaymentRequestRuleError, canCancelRequest, canIssueNewReference, cleanRequestText, isValidCancelReason, newRequestViolations,
  normalizePayCode, parseAmountInput, payLink, publicFirstName, referenceDisplay, requestAfterCapture, requestCredit, requestDebit, requestDebitReversal,
} from "@/domain/billing/payment-request";
import { PAYMENT_STATUSES, PaymentTransitionError, canTransition, isAwaitingConfirmation, transition, type PaymentStatus } from "@/domain/billing/payment-state";
import {
  EXPIRY_GRACE_MS, INITIATED_GRACE_MS, decideMissingCharge, decideVerification, translateGatewayStatus, type GatewayCharge, type PaymentUnderCheck,
} from "@/domain/billing/payment-verification";

// ADR-046 (pagamentos por referência pelo EasyPay): as regras de dinheiro, sem base de dados nem rede.

const kz = (kwanzas: number) => BigInt(kwanzas) * 100n;

describe("máquina de estados do pagamento (payments-strategy §2)", () => {
  const allowed: Record<PaymentStatus, PaymentStatus[]> = {
    INITIATED: ["PENDING", "CAPTURED", "FAILED", "EXPIRED", "CANCELLED"],
    PENDING: ["CAPTURED", "FAILED", "EXPIRED", "CANCELLED"],
    CAPTURED: ["PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED"],
    PARTIALLY_REFUNDED: ["REFUNDED", "DISPUTED"],
    FAILED: [], EXPIRED: [], CANCELLED: [], REFUNDED: [],
    DISPUTED: ["REFUNDED"],
  };

  it("só as 15 transições da tabela passam; todas as outras são recusadas", () => {
    let passed = 0;
    for (const from of PAYMENT_STATUSES) {
      for (const to of PAYMENT_STATUSES) {
        const expected = allowed[from].includes(to);
        expect(canTransition(from, to), `${from} → ${to}`).toBe(expected);
        if (expected) passed += 1;
      }
    }
    expect(passed).toBe(15);
  });

  it("um pagamento falhado, expirado ou cancelado nunca passa a pago", () => {
    for (const from of ["FAILED", "EXPIRED", "CANCELLED"] as const) {
      expect(() => transition(from, "CAPTURED")).toThrow(PaymentTransitionError);
    }
  });

  it("repetir o estado actual não muda nada e não é erro", () => {
    for (const s of PAYMENT_STATUSES) expect(transition(s, s)).toEqual({ status: s, changed: false });
    expect(transition("PENDING", "CAPTURED")).toEqual({ status: "CAPTURED", changed: true });
  });

  it("só INITIATED e PENDING estão por confirmar", () => {
    expect(PAYMENT_STATUSES.filter(isAwaitingConfirmation)).toEqual(["INITIATED", "PENDING"]);
  });
});

describe("montante entre cêntimos e o decimal do gateway", () => {
  it("cêntimos → decimal com duas casas, por texto", () => {
    expect(minorToGatewayDecimal(kz(6_500))).toBe("6500.00");
    expect(minorToGatewayDecimal(650_050n)).toBe("6500.50");
    expect(minorToGatewayDecimal(5n)).toBe("0.05");
    expect(minorToGatewayDecimal(123_456_789_012_345_678n)).toBe("1234567890123456.78");
  });

  it("zero e negativos não são pagamentos", () => {
    expect(() => minorToGatewayDecimal(0n)).toThrow(GatewayAmountError);
    expect(() => minorToGatewayDecimal(-1n)).toThrow(GatewayAmountError);
  });

  it("decimal → cêntimos, em texto ou em número, sem perder nada", () => {
    expect(gatewayDecimalToMinor("6500")).toBe(650_000n);
    expect(gatewayDecimalToMinor("6500.5")).toBe(650_050n);
    expect(gatewayDecimalToMinor("6500.50")).toBe(650_050n);
    expect(gatewayDecimalToMinor(" 6500.05 ")).toBe(650_005n);
    expect(gatewayDecimalToMinor(6500)).toBe(650_000n);
    expect(gatewayDecimalToMinor(6500.5)).toBe(650_050n);
    expect(gatewayDecimalToMinor("1234567890123456.78")).toBe(123_456_789_012_345_678n);
    expect(gatewayDecimalToMinor("0.10")).toBe(10n);
  });

  it("ida e volta dá o mesmo valor", () => {
    for (const v of [1n, 99n, 100n, 101n, 650_000n, 9_999_999_999n]) expect(gatewayDecimalToMinor(minorToGatewayDecimal(v))).toBe(v);
  });

  it("recusa o que não se lê com certeza", () => {
    for (const bad of ["", "abc", "-5", "6500.123", "6,500.00", "6500,00", "1e3", "6500.", ".5", "65 00", "+10"]) {
      expect(() => gatewayDecimalToMinor(bad), bad).toThrow(GatewayAmountError);
    }
    for (const bad of [0.1 + 0.2, Number.NaN, Number.POSITIVE_INFINITY, -1, 1e21]) {
      expect(() => gatewayDecimalToMinor(bad), String(bad)).toThrow(GatewayAmountError);
    }
  });
});

describe("identificador da cobrança (D9: aplicação partilhada com o VN INVOICE)", () => {
  const bytes = (fill: number) => new Uint8Array(16).fill(fill);

  it("15 caracteres, começa por VD, só algarismos e maiúsculas sem I nem O", () => {
    for (const fill of [0, 1, 7, 128, 255]) {
      const ref = merchantRefFromEntropy(bytes(fill));
      expect(ref).toHaveLength(MERCHANT_REF_LENGTH);
      expect(ref).toMatch(/^VD[0-9A-HJ-NP-Z]{13}$/);
      expect(isSiteMerchantRef(ref)).toBe(true);
    }
  });

  it("nunca começa por VN, que é o prefixo do VN INVOICE", () => {
    for (let i = 0; i < 256; i += 1) expect(merchantRefFromEntropy(bytes(i)).startsWith("VN")).toBe(false);
  });

  it("a mesma entropia dá o mesmo identificador; entropia diferente dá outro", () => {
    const a = Uint8Array.from({ length: 16 }, (_, i) => i);
    const b = Uint8Array.from({ length: 16 }, (_, i) => 15 - i);
    expect(merchantRefFromEntropy(a)).toBe(merchantRefFromEntropy(a));
    expect(merchantRefFromEntropy(a)).not.toBe(merchantRefFromEntropy(b));
    expect(merchantRefFromEntropy(bytes(0))).toBe("VD0000000000000");
  });

  it("recusa entropia a menos", () => {
    expect(() => merchantRefFromEntropy(new Uint8Array(15))).toThrow(MerchantRefError);
  });

  it("os identificadores de outro sistema não são do site", () => {
    for (const other of ["VN0000000000000", "VD000000000000", "VD00000000000000", "vd0000000000000", "VD00000000000I0", "VD00000000000O0", ""]) {
      expect(isSiteMerchantRef(other), other).toBe(false);
    }
  });
});

describe("descrição enviada ao gateway", () => {
  it("tira acentos e caracteres especiais e junta os espaços", () => {
    expect(gatewayDescription("Sessão de fotografia: estúdio (2 h) — «Ação»!")).toBe("Sessao de fotografia estudio 2 h Acao");
    expect(gatewayDescription("  Vídeo   institucional\n50%  ")).toBe("Video institucional 50");
  });

  it("corta ao tamanho máximo, sem espaço no fim", () => {
    const long = gatewayDescription("palavra ".repeat(20));
    expect(long.length).toBeLessThanOrEqual(GATEWAY_DESCRIPTION_MAX);
    expect(long).toBe(long.trim());
    expect(long).toMatch(/^[A-Za-z0-9 ]+$/);
  });

  it("sem nada aproveitável, usa o texto por omissão", () => {
    expect(gatewayDescription("«—»")).toBe(GATEWAY_DESCRIPTION_FALLBACK);
    expect(gatewayDescription("")).toBe(GATEWAY_DESCRIPTION_FALLBACK);
    expect(GATEWAY_DESCRIPTION_FALLBACK).toMatch(/^[A-Za-z0-9 ]+$/);
  });
});

describe("tradução dos estados do gateway", () => {
  it("Requested e Pending ficam por confirmar; Success é pago; Failed falhou", () => {
    expect(translateGatewayStatus("Requested")).toBe("PENDING");
    expect(translateGatewayStatus("Pending")).toBe("PENDING");
    expect(translateGatewayStatus("Success")).toBe("CAPTURED");
    expect(translateGatewayStatus("Failed")).toBe("FAILED");
    expect(translateGatewayStatus(" success ")).toBe("CAPTURED");
  });

  it("Cancelled não foi pago; Expired é a referência fora da validade", () => {
    expect(translateGatewayStatus("Cancelled")).toBe("FAILED");
    expect(translateGatewayStatus("CANCELED")).toBe("FAILED");
    expect(translateGatewayStatus("Expired")).toBe("EXPIRED");
    expect(translateGatewayStatus(" EXPIRED ")).toBe("EXPIRED");
  });

  it("um estado que não se conhece nunca é pago", () => {
    for (const raw of ["", "Paid", "Succeeded", "OK", "Successful", null, undefined]) expect(translateGatewayStatus(raw), String(raw)).toBe("UNKNOWN");
  });
});

describe("datas do gateway (ADR-046 D4)", () => {
  it("sem fuso lê-se como UTC, com ou sem fracções de segundo", () => {
    expect(parseGatewayDate("2022-01-01T15:00:00")).toEqual(new Date("2022-01-01T15:00:00Z"));
    expect(parseGatewayDate(" 2026-12-05T09:30:00.1234567 ")).toEqual(new Date("2026-12-05T09:30:00.123Z"));
    expect(parseGatewayDate("2026-12-05T09:30:00.5")).toEqual(new Date("2026-12-05T09:30:00.500Z"));
  });

  it("um fuso explícito é respeitado", () => {
    expect(parseGatewayDate("2026-12-05T10:00:00Z")).toEqual(new Date("2026-12-05T10:00:00Z"));
    expect(parseGatewayDate("2026-12-05T10:00:00+01:00")).toEqual(new Date("2026-12-05T09:00:00Z"));
    expect(parseGatewayDate("2026-12-05T10:00:00.0000000+0100")).toEqual(new Date("2026-12-05T09:00:00Z"));
    expect(parseGatewayDate("2026-12-05T10:00:00-03:00")).toEqual(new Date("2026-12-05T13:00:00Z"));
  });

  it("o que não é uma data completa não se lê", () => {
    for (const raw of ["", "2026-12-05", "05/12/2026 10:00", "2026-12-05 10:00:00", "2026-13-05T10:00:00", "2026-12-05T25:00:00", "amanhã", "2026-12-05T10:00", null, undefined, 1_796_464_800_000, {}]) {
      expect(parseGatewayDate(raw), String(raw)).toBeNull();
    }
  });

  it("escreve em UTC, sem fuso nem fracções, e volta a ler a mesma data", () => {
    const date = new Date("2026-12-07T10:00:00.987Z");
    expect(toGatewayDate(date)).toBe("2026-12-07T10:00:00");
    expect(parseGatewayDate(toGatewayDate(date))).toEqual(new Date("2026-12-07T10:00:00Z"));
  });
});

describe("verificador: o que fazer com a resposta do gateway (ADR-006 §2)", () => {
  const expiresAt = new Date("2026-12-04T10:00:00Z");
  const before = new Date("2026-12-03T12:00:00Z");
  const payment = (o: Partial<PaymentUnderCheck> = {}): PaymentUnderCheck => ({
    status: "PENDING", amountMinor: kz(6_500), currency: "AOA", merchantRef: "VD0000000000001", expiresAt, ...o,
  });
  const charge = (o: Partial<GatewayCharge> = {}): GatewayCharge => ({
    merchantRef: "VD0000000000001", status: "CAPTURED", amountMinor: kz(6_500), currency: "AOA", ...o,
  });

  it("pago, com o montante e a moeda guardados: confirma", () => {
    expect(decideVerification(payment(), charge(), before)).toEqual({ action: "capture", feeMinor: 0n });
    expect(decideVerification(payment({ status: "INITIATED" }), charge(), before)).toEqual({ action: "capture", feeMinor: 0n });
  });

  it("pago com outro montante, outra moeda ou sem montante: não confirma e alerta", () => {
    for (const c of [charge({ amountMinor: kz(6_500) - 1n }), charge({ amountMinor: kz(6_500) + 1n }), charge({ amountMinor: null }), charge({ currency: "USD" }), charge({ currency: null })]) {
      expect(decideVerification(payment(), c, before)).toEqual({ action: "keep", alert: "AMOUNT_MISMATCH" });
    }
  });

  it("uma cobrança de outro identificador não muda nada, mesmo paga", () => {
    expect(decideVerification(payment(), charge({ merchantRef: "VN0000000000001" }), before)).toEqual({ action: "keep", alert: "REFERENCE_MISMATCH" });
  });

  it("estado desconhecido: fica e alerta", () => {
    expect(decideVerification(payment(), charge({ status: "UNKNOWN" }), before)).toEqual({ action: "keep", alert: "UNKNOWN_STATUS" });
  });

  it("falhado no gateway: falha", () => {
    expect(decideVerification(payment(), charge({ status: "FAILED" }), before)).toEqual({ action: "fail" });
  });

  it("expirado no gateway: expira quando a validade guardada também passou, com a mesma tolerância", () => {
    const expired = charge({ status: "EXPIRED" });
    const at = (ms: number) => new Date(expiresAt.getTime() + ms);
    expect(decideVerification(payment(), expired, before)).toEqual({ action: "keep" });
    expect(decideVerification(payment(), expired, at(EXPIRY_GRACE_MS - 1))).toEqual({ action: "keep" });
    expect(decideVerification(payment(), expired, at(EXPIRY_GRACE_MS))).toEqual({ action: "expire" });
    // Sem validade guardada (pagamento ainda iniciado), a palavra do gateway chega.
    expect(decideVerification(payment({ status: "INITIATED", expiresAt: null }), expired, before)).toEqual({ action: "expire" });
    // Um pagamento já fechado não muda.
    expect(decideVerification(payment({ status: "CAPTURED" }), expired, at(EXPIRY_GRACE_MS))).toEqual({ action: "keep" });
  });

  it("por confirmar: fica até a validade passar, com tolerância", () => {
    const pending = charge({ status: "PENDING" });
    const at = (ms: number) => new Date(expiresAt.getTime() + ms);
    expect(decideVerification(payment(), pending, before)).toEqual({ action: "keep" });
    expect(decideVerification(payment(), pending, at(0))).toEqual({ action: "keep" });
    expect(decideVerification(payment(), pending, at(EXPIRY_GRACE_MS - 1))).toEqual({ action: "keep" });
    expect(decideVerification(payment(), pending, at(EXPIRY_GRACE_MS))).toEqual({ action: "expire" });
    expect(decideVerification(payment({ expiresAt: null }), pending, at(EXPIRY_GRACE_MS * 10))).toEqual({ action: "keep" });
  });

  it("pago mesmo depois da validade: confirma (o dinheiro entrou)", () => {
    expect(decideVerification(payment(), charge(), new Date(expiresAt.getTime() + EXPIRY_GRACE_MS * 2))).toEqual({ action: "capture", feeMinor: 0n });
  });

  it("um pagamento já confirmado não volta a ser tocado", () => {
    for (const status of ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED"] as const) {
      for (const c of [charge(), charge({ status: "FAILED" }), charge({ status: "PENDING" }), charge({ status: "UNKNOWN" })]) {
        expect(decideVerification(payment({ status }), c, before)).toEqual({ action: "keep" });
      }
    }
  });

  it("pago no gateway depois de o termos fechado: não muda e alerta", () => {
    for (const status of ["FAILED", "EXPIRED", "CANCELLED"] as const) {
      expect(decideVerification(payment({ status }), charge(), before)).toEqual({ action: "keep", alert: "CAPTURED_AFTER_CLOSED" });
      expect(decideVerification(payment({ status }), charge({ status: "FAILED" }), before)).toEqual({ action: "keep" });
    }
  });
});

describe("pedido de pagamento (D2, D11)", () => {
  it("criar: descrição de 3 a 200 caracteres, montante positivo, em kwanzas", () => {
    const ok = { description: "Sessão de fotografia no estúdio", amountMinor: kz(25_000), currency: "AOA" };
    expect(newRequestViolations(ok)).toEqual([]);
    expect(newRequestViolations({ ...ok, description: "  ab  " })).toEqual(["DESCRIPTION_LENGTH"]);
    expect(newRequestViolations({ ...ok, description: "a".repeat(201) })).toEqual(["DESCRIPTION_LENGTH"]);
    expect(newRequestViolations({ ...ok, description: "a".repeat(200) })).toEqual([]);
    expect(newRequestViolations({ ...ok, amountMinor: 0n })).toEqual(["AMOUNT_NOT_POSITIVE"]);
    expect(newRequestViolations({ ...ok, amountMinor: -100n })).toEqual(["AMOUNT_NOT_POSITIVE"]);
    expect(newRequestViolations({ ...ok, currency: "USD" })).toEqual(["CURRENCY_NOT_SUPPORTED"]);
    expect(newRequestViolations({ description: "", amountMinor: 0n, currency: "EUR" })).toEqual(["DESCRIPTION_LENGTH", "AMOUNT_NOT_POSITIVE", "CURRENCY_NOT_SUPPORTED"]);
  });

  it("cancelar: só um pedido por pagar, com motivo de 10 a 500 caracteres", () => {
    expect(canCancelRequest("OPEN")).toBe(true);
    expect(canCancelRequest("PAID")).toBe(false);
    expect(canCancelRequest("CANCELLED")).toBe(false);
    expect(isValidCancelReason("Cliente desistiu")).toBe(true);
    expect(isValidCancelReason("   curto   ")).toBe(false);
    expect(isValidCancelReason("a".repeat(500))).toBe(true);
    expect(isValidCancelReason("a".repeat(501))).toBe(false);
  });

  it("nova referência: só num pedido por pagar sem pagamento em curso nem confirmado", () => {
    expect(canIssueNewReference("OPEN", [])).toBe(true);
    expect(canIssueNewReference("OPEN", ["EXPIRED"])).toBe(true);
    expect(canIssueNewReference("OPEN", ["EXPIRED", "FAILED", "CANCELLED"])).toBe(true);
    expect(canIssueNewReference("OPEN", ["EXPIRED", "PENDING"])).toBe(false);
    expect(canIssueNewReference("OPEN", ["INITIATED"])).toBe(false);
    expect(canIssueNewReference("OPEN", ["CAPTURED"])).toBe(false);
    expect(canIssueNewReference("PAID", ["EXPIRED"])).toBe(false);
    expect(canIssueNewReference("CANCELLED", ["EXPIRED"])).toBe(false);
  });

  it("pagamento confirmado: o pedido por pagar fica pago; nos outros casos alerta", () => {
    expect(requestAfterCapture("OPEN")).toEqual({ status: "PAID" });
    expect(requestAfterCapture("CANCELLED")).toEqual({ status: "CANCELLED", alert: "PAID_AFTER_CANCEL" });
    expect(requestAfterCapture("PAID")).toEqual({ status: "PAID", alert: "PAID_TWICE" });
  });
});

describe("movimentos do pedido no livro-razão (ADR-046 §3)", () => {
  const request = { id: "req_1", amountMinor: kz(25_000), currency: "AOA", projectId: "proj_1" };
  const saldo = (entries: readonly { direction: "DEBIT" | "CREDIT"; amountMinor: bigint }[]) =>
    entries.reduce((s, e) => s + (e.direction === "DEBIT" ? e.amountMinor : -e.amountMinor), 0n);

  it("criar o pedido lança um débito no projecto", () => {
    expect(requestDebit(request)).toEqual({
      entryType: "PAYMENT_REQUESTED", direction: "DEBIT", amountMinor: kz(25_000), currency: "AOA",
      paymentRequestId: "req_1", projectId: "proj_1", paymentId: null, reversalOfId: null,
    });
    expect(requestDebit({ ...request, projectId: null }).projectId).toBeNull();
  });

  it("o pagamento confirmado lança o crédito e o saldo fica a zero", () => {
    const debit = requestDebit(request);
    const credit = requestCredit(request, { id: "pay_1", amountMinor: kz(25_000), currency: "AOA" });
    expect(credit).toEqual({
      entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: kz(25_000), currency: "AOA",
      paymentRequestId: "req_1", projectId: "proj_1", paymentId: "pay_1", reversalOfId: null,
    });
    expect(saldo([debit])).toBe(kz(25_000));
    expect(saldo([debit, credit])).toBe(0n);
  });

  it("um pagamento que não tem o montante e a moeda do pedido não entra", () => {
    expect(() => requestCredit(request, { id: "pay_1", amountMinor: kz(25_000) - 1n, currency: "AOA" })).toThrow(PaymentRequestRuleError);
    expect(() => requestCredit(request, { id: "pay_1", amountMinor: kz(25_000), currency: "USD" })).toThrow(PaymentRequestRuleError);
  });

  it("cancelar estorna o débito: mesmas ligações, sentido oposto, saldo a zero", () => {
    const debit = { ...requestDebit(request), id: "led_1" };
    const reversal = requestDebitReversal(debit);
    expect(reversal).toEqual({
      entryType: "ADJUSTMENT", direction: "CREDIT", amountMinor: kz(25_000), currency: "AOA",
      paymentRequestId: "req_1", projectId: "proj_1", paymentId: null, reversalOfId: "led_1",
    });
    expect(saldo([debit, reversal])).toBe(0n);
  });

  it("só se estorna o débito original", () => {
    const debit = { ...requestDebit(request), id: "led_1" };
    const credit = { ...requestCredit(request, { id: "pay_1", amountMinor: kz(25_000), currency: "AOA" }), id: "led_2" };
    const reversal = { ...requestDebitReversal(debit), id: "led_3" };
    expect(() => requestDebitReversal(credit)).toThrow(PaymentRequestRuleError);
    expect(() => requestDebitReversal(reversal)).toThrow(PaymentRequestRuleError);
  });

  it("nenhum movimento tem valor zero ou negativo", () => {
    expect(() => requestDebit({ ...request, amountMinor: 0n })).toThrow(PaymentRequestRuleError);
    expect(() => requestDebit({ ...request, amountMinor: -1n })).toThrow(PaymentRequestRuleError);
  });
});

describe("cobrança que o gateway não encontra (ADR-046 D11: nada fica preso)", () => {
  const initiatedAt = new Date("2026-12-03T10:00:00Z");
  const expiresAt = new Date("2026-12-04T10:00:00Z");
  const after = (base: Date, ms: number) => new Date(base.getTime() + ms);

  it("um pagamento iniciado sem cobrança falha depois de 15 minutos, e não antes", () => {
    const payment = { status: "INITIATED" as const, initiatedAt, expiresAt: null };
    expect(INITIATED_GRACE_MS).toBe(15 * 60 * 1000);
    expect(decideMissingCharge(payment, after(initiatedAt, INITIATED_GRACE_MS - 1))).toEqual({ action: "keep" });
    expect(decideMissingCharge(payment, after(initiatedAt, INITIATED_GRACE_MS))).toEqual({ action: "fail" });
  });

  it("um pagamento com referência não falha por a cobrança desaparecer: alerta, e expira com a validade", () => {
    const payment = { status: "PENDING" as const, initiatedAt, expiresAt };
    expect(decideMissingCharge(payment, after(expiresAt, EXPIRY_GRACE_MS - 1))).toEqual({ action: "keep", alert: "CHARGE_MISSING" });
    expect(decideMissingCharge(payment, after(expiresAt, EXPIRY_GRACE_MS))).toEqual({ action: "expire" });
    expect(decideMissingCharge({ ...payment, expiresAt: null }, after(expiresAt, 10 * EXPIRY_GRACE_MS))).toEqual({ action: "keep", alert: "CHARGE_MISSING" });
  });

  it("um pagamento já fechado ou confirmado não muda", () => {
    for (const status of ["CAPTURED", "FAILED", "EXPIRED", "CANCELLED", "REFUNDED"] as const) {
      expect(decideMissingCharge({ status, initiatedAt, expiresAt }, after(expiresAt, 10 * EXPIRY_GRACE_MS))).toEqual({ action: "keep" });
    }
  });
});

describe("o que o comercial escreve (ADR-046 D2)", () => {
  it("o montante em kwanzas passa a cêntimos por texto: a vírgula separa os cêntimos, o ponto e o espaço os milhares", () => {
    expect(parseAmountInput("6500")).toBe(kz(6_500));
    expect(parseAmountInput(" 6 500 ")).toBe(kz(6_500));
    expect(parseAmountInput("6.500")).toBe(kz(6_500));
    expect(parseAmountInput("1.250.000,5")).toBe(125_000_050n);
    expect(parseAmountInput("6\u00a0500,05")).toBe(650_005n);
    expect(parseAmountInput("0,01")).toBe(1n);
    expect(parseAmountInput("9999999999999,99")).toBe(999_999_999_999_999n);
  });

  it("recusa o que não se lê com certeza", () => {
    for (const bad of ["", " ", "abc", "-5", "+5", "1e3", "6500.50", "12.5", "6,500", "6.50,00", "1,2,3", "12,345", "Kz 100", "100 Kz", "12345678901234"]) {
      expect(parseAmountInput(bad), bad).toBeNull();
    }
  });

  it("a descrição fica sem caracteres de controlo e com os espaços juntos", () => {
    expect(cleanRequestText("  Sessão de\tfotos\n no   estúdio\u0007 ")).toBe("Sessão de fotos no estúdio");
    expect(cleanRequestText("\u0000\u001f")).toBe("");
  });
});

describe("página pública (ADR-046 §3)", () => {
  const now = new Date("2026-12-03T10:00:00Z");
  const at = (ms: number) => new Date(now.getTime() + ms);

  it("o código do link só tem letras, algarismos, hífen e sublinhado, entre 16 e 64", () => {
    expect(normalizePayCode("  AbCdEfGh_1234-5678  ")).toBe("AbCdEfGh_1234-5678");
    for (const bad of ["", "curto", "a".repeat(15), "a".repeat(65), "../../../../etc/passwd", "AbCdEfGh 12345678", "AbCdEfGh%2F12345678", "ábcdefgh12345678"]) {
      expect(normalizePayCode(bad), bad).toBeNull();
    }
  });

  it("o link não repete a barra do endereço do site", () => {
    expect(payLink("https://versaodigitallda.com/", "AbCdEfGh_1234-5678")).toBe("https://versaodigitallda.com/pagar/AbCdEfGh_1234-5678");
    expect(payLink("https://versaodigitallda.com", "AbCdEfGh_1234-5678")).toBe("https://versaodigitallda.com/pagar/AbCdEfGh_1234-5678");
  });

  it("só o primeiro nome do cliente", () => {
    expect(publicFirstName("  Ana Maria  Ferreira ")).toBe("Ana");
    expect(publicFirstName("Rui")).toBe("Rui");
    expect(publicFirstName("   ")).toBe("");
  });

  it("a referência mostra-se válida só antes da data do gateway, sem tolerância", () => {
    expect(referenceDisplay(null, now)).toBe("none");
    expect(referenceDisplay({ status: "INITIATED", expiresAt: null }, now)).toBe("none");
    expect(referenceDisplay({ status: "PENDING", expiresAt: at(1) }, now)).toBe("active");
    expect(referenceDisplay({ status: "PENDING", expiresAt: now }, now)).toBe("expired");
    expect(referenceDisplay({ status: "PENDING", expiresAt: null }, now)).toBe("expired");
    for (const status of ["FAILED", "EXPIRED", "CANCELLED"] as const) expect(referenceDisplay({ status, expiresAt: at(3_600_000) }, now)).toBe("expired");
    for (const status of ["CAPTURED", "REFUNDED"] as const) expect(referenceDisplay({ status, expiresAt: at(3_600_000) }, now)).toBe("none");
  });
});
