// Página /pagar/<código> e rota do estado (ADR-046 §3): o que a página mostra em cada estado (só o primeiro nome,
// quem recebe com o NIF, os dados para pagar só com a referência válida), quando volta a perguntar o estado, e a
// rota: 404 igual para código desconhecido e pagamentos desligados, 429 com Retry-After, resposta mínima.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPaymentRequest, type PublicRequestView } from "@/application/billing/payment-requests";
import type { PaymentsDeps } from "@/application/billing/ports";
import type { Actor } from "@/domain/identity/authorization";
import { FakePaymentGateway } from "@/infra/payments/fake-gateway";
import { PayView } from "@/app/pagar/[codigo]/pay-view";
import { NETWORK_ERROR_MS, nextStep, parseStatus, retryAfterMs } from "@/app/pagar/[codigo]/poll";
import { MemoryPaymentsStore } from "../support/payments-memory";

const container = vi.hoisted(() => ({ deps: null as PaymentsDeps | null }));
vi.mock("@/infra/payments/container", () => ({ paymentsDeps: () => container.deps }));
const { GET } = await import("@/app/api/pagar/[codigo]/estado/route");

const EXPIRES = new Date("2026-12-06T14:30:00Z");
const view = (o: Partial<PublicRequestView> = {}): PublicRequestView => ({
  firstName: "Ana", description: "Sessão de fotografia <estúdio>", amountMinor: 650_000n, currency: "AOA", state: "open", referenceState: "active",
  reference: { entity: "11223", reference: "123456789", expiresAt: EXPIRES }, ...o,
});
const html = (v: PublicRequestView) => renderToStaticMarkup(createElement(PayView, { view: v }));

describe("o que a página mostra", () => {
  it("por pagar com referência válida: quem recebe com o NIF, o montante, a entidade, a referência e a validade", () => {
    const page = html(view());
    expect(page).toContain("Olá, Ana");
    expect(page).toContain("Versão Digital, uma marca da Versão de Negócios");
    expect(page).toContain("NIF 5002174308");
    expect(page).toContain("Sessão de fotografia &lt;estúdio&gt;");
    expect(page).toContain("Kz 6.500");
    expect(page).toContain("Por pagar");
    expect(page).toContain(">11223<");
    expect(page).toContain(">123 456 789<");
    expect(page).toContain("06/12/26 15:30 (hora de Luanda)");
    expect(page).toContain('role="status"');
  });

  it("referência expirada ou ainda sem referência: diz o que fazer e não mostra dados para pagar", () => {
    const expired = html(view({ referenceState: "expired", reference: null }));
    expect(expired).toContain("Referência expirada");
    expect(expired).not.toContain("Dados para pagar");
    const none = html(view({ referenceState: "none", reference: null }));
    expect(none).toContain("A preparar a referência");
    expect(none).not.toContain("Dados para pagar");
  });

  it("pago e cancelado: o estado em texto e nenhum dado para pagar, mesmo que venha uma referência", () => {
    const paid = html(view({ state: "paid", referenceState: "none" }));
    expect(paid).toContain(">Pago<");
    expect(paid).toContain("Recebemos o seu pagamento");
    expect(paid).not.toContain("123 456 789");
    const cancelled = html(view({ state: "cancelled", referenceState: "none" }));
    expect(cancelled).toContain(">Cancelado<");
    expect(cancelled).not.toContain("123 456 789");
  });

  it("sem primeiro nome, o título é só «Pagamento»", () => {
    expect(html(view({ firstName: "" }))).toContain(">Pagamento</h1>");
  });
});

describe("quando voltar a perguntar o estado", () => {
  const shown = { state: "open", referenceState: "active" } as const;
  const ok = (body: unknown) => ({ status: 200, retryAfter: null, body });

  it("igual e por pagar: espera 5 s; mudou: recarrega", () => {
    expect(nextStep(shown, ok({ state: "open", referenceState: "active" }))).toEqual({ kind: "wait", ms: 5000 });
    expect(nextStep(shown, ok({ state: "paid", referenceState: "none" }))).toEqual({ kind: "refresh" });
    expect(nextStep(shown, ok({ state: "open", referenceState: "expired" }))).toEqual({ kind: "refresh" });
  });

  it("pago ou cancelado e igual ao mostrado: pára; 404: pára", () => {
    expect(nextStep({ state: "paid", referenceState: "none" }, ok({ state: "paid", referenceState: "none" }))).toEqual({ kind: "stop" });
    expect(nextStep(shown, { status: 404, retryAfter: null, body: null })).toEqual({ kind: "stop" });
  });

  it("429 e 503 respeitam o Retry-After, entre 5 s e 5 min; outro erro ou corpo estranho espera 15 s", () => {
    expect(nextStep(shown, { status: 429, retryAfter: "42", body: null })).toEqual({ kind: "wait", ms: 42_000 });
    expect(nextStep(shown, { status: 503, retryAfter: "10", body: null })).toEqual({ kind: "wait", ms: 10_000 });
    expect(retryAfterMs("1")).toBe(5000);
    expect(retryAfterMs("99999")).toBe(300_000);
    expect(retryAfterMs(null)).toBe(60_000);
    expect(retryAfterMs("abc")).toBe(60_000);
    expect(nextStep(shown, { status: 500, retryAfter: null, body: null })).toEqual({ kind: "wait", ms: NETWORK_ERROR_MS });
    expect(nextStep(shown, ok({ state: "pago", referenceState: "active" }))).toEqual({ kind: "wait", ms: NETWORK_ERROR_MS });
  });

  it("só aceita os estados conhecidos", () => {
    expect(parseStatus({ state: "open", referenceState: "none", extra: 1 })).toEqual({ state: "open", referenceState: "none" });
    expect(parseStatus(null)).toBeNull();
    expect(parseStatus({ state: "open" })).toBeNull();
    expect(parseStatus("open")).toBeNull();
  });
});

