// O que se mostra e envia ao cliente de um pedido de pagamento (ADR-046 D2, D5): quem recebe, a mensagem para o
// WhatsApp (só o primeiro nome), a referência agrupada e o montante sem Float.
import { describe, expect, it } from "vitest";
import { PAYEE, formatRequestAmount, groupReference, paymentMessage } from "@/domain/billing/payment-request";

describe("quem recebe (D5)", () => {
  it("a marca e a empresa, com o NIF da Versão de Negócios", () => {
    expect(PAYEE).toEqual({ name: "Versão Digital, uma marca da Versão de Negócios", taxId: "5002174308" });
  });
});

describe("mensagem para o WhatsApp", () => {
  const base = { clientName: "  Ana Maria Ferreira ", description: "Sessão no estúdio", amount: "Kz 6.500" };
  const reference = { entity: "11223", reference: "123456789", validUntil: "06/12/26 15:30" };

  it("com o link e a referência: primeiro nome, descrição, montante, quem recebe, link e dados para pagar", () => {
    const text = paymentMessage({ ...base, link: "https://versaodigitallda.com/pagar/PayCode_00000000000001", reference });
    expect(text).toBe([
      "Olá Ana, segue o pagamento de «Sessão no estúdio», no valor de Kz 6.500, à Versão Digital, uma marca da Versão de Negócios (NIF 5002174308).",
      "Veja os dados e pague aqui: https://versaodigitallda.com/pagar/PayCode_00000000000001",
      "Pode pagar no Multicaixa Express, num ATM ou no banco: Pagamentos por referência, entidade 11223, referência 123456789, válida até 06/12/26 15:30.",
      "Obrigado.",
    ].join("\n"));
    expect(text).not.toContain("Ferreira");
  });

  it("só com a referência (outra referência no mesmo pedido) ou só com o link", () => {
    const onlyReference = paymentMessage({ ...base, link: null, reference });
    expect(onlyReference).toContain("entidade 11223");
    expect(onlyReference).not.toContain("/pagar/");
    const onlyLink = paymentMessage({ ...base, link: "https://versaodigitallda.com/pagar/PayCode_00000000000001", reference: null });
    expect(onlyLink).toContain("/pagar/PayCode_00000000000001");
    expect(onlyLink).not.toContain("entidade");
  });

  it("sem link nem referência não há mensagem; sem nome, só «Olá»", () => {
    expect(paymentMessage({ ...base, link: null, reference: null })).toBeNull();
    expect(paymentMessage({ ...base, clientName: " ", link: null, reference })?.startsWith("Olá, segue")).toBe(true);
  });
});

describe("referência e montante", () => {
  it("agrupa a referência de 3 em 3 algarismos; outra forma fica igual", () => {
    expect(groupReference("123456789")).toBe("123 456 789");
    expect(groupReference("1234567")).toBe("1 234 567");
    expect(groupReference("12-34")).toBe("12-34");
  });

  it("montante em kwanzas, com cêntimos só quando há, e outra moeda com o código", () => {
    expect(formatRequestAmount(650_000n, "AOA")).toBe("Kz 6.500");
    expect(formatRequestAmount(650_050n, "AOA")).toBe("Kz 6.500,50");
    expect(formatRequestAmount(123_456_789_05n, "AOA")).toBe("Kz 123.456.789,05");
    expect(formatRequestAmount(5n, "AOA")).toBe("Kz 0,05");
    expect(formatRequestAmount(-1_000n, "AOA")).toBe("Kz −10");
    expect(formatRequestAmount(1_999n, "USD")).toBe("19,99 USD");
  });
});
