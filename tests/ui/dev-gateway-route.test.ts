// Controlo do gateway falso (/api/dev/gateway-falso/pagar), usado pelo e2e de «Pago» (ADR-046, etapa 9): em
// produção responde 404 antes de ler o pedido; sem o gateway falso também 404; com o falso marca a referência como
// paga, com a comissão pedida.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PaymentsDeps } from "@/application/billing/ports";
import { FakePaymentGateway } from "@/infra/payments/fake-gateway";

const container = vi.hoisted(() => ({ deps: null as PaymentsDeps | null }));
vi.mock("@/infra/payments/container", () => ({ paymentsDeps: () => container.deps }));
const { POST } = await import("@/app/api/dev/gateway-falso/pagar/route");

const post = (body: unknown) => POST(new Request("http://localhost/api/dev/gateway-falso/pagar", { method: "POST", body: JSON.stringify(body) }));

async function gatewayWithCharge() {
  const gateway = new FakePaymentGateway({ environment: "test" });
  const created = await gateway.createCharge({ merchantRef: "VD1TESTE", amountMinor: 650_000n, currency: "AOA", description: "Sessão", validityHours: 48 });
  if (created.outcome !== "created") throw new Error("cobrança não criada");
  container.deps = { gateway } as unknown as PaymentsDeps;
  return { gateway, reference: created.charge.reference?.reference ?? "" };
}

afterEach(() => {
  vi.unstubAllEnvs();
  container.deps = null;
});

describe("controlo do gateway falso", () => {
  it("em produção responde 404 e não paga nada, mesmo com o gateway falso", async () => {
    const { gateway, reference } = await gatewayWithCharge();
    vi.stubEnv("NODE_ENV", "production");
    const res = await post({ reference, feeMinor: "2500" });
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const charge = await gateway.getCharge("VD1TESTE");
    expect(charge.outcome === "found" && charge.charge.status).toBe("PENDING");
  });

  it("sem o gateway falso responde 404", async () => {
    container.deps = { gateway: { createCharge: vi.fn(), getCharge: vi.fn() } } as unknown as PaymentsDeps;
    expect((await post({ reference: "912345678" })).status).toBe(404);
    container.deps = null;
    expect((await post({ reference: "912345678" })).status).toBe(404);
  });

  it("um pedido mal formado dá 400 e uma referência desconhecida dá 404", async () => {
    await gatewayWithCharge();
    expect((await post({ reference: "12345" })).status).toBe(400);
    expect((await post({ reference: "912345678", feeMinor: "-1" })).status).toBe(400);
    expect((await post({ reference: "999999999" })).status).toBe(404);
  });

  it("com o gateway falso marca a referência como paga, com a comissão", async () => {
    const { gateway, reference } = await gatewayWithCharge();
    const res = await post({ reference, feeMinor: "2500" });
    expect(res.status).toBe(204);
    const charge = await gateway.getCharge("VD1TESTE");
    expect(charge.outcome === "found" && { status: charge.charge.status, feeMinor: charge.charge.feeMinor }).toEqual({ status: "CAPTURED", feeMinor: 2_500n });
  });
});