describe("GET /api/pagar/<código>/estado", () => {
  const now = new Date("2026-12-04T10:00:00Z");
  const finance: Actor = { userId: "user-finance", organizationId: "org-1", role: "FINANCE_MANAGER", grants: [] };
  let limited = false;
  const call = (code: string, ip = "10.0.0.9") =>
    GET(new Request(`https://versaodigitallda.com/api/pagar/${code}/estado`, { headers: { "x-real-ip": ip } }), { params: Promise.resolve({ codigo: code }) });

  beforeEach(() => {
    limited = false;
    const clock = () => now;
    const store = new MemoryPaymentsStore(clock, [{ id: "client-ana-0001", organizationId: "org-1", name: "Ana Maria Ferreira" }], []);
    container.deps = {
      store,
      gateway: new FakePaymentGateway({ environment: "test", now: clock }),
      limiter: { hit: async () => (limited ? { allowed: false, retryAfterSeconds: 37 } : { allowed: true, retryAfterSeconds: 0 }) },
      clock: { now: clock },
      codes: {
        create: () => ({ code: "PayCode_00000000000001", hash: createHash("sha256").update("PayCode_00000000000001").digest("hex") }),
        hash: (code) => createHash("sha256").update(code).digest("hex"),
      },
      entropy: { bytes: (length) => Uint8Array.from({ length }, (_, i) => (i * 13 + 7) % 256) },
      alerts: { raise: async () => undefined },
      siteUrl: "https://versaodigitallda.com",
    };
  });

  it("um pedido conhecido: 200 só com o estado do pedido e o da referência, sem cache e sem indexação", async () => {
    const created = await createPaymentRequest(container.deps!, finance, {
      clientId: "client-ana-0001", projectId: "", description: "Sessão no estúdio", amount: "6 500", idempotencyKey: "idem-key-estado-0001",
    }, { ip: "10.0.0.1", userAgent: "vitest" });
    expect(created.ok).toBe(true);
    const response = await call("PayCode_00000000000001");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: "open", referenceState: "active" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("código desconhecido, mal formado ou pagamentos desligados: o mesmo 404", async () => {
    const unknown = await call("PayCode_99999999999999");
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "not_found" });
    expect((await call("curto")).status).toBe(404);
    container.deps = null;
    const off = await call("PayCode_00000000000001");
    expect(off.status).toBe(404);
    expect(await off.json()).toEqual({ error: "not_found" });
  });

  it("acima do limite: 429 com Retry-After", async () => {
    limited = true;
    const response = await call("PayCode_00000000000001");
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("37");
  });

  it("erro inesperado: 503, e o registo não leva o código do link", async () => {
    container.deps = { ...container.deps!, limiter: { hit: async () => { throw new Error("redis em baixo PayCode_00000000000001"); } } };
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await call("PayCode_00000000000001");
    expect(response.status).toBe(503);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]?.[0])).not.toContain("PayCode_");
    errors.mockRestore();
  });
});

describe("o código do link fora dos registos e do robots", () => {
  const template = readFileSync(new URL("../../deploy/nginx/templates/default.conf.template", import.meta.url), "utf8");

  it("o Nginx regista /pagar/- e /api/pagar/-/estado em vez do código", () => {
    expect(template).toContain("~^/pagar/ /pagar/-;");
    expect(template).toContain("~^/api/pagar/ /api/pagar/-/estado;");
    expect(template).toMatch(/log_format noquery '\$remote_addr - \[\$time_local\] "\$request_method \$log_uri \$server_protocol" '/);
    expect(template).not.toMatch(/log_format noquery[^;]*\$uri /);
  });
});
