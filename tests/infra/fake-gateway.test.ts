// O gateway falso (ADR-046 §3): serve o desenvolvimento e os testes, e é recusado em produção.
import { describe, expect, it } from "vitest";
import { FAKE_ENTITY, FAKE_VALIDITY_HOURS, FakeGatewayInProductionError, FakePaymentGateway, fakeReferenceFor } from "@/infra/payments/fake-gateway";

const NOW = new Date("2026-12-03T10:00:00Z");
const charge = { merchantRef: "VD0123456789ABC", amountMinor: 650_000n, currency: "AOA", description: "Sessao de fotos", validityHours: 72 };
const gateway = () => new FakePaymentGateway({ environment: "test", now: () => NOW });

describe("gateway falso", () => {
  it("não se constrói em produção", () => {
    expect(() => new FakePaymentGateway({ environment: "production" })).toThrow(FakeGatewayInProductionError);
    expect(() => new FakePaymentGateway({ environment: "development" })).not.toThrow();
  });

  it("cria a cobrança com uma entidade que não existe e a validade do banco (24 h, mesmo pedindo 72)", async () => {
    const g = gateway();
    const created = await g.createCharge(charge);
    const reference = fakeReferenceFor(charge.merchantRef);
    expect(reference).toMatch(/^9\d{8}$/);
    expect(reference).not.toBe(fakeReferenceFor("VD0123456789ABD"));
    expect(FAKE_VALIDITY_HOURS).toBe(24);
    expect(created).toEqual({
      outcome: "created",
      charge: {
        merchantRef: charge.merchantRef, status: "PENDING", amountMinor: 650_000n, currency: "AOA", feeMinor: null, providerRef: `fake-${reference}`, rawStatus: "Pending",
        reference: { entity: FAKE_ENTITY, reference, expiresAt: new Date(NOW.getTime() + 24 * 3_600_000) },
      },
    });
    expect(await g.getCharge(charge.merchantRef)).toEqual({ outcome: "found", charge: created.outcome === "created" ? created.charge : null });
    expect(await g.getCharge("VD000000000000Z")).toEqual({ outcome: "not_found" });
    expect(g.sent(charge.merchantRef)).toEqual({ amountMinor: 650_000n, currency: "AOA", description: "Sessao de fotos" });
  });

  it("recusa um identificador repetido: nunca há duas cobranças do mesmo pagamento", async () => {
    const g = gateway();
    await g.createCharge(charge);
    expect(await g.createCharge(charge)).toEqual({ outcome: "rejected", code: "duplicate_merchant_ref" });
    expect(g.size).toBe(1);
  });

  it("o teste decide o que o banco faz: pagar, pagar outro montante, falhar, estado desconhecido, desaparecer", async () => {
    const g = gateway();
    await g.createCharge(charge);
    g.pay(charge.merchantRef);
    expect(await g.getCharge(charge.merchantRef)).toMatchObject({ charge: { status: "CAPTURED", rawStatus: "Success", amountMinor: 650_000n } });
    g.pay(charge.merchantRef, 1n);
    expect(await g.getCharge(charge.merchantRef)).toMatchObject({ charge: { status: "CAPTURED", amountMinor: 1n } });
    g.fail(charge.merchantRef);
    expect(await g.getCharge(charge.merchantRef)).toMatchObject({ charge: { status: "FAILED", rawStatus: "Failed" } });
    g.setUnknownStatus(charge.merchantRef, "Reversed");
    expect(await g.getCharge(charge.merchantRef)).toMatchObject({ charge: { status: "UNKNOWN", rawStatus: "Reversed" } });
    g.forget(charge.merchantRef);
    expect(await g.getCharge(charge.merchantRef)).toEqual({ outcome: "not_found" });
    expect(() => g.pay(charge.merchantRef)).toThrow();
  });

  it("em baixo, criar fica por confirmar e consultar fica indisponível; nenhum método lança", async () => {
    const g = gateway();
    g.setDown(true);
    expect(await g.createCharge(charge)).toEqual({ outcome: "unconfirmed" });
    expect(await g.getCharge(charge.merchantRef)).toEqual({ outcome: "unavailable" });
    expect(g.size).toBe(0);
    g.setDown(false);
    g.rejectNextCharge("limit_exceeded");
    expect(await g.createCharge(charge)).toEqual({ outcome: "rejected", code: "limit_exceeded" });
    g.loseNextCreateAnswer();
    expect(await g.createCharge(charge)).toEqual({ outcome: "unconfirmed" });
    expect(await g.getCharge(charge.merchantRef)).toMatchObject({ outcome: "found", charge: { status: "PENDING" } });
    expect(g.calls).toEqual({ createCharge: 3, getCharge: 2 });
  });
});
