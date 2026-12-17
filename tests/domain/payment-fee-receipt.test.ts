// Etapa 9 do ADR-046: a comissão do gateway (§5), o aviso «pago, por facturar» ao Financeiro e o comprovativo ao
// cliente (D6). Regras puras; o envio está em tests/application e a base em tests/db.
import { describe, expect, it } from "vitest";
import { receiptContent, isSendableEmail, type ReceiptFacts } from "@/domain/billing/payment-receipt";
import {
  MANUAL_PAYMENT_STORAGE, PAYEE, PaymentRequestRuleError, canRecordManualPayment, financeCaptureNotice, isManualPaymentKind, normalizeSlip, requestFee,
  requestPaymentMethodLabel, requestPaymentMethodOf,
} from "@/domain/billing/payment-request";
import { captureFee, decideVerification } from "@/domain/billing/payment-verification";

describe("comissão do gateway", () => {
  it("sem comissão na resposta fica 0; dentro do intervalo regista-se; fora dele fica 0 e alerta", () => {
    expect(captureFee(650_000n, null)).toEqual({ feeMinor: 0n });
    expect(captureFee(650_000n, undefined)).toEqual({ feeMinor: 0n });
    expect(captureFee(650_000n, 0n)).toEqual({ feeMinor: 0n });
    expect(captureFee(650_000n, 2_500n)).toEqual({ feeMinor: 2_500n });
    expect(captureFee(650_000n, 650_000n)).toEqual({ feeMinor: 650_000n });
    expect(captureFee(650_000n, 650_001n)).toEqual({ feeMinor: 0n, alert: "FEE_OUT_OF_RANGE" });
    expect(captureFee(650_000n, -1n)).toEqual({ feeMinor: 0n, alert: "FEE_OUT_OF_RANGE" });
  });

  it("o verificador confirma com a comissão; a comissão não decide se o pagamento se confirma", () => {
    const payment = { status: "PENDING" as const, amountMinor: 650_000n, currency: "AOA", merchantRef: "VD0123456789ABC", expiresAt: null };
    const charge = { merchantRef: "VD0123456789ABC", status: "CAPTURED" as const, amountMinor: 650_000n, currency: "AOA" };
    const now = new Date("2026-12-04T10:00:00Z");
    expect(decideVerification(payment, { ...charge, feeMinor: 2_500n }, now)).toEqual({ action: "capture", feeMinor: 2_500n });
    expect(decideVerification(payment, { ...charge, feeMinor: 9_999_999n }, now)).toEqual({ action: "capture", feeMinor: 0n, alert: "FEE_OUT_OF_RANGE" });
    // Com outro montante, nem a comissão certa confirma.
    expect(decideVerification(payment, { ...charge, amountMinor: 649_999n, feeMinor: 2_500n }, now)).toEqual({ action: "keep", alert: "AMOUNT_MISMATCH" });
  });

  it("o lançamento da comissão é um débito ligado ao pagamento e ao pedido, nunca ao projecto", () => {
    const payment = { id: "pay-1", amountMinor: 650_000n, currency: "AOA" };
    expect(requestFee({ id: "req-1" }, payment, 2_500n)).toEqual({
      entryType: "FEE_CHARGED", direction: "DEBIT", amountMinor: 2_500n, currency: "AOA", paymentRequestId: "req-1", projectId: null, paymentId: "pay-1", reversalOfId: null,
    });
    expect(() => requestFee({ id: "req-1" }, payment, 0n)).toThrow(PaymentRequestRuleError);
    expect(() => requestFee({ id: "req-1" }, payment, 650_001n)).toThrow(PaymentRequestRuleError);
  });
});

describe("aviso ao Financeiro (D6)", () => {
  const base = { clientName: "Ana Maria Ferreira", description: "Sessão de fotos", amountMinor: 650_000n, currency: "AOA" };

  it("pago: «pago, por facturar», com o cliente e o montante, e a factura no VN INVOICE", () => {
    expect(financeCaptureNotice({ ...base, alert: null })).toEqual({
      title: "Pago, por facturar: Ana Maria Ferreira · Kz 6.500",
      body: "«Sessão de fotos» foi pago por referência. Emita a factura no VN INVOICE.",
    });
  });

  it("pago num pedido já fechado: pede para rever e trata do reembolso manual", () => {
    expect(financeCaptureNotice({ ...base, alert: "PAID_AFTER_CANCEL" }).title).toBe("Pagamento a rever: Ana Maria Ferreira · Kz 6.500");
    expect(financeCaptureNotice({ ...base, alert: "PAID_AFTER_CANCEL" }).body).toContain("depois de o pedido ter sido cancelado");
    expect(financeCaptureNotice({ ...base, alert: "PAID_TWICE" }).body).toContain("o pedido já estava pago");
    expect(financeCaptureNotice({ ...base, alert: "PAID_TWICE" }).body).toContain("reembolso");
  });
});

