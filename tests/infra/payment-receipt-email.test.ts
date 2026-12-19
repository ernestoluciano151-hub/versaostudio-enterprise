// O e-mail do comprovativo (src/infra/payments/receipts.ts): o texto e o HTML levam os mesmos dados e o HTML escapa
// tudo o que vem da base (o nome e a descrição foram escritos por pessoas).
import { describe, expect, it, vi } from "vitest";
import { ResendReceiptMailer, disabledReceiptMailer, paymentReceiptMessage } from "@/infra/payments/receipts";

vi.mock("server-only", () => ({}));

const facts = {
  clientName: "<script>alert(1)</script> Ana", description: "Sessão & «fotos» \"especiais\"", amountMinor: 650_000n, currency: "AOA",
  capturedAt: new Date("2026-12-04T14:20:00Z"), receiptNumber: "VD0123456789ABC", entity: "11620", reference: "123456789", method: "REFERENCE" as const, slip: null,
};

describe("e-mail do comprovativo", () => {
  it("o texto tem os dados por linhas; o HTML escapa o que vem da base", () => {
    const m = paymentReceiptMessage(facts);
    expect(m.subject).toBe("Comprovativo de pagamento · Kz 6.500 · Versão Digital");
    expect(m.text).toContain("Montante: Kz 6.500");
    expect(m.text).toContain("Comprovativo n.º: VD0123456789ABC");
    expect(m.text).toContain("Não é uma factura");
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("Olá &lt;script&gt;alert(1)&lt;/script&gt;,");
    expect(m.html).toContain("Sessão &amp; «fotos» &quot;especiais&quot;");
  });

  it("envia pelo Resend para o endereço do cliente; sem configuração não envia", async () => {
    const send = vi.fn(async () => {});
    await new ResendReceiptMailer({ send }).sendReceipt("ana@empresa.co.ao", facts);
    expect(send).toHaveBeenCalledWith("ana@empresa.co.ao", paymentReceiptMessage(facts));
    expect(disabledReceiptMailer.configured).toBe(false);
    await expect(disabledReceiptMailer.sendReceipt("ana@empresa.co.ao", facts)).rejects.toThrow();
  });
});