describe("comprovativo ao cliente (D6)", () => {
  const facts: ReceiptFacts = {
    clientName: "Ana Maria Ferreira", description: "Sessão de fotos\nno estúdio", amountMinor: 650_050n, currency: "AOA",
    capturedAt: new Date("2026-12-04T14:20:00Z"), receiptNumber: "VD0123456789ABC", entity: "11620", reference: "123456789", method: "REFERENCE" as const, slip: null,
  };

  it("diz quem recebeu, o quê, quanto, quando (hora de Luanda) e como, e que não é uma factura", () => {
    const c = receiptContent(facts);
    expect(c.subject).toBe("Comprovativo de pagamento · Kz 6.500,50 · Versão Digital");
    expect(c.greeting).toBe("Olá Ana,");
    expect(Object.fromEntries(c.rows)).toEqual({
      "Comprovativo n.º": "VD0123456789ABC",
      "Pago a": `${PAYEE.name} (NIF ${PAYEE.taxId})`,
      "Descrição": "Sessão de fotos no estúdio",
      "Montante": "Kz 6.500,50",
      "Data": "04/12/26 15:20 (hora de Luanda)",
      "Forma de pagamento": "Pagamento por referência (entidade 11620, referência 123 456 789)",
    });
    expect(c.notes.join(" ")).toContain("Não é uma factura");
    expect(JSON.stringify(c)).not.toMatch(/—/);
  });

  it("sem referência guardada diz só o método; sem nome, cumprimenta sem nome", () => {
    const c = receiptContent({ ...facts, clientName: "  ", entity: null, reference: null });
    expect(c.greeting).toBe("Olá,");
    expect(Object.fromEntries(c.rows)["Forma de pagamento"]).toBe("Pagamento por referência");
  });

  it("só se envia para um endereço com forma de e-mail, numa só linha", () => {
    expect(isSendableEmail("ana@empresa.co.ao")).toBe(true);
    for (const bad of ["", "ana", "ana@empresa", "ana @empresa.ao", "ana@empresa.ao\nBcc: x@y.com", "Ana <ana@empresa.ao>", "a,b@c.ao", `${"a".repeat(320)}@x.ao`]) {
      expect(isSendableEmail(bad), bad).toBe(false);
    }
  });
});

describe("cash e TPA (ADR-049)", () => {
  const facts: ReceiptFacts = {
    clientName: "Ana", description: "Fotos", amountMinor: 400_000n, currency: "AOA", capturedAt: new Date("2026-12-17T14:20:00Z"),
    receiptNumber: "VD0123456789ABC", entity: null, reference: null, method: "REFERENCE", slip: null,
  };
  const methodRow = (f: ReceiptFacts) => receiptContent(f).rows.find(([label]) => label === "Forma de pagamento")?.[1];

  it("o comprovativo diz a forma de pagamento certa, com o talão no TPA", () => {
    expect(methodRow(facts)).toBe("Pagamento por referência");
    expect(methodRow({ ...facts, method: "CASH" })).toBe("Cash (numerário), ao balcão");
    expect(methodRow({ ...facts, method: "POS_TERMINAL", slip: "AB12-3" })).toBe("TPA (cartão Multicaixa), talão n.º AB12-3");
    expect(methodRow({ ...facts, method: "POS_TERMINAL", slip: null })).toBe("TPA (cartão Multicaixa), ao balcão");
  });

  it("o aviso ao Financeiro diz como foi pago", () => {
    const base = { clientName: "Ana", description: "Fotos", amountMinor: 400_000n, currency: "AOA", alert: null };
    expect(financeCaptureNotice(base).body).toContain("foi pago por referência");
    expect(financeCaptureNotice({ ...base, method: "CASH" }).body).toContain("foi pago em cash, ao balcão");
    expect(financeCaptureNotice({ ...base, method: "POS_TERMINAL" }).body).toContain("foi pago por TPA, ao balcão");
  });

  it("o talão: sem espaços, em maiúsculas, 3 a 30 letras, algarismos, «/» ou «-»", () => {
    expect(normalizeSlip(" ab 12-3 ")).toBe("AB12-3");
    expect(normalizeSlip("0001/26")).toBe("0001/26");
    expect(normalizeSlip("12")).toBeNull();
    expect(normalizeSlip("1".repeat(31))).toBeNull();
    expect(normalizeSlip("12;34")).toBeNull();
    expect(normalizeSlip("")).toBeNull();
  });

  it("cada forma tem o seu fornecedor e método; só um pedido por pagar se dá por pago ao balcão", () => {
    expect(MANUAL_PAYMENT_STORAGE).toEqual({ CASH: { provider: "CASH", method: "CASH" }, POS_TERMINAL: { provider: "POS_TERMINAL", method: "CARD_LOCAL" } });
    expect(requestPaymentMethodOf("APPYPAY")).toBe("REFERENCE");
    expect(requestPaymentMethodOf("CASH")).toBe("CASH");
    expect(requestPaymentMethodOf("POS_TERMINAL")).toBe("POS_TERMINAL");
    expect(requestPaymentMethodOf("STRIPE")).toBeNull();
    expect(isManualPaymentKind("REFERENCE")).toBe(false);
    expect(canRecordManualPayment("OPEN")).toBe(true);
    expect(canRecordManualPayment("PAID")).toBe(false);
    expect(canRecordManualPayment("CANCELLED")).toBe(false);
    expect(requestPaymentMethodLabel("POS_TERMINAL")).toBe("TPA");
  });
});
