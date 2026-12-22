// O adaptador da AppyPay (src/infra/payments/appypay.ts, ADR-046 §3) contra um servidor HTTP falso em
// 127.0.0.1: token em cache e renovado, tempos limite, erros do gateway, a consulta pelo identificador nosso e
// os segredos fora dos registos. Nenhum pedido sai da máquina e nenhum valor é uma credencial verdadeira.
import { createHash } from "node:crypto";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelPaymentRequest, createPaymentRequest, issueNewReference } from "@/application/billing/payment-requests";
import type { PaymentsDeps } from "@/application/billing/ports";
import { verifyByMerchantRef } from "@/application/billing/verify-payment";
import { INITIATED_GRACE_MS } from "@/domain/billing/payment-verification";
import type { Actor } from "@/domain/identity/authorization";
import {
  APPYPAY_ENVIRONMENTS, APPYPAY_TIMEOUTS, AppyPayConfigError, AppyPayGateway, TOKEN_AHEAD_MS, TOKEN_WARM_RETRY_MS, type AppyPayConfig, type AppyPayLogEntry,
  type AppyPayTimingEntry,
} from "@/infra/payments/appypay";
import { FAKE_DUPLICATE_CODE, FAKE_ENTITY, FakeAppyPayServer } from "../support/appypay-server";
import { MemoryPaymentsStore } from "../support/payments-memory";

const CREDENTIALS = { clientId: "client-id-de-teste", clientSecret: "segredo-de-teste-nao-e-verdadeiro", resource: "resource-de-teste" };
const REFERENCE_KEY = "CHAVE-REF-DE-TESTE";
const START = new Date("2026-12-04T10:00:00Z").getTime();
const HOUR = 3_600_000;
const REF = "VD0123456789ABC";
const input = { merchantRef: REF, amountMinor: 650_000n, currency: "AOA", description: "Sessao de fotos", validityHours: 72 };

let server: FakeAppyPayServer;
let now: number;
let logs: AppyPayLogEntry[];
let timings: AppyPayTimingEntry[];

const gateway = (extra: Partial<AppyPayConfig> = {}): AppyPayGateway =>
  new AppyPayGateway({
    apiBaseUrl: server.apiBaseUrl, tokenUrl: server.tokenUrl, ...CREDENTIALS, referenceKey: REFERENCE_KEY,
    now: () => new Date(now), timeouts: { tokenMs: 400, createMs: 400, readMs: 400 }, retryDelayMs: 1, log: (entry) => void logs.push(entry),
    timing: (entry) => void timings.push(entry), ...extra,
  });

beforeEach(async () => {
  now = START;
  logs = [];
  timings = [];
  server = new FakeAppyPayServer(CREDENTIALS);
  await server.start();
});

afterEach(async () => {
  await server.stop();
});

describe("configuração", () => {
  it("os dois ambientes têm endereço de API, endereço de token e resource próprios, todos em HTTPS", () => {
    const { test, production } = APPYPAY_ENVIRONMENTS;
    for (const env of [test, production]) {
      expect(env.apiBaseUrl).toMatch(/^https:\/\/gwy-api[a-z-]*\.appypay\.co\.ao\/v2\.0$/);
      expect(env.tokenUrl).toMatch(/^https:\/\/login\.microsoftonline\.com\/[a-z.]+\/oauth2\/token$/);
    }
    expect(test.apiBaseUrl).not.toBe(production.apiBaseUrl);
    expect(test.tokenUrl).not.toBe(production.tokenUrl);
    expect(test.resource).not.toBe(production.resource);
    expect(() => new AppyPayGateway({ ...production, clientId: "x", clientSecret: "y", referenceKey: "z" })).not.toThrow();
  });

  it("recusa endereços sem HTTPS fora da máquina local, endereços com dados e valores em falta, sem mostrar o valor", () => {
    const base = { apiBaseUrl: server.apiBaseUrl, tokenUrl: server.tokenUrl, ...CREDENTIALS, referenceKey: REFERENCE_KEY };
    const bad: [Partial<AppyPayConfig>, string][] = [
      [{ apiBaseUrl: "http://gwy-api.appypay.co.ao/v2.0" }, "apiBaseUrl"],
      [{ apiBaseUrl: "nada" }, "apiBaseUrl"],
      [{ tokenUrl: "http://login.microsoftonline.com/x/oauth2/token" }, "tokenUrl"],
      [{ tokenUrl: "https://utilizador:palavra@login.microsoftonline.com/x/oauth2/token" }, "tokenUrl"],
      [{ apiBaseUrl: "https://gwy-api.appypay.co.ao/v2.0?chave=1" }, "apiBaseUrl"],
      [{ resource: " " }, "resource"],
      [{ clientId: "" }, "clientId"],
      [{ clientSecret: "" }, "clientSecret"],
      [{ referenceKey: "" }, "referenceKey"],
      [{ referenceKey: "chave com espaços" }, "referenceKey"],
    ];
    for (const [change, field] of bad) {
      let caught: unknown = null;
      try {
        new AppyPayGateway({ ...base, ...change });
      } catch (error) {
        caught = error;
      }
      expect(caught, field).toBeInstanceOf(AppyPayConfigError);
      const message = (caught as Error).message;
      expect(message).toContain(field);
      for (const value of Object.values(change)) if (typeof value === "string" && value.trim() !== "") expect(message).not.toContain(value);
    }
  });

  it("os tempos limite por omissão: criar espera mais do que ler", () => {
    expect(APPYPAY_TIMEOUTS).toEqual({ tokenMs: 10_000, createMs: 30_000, readMs: 15_000 });
  });
});

describe("token", () => {
  it("pede o token com as credenciais em formulário e usa-o como Bearer", async () => {
    const g = gateway();
    await g.getCharge(REF);
    const token = server.last("token");
    expect(token.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(token.body))).toEqual({ grant_type: "client_credentials", client_id: CREDENTIALS.clientId, client_secret: CREDENTIALS.clientSecret, resource: CREDENTIALS.resource });
    expect(token.query.toString()).toBe("");
    expect(server.validTokens.has(server.last("list").headers.authorization!.slice("Bearer ".length))).toBe(true);
  });

  it("guarda o token: várias chamadas, um só pedido de token", async () => {
    const g = gateway();
    await g.createCharge(input);
    await g.getCharge(REF);
    await g.getCharge(REF);
    expect(server.count("token")).toBe(1);
    expect(server.count("list")).toBe(2);
  });

  it("chamadas ao mesmo tempo esperam pelo mesmo pedido de token", async () => {
    const g = gateway();
    server.delay("token", 80);
    const results = await Promise.all([g.getCharge(REF), g.getCharge("VD000000000000A"), g.getCharge("VD000000000000B")]);
    expect(results).toEqual([{ outcome: "not_found" }, { outcome: "not_found" }, { outcome: "not_found" }]);
    expect(server.count("token")).toBe(1);
    expect(server.count("list")).toBe(3);
    expect(new Set(server.requests.filter((r) => r.route === "list").map((r) => r.headers.authorization)).size).toBe(1);
  });

  it("renova o token um minuto antes de acabar a hora", async () => {
    const g = gateway();
    await g.getCharge(REF);
    now = START + 3_599_000 - 60_000 - 1;
    await g.getCharge(REF);
    expect(server.count("token")).toBe(1);
    now = START + 3_599_000 - 60_000;
    await g.getCharge(REF);
    expect(server.count("token")).toBe(2);
    expect(server.last("list").headers.authorization).not.toBe(server.requests.filter((r) => r.route === "list")[0]!.headers.authorization);
  });

  it("sem expires_in legível, o token vale poucos minutos, e não para sempre", async () => {
    for (const value of [null, "abc", 0, -5]) {
      server.expiresIn = value;
      const before = server.count("token");
      const g = gateway();
      now = START;
      await g.getCharge(REF);
      now = START + 4 * 60_000 - 1;
      await g.getCharge(REF);
      expect(server.count("token") - before, String(value)).toBe(1);
      now = START + 4 * 60_000;
      await g.getCharge(REF);
      expect(server.count("token") - before, String(value)).toBe(2);
    }
  });

  it("um expires_in exagerado não passa de uma hora", async () => {
    server.expiresIn = 86_400;
    const g = gateway();
    await g.getCharge(REF);
    now = START + HOUR - 60_000;
    await g.getCharge(REF);
    expect(server.count("token")).toBe(2);
  });

  it("token recusado pela API (401): deita-o fora, pede outro e repete uma vez", async () => {
    const g = gateway();
    await g.getCharge(REF);
    server.revokeTokens();
    expect(await g.createCharge(input)).toMatchObject({ outcome: "created" });
    expect(server.count("token")).toBe(2);
    expect(server.count("create")).toBe(2);
    expect(server.charges.size).toBe(1);
    expect(logs).toContainEqual({ op: "create", outcome: "token_refused", httpStatus: 401 });
  });

  it("401 duas vezes: não insiste; criar é recusado e consultar fica indisponível, sem fechar nada", async () => {
    const g = gateway();
    server.next("create", { status: 401, text: "" });
    server.next("create", { status: 401, text: "" });
    expect(await g.createCharge(input)).toEqual({ outcome: "rejected", code: "http_401" });
    expect(server.count("create")).toBe(2);
    server.next("list", { status: 401, text: "" });
    server.next("list", { status: 401, text: "" });
    expect(await g.getCharge(REF)).toEqual({ outcome: "unavailable" });
    expect(server.count("list")).toBe(2);
  });

  it("credenciais erradas: sem token não há pedido à API; criar fica por confirmar e consultar indisponível", async () => {
    const g = gateway({ clientSecret: "outro-segredo-de-teste" });
    expect(await g.createCharge(input)).toEqual({ outcome: "unconfirmed" });
    expect(await g.getCharge(REF)).toEqual({ outcome: "unavailable" });
    expect(server.count("create") + server.count("list")).toBe(0);
    expect(logs).toContainEqual({ op: "token", outcome: "failed", httpStatus: 401 });
  });

  it("resposta de token sem access_token, ou que demora de mais, não dá token", async () => {
    const g = gateway();
    server.next("token", { status: 200, json: { token_type: "Bearer", expires_in: "3599" } });
    expect(await g.createCharge(input)).toEqual({ outcome: "unconfirmed" });
    server.next("token", { status: 200, delayMs: 800, json: { access_token: "tarde-de-mais" } });
    expect(await g.createCharge(input)).toEqual({ outcome: "unconfirmed" });
    expect(server.count("create")).toBe(0);
    expect(logs).toContainEqual({ op: "token", outcome: "failed", code: "timeout" });
    // Depois de falhar, a chamada seguinte volta a pedir: uma falha não fica em cache.
    expect(await g.createCharge(input)).toMatchObject({ outcome: "created" });
  });
});

describe("criar a cobrança", () => {
  it("envia o montante como número escrito do texto, o identificador nosso e o método REF_<chave>, sem pedir validade", async () => {
    const g = gateway();
    await g.createCharge(input);
    const sent = server.last("create");
    expect(sent.headers["content-type"]).toBe("application/json");
    expect(sent.headers.accept).toBe("application/json");
    expect(sent.headers["accept-language"]).toBe("pt-BR");
    expect(sent.body.startsWith('{"amount":6500.00,')).toBe(true);
    expect(JSON.parse(sent.body)).toEqual({
      amount: 6500, currency: "AOA", description: "Sessao de fotos", merchantTransactionId: REF, paymentMethod: `REF_${REFERENCE_KEY}`,
    });
  });

  it("nenhuma conta em vírgula flutuante: os cêntimos e os montantes grandes chegam certos", async () => {
    const g = gateway();
    const cases: [string, bigint, string][] = [["VD000000000000A", 650_050n, "6500.50"], ["VD000000000000B", 1n, "0.01"], ["VD000000000000C", 123_456_789_012_345_678n, "1234567890123456.78"], ["VD000000000000D", 10n, "0.10"]];
    for (const [merchantRef, amountMinor, text] of cases) {
      await g.createCharge({ ...input, merchantRef, amountMinor });
      expect(server.charge(merchantRef).amountText).toBe(text);
    }
  });

  it("por omissão a validade é a do portal: guarda a data que o gateway devolve", async () => {
    const g = gateway();
    const created = await g.createCharge(input);
    expect(JSON.parse(server.last("create").body)).not.toHaveProperty("paymentInfo");
    expect(created).toMatchObject({ outcome: "created", charge: { reference: { expiresAt: new Date("2026-12-05T10:00:00Z") } } });
  });

  it("com requestDueDate ligado, pede a validade em paymentInfo.dueDate", async () => {
    const g = gateway({ requestDueDate: true });
    const created = await g.createCharge(input);
    expect(JSON.parse(server.last("create").body)).toMatchObject({ paymentInfo: { dueDate: "2026-12-07T10:00:00" } });
    expect(created).toMatchObject({ outcome: "created", charge: { reference: { expiresAt: new Date("2026-12-07T10:00:00Z") } } });
  });

  it("referência criada: fica por confirmar e sem montante, mesmo com «Success» na resposta", async () => {
    const g = gateway();
    const created = await g.createCharge(input);
    const charge = server.charge(REF);
    expect(created).toEqual({
      outcome: "created",
      charge: {
        merchantRef: REF, status: "PENDING", amountMinor: null, currency: null, providerRef: charge.id, rawStatus: "Success",
        reference: { entity: FAKE_ENTITY, reference: charge.reference!.referenceNumber, expiresAt: new Date("2026-12-05T10:00:00Z") },
      },
    });
    expect(FAKE_ENTITY).toBe("00123");
  });

  it("nenhuma resposta de criação dá um pagamento por pago, diga o que disser", async () => {
    const g = gateway();
    const reference = { referenceNumber: "123456789", dueDate: "2026-12-05T10:00:00", entity: "11620" };
    for (const [status, code] of [["Success", 100], ["SUCCESS", 100], ["Paid", 100], ["Success", 101]] as const) {
      server.next("create", { status: 200, json: { id: "id-1", amount: 6500, status, responseStatus: { successful: true, status, code, reference } } });
      const created = await g.createCharge(input);
      expect(created).toMatchObject({ outcome: "created", charge: { status: "PENDING", amountMinor: null, currency: null } });
    }
  });

  it("aceita a referência dentro de responseStatus ou na raiz, e a entidade em número", async () => {
    const g = gateway();
    const expected = { entity: "11620", reference: "987654321", expiresAt: new Date("2026-12-05T09:30:00Z") };
    server.next("create", { status: 200, json: { id: "id-raiz", responseStatus: { successful: true, status: "Success", code: 101 }, reference: { referenceNumber: "987654321", dueDate: "2026-12-05T09:30:00", entity: 11620 } } });
    expect(await g.createCharge(input)).toMatchObject({ outcome: "created", charge: { providerRef: "id-raiz", reference: expected } });
    server.next("create", { status: 201, json: { responseStatus: { successful: true, status: "Success", reference: { referenceNumber: 987654321, dueDate: "2026-12-05T09:30:00.0000000", entity: "11620" } } } });
    expect(await g.createCharge(input)).toMatchObject({ outcome: "created", charge: { providerRef: null, reference: expected } });
  });

  it("aceite mas sem referência que se leia: por confirmar, a consulta dirá", async () => {
    const g = gateway();
    const ok = { successful: true, status: "Success", code: 101 };
    const unreadable = [
      { id: "x", responseStatus: ok },
      { id: "x", responseStatus: { ...ok, reference: { referenceNumber: "123456789", entity: "11620" } } },
      { id: "x", responseStatus: { ...ok, reference: { referenceNumber: "123456789", entity: "11620", dueDate: "amanhã" } } },
      { id: "x", responseStatus: { ...ok, reference: { referenceNumber: "12345", entity: "11620", dueDate: "2026-12-05T10:00:00" } } },
      { id: "x", responseStatus: { ...ok, reference: { referenceNumber: "123456789", entity: "", dueDate: "2026-12-05T10:00:00" } } },
      { id: "x", responseStatus: { ...ok, reference: { referenceNumber: "12345678A", entity: "11620", dueDate: "2026-12-05T10:00:00" } } },
    ];
    for (const json of unreadable) {
      server.next("create", { status: 200, json });
      expect(await g.createCharge(input), JSON.stringify(json)).toEqual({ outcome: "unconfirmed" });
    }
    expect(logs.filter((l) => l.code === "no_reference")).toHaveLength(unreadable.length);
  });

  it("o gateway diz que não: recusada, com o código dele e sem texto livre", async () => {
    const g = gateway();
    server.next("create", { status: 200, json: { id: "x", responseStatus: { successful: false, status: "Failed", code: 215, message: "Mensagem com o nome do cliente" } } });
    expect(await g.createCharge(input)).toEqual({ outcome: "rejected", code: "appypay_215" });
    server.next("create", { status: 200, json: { id: "x", responseStatus: { successful: false, status: "Failed" } } });
    expect(await g.createCharge(input)).toEqual({ outcome: "rejected", code: "appypay_Failed" });
    server.next("create", { status: 400, json: { responseStatus: { successful: false, status: "Failed", code: "ERR 9/<script>", message: "x" } } });
    expect(await g.createCharge(input)).toEqual({ outcome: "rejected", code: "appypay_ERR9script" });
    for (const status of [400, 403, 404, 405, 409, 415, 422]) {
      server.next("create", { status, text: "<html>erro</html>" });
      expect(await g.createCharge(input)).toEqual({ outcome: "rejected", code: `http_${status}` });
    }
  });

  it("identificador repetido: o gateway recusa e a cobrança que existe fica como estava", async () => {
    const g = gateway();
    await g.createCharge(input);
    expect(await g.createCharge(input)).toEqual({ outcome: "rejected", code: `appypay_${FAKE_DUPLICATE_CODE}` });
    expect(server.charges.size).toBe(1);
  });

  it("202, 408, 429, 5xx e corpo que não se lê: por confirmar, e a criação não se repete", async () => {
    const g = gateway();
    await g.getCharge(REF);
    const doubtful = [
      { status: 202, json: { id: "x", responseStatus: { successful: true, status: "Pending", code: 101 } } },
      { status: 408, text: "" }, { status: 429, text: "" }, { status: 500, text: "erro" }, { status: 502, text: "<html>Bad Gateway</html>" }, { status: 503, text: "" },
      { status: 200, text: "<html>página de manutenção</html>" }, { status: 200, json: ["lista"] }, { status: 200, json: { id: "x" } },
      { status: 200, json: { responseStatus: { successful: "true", status: "Success" } } },
      { status: 200, text: `{"responseStatus":{"successful":true,"status":"Success","enchimento":"${"x".repeat(1_000_001)}"}}` },
    ];
    for (const reply of doubtful) {
      const before = server.count("create");
      server.next("create", reply);
      expect(await g.createCharge(input), `${reply.status} ${String(reply.text ?? "").slice(0, 20)}`).toEqual({ outcome: "unconfirmed" });
      expect(server.count("create") - before).toBe(1);
    }
    expect(server.count("token")).toBe(1);
  });

  it("tempo limite: por confirmar, uma só tentativa, e a cobrança que ficou criada aparece na consulta", async () => {
    const g = gateway();
    server.next("create", { status: 200, delayMs: 900, afterDefault: true, json: {} });
    expect(await g.createCharge(input)).toEqual({ outcome: "unconfirmed" });
    expect(server.count("create")).toBe(1);
    expect(logs).toContainEqual({ op: "create", outcome: "unconfirmed", code: "timeout" });
    expect(await g.getCharge(REF)).toMatchObject({ outcome: "found", charge: { status: "PENDING", amountMinor: 650_000n } });
  });

  it("gateway em baixo (ligação recusada): por confirmar e indisponível, sem lançar", async () => {
    const g = gateway();
    await g.getCharge(REF);
    await server.stop();
    expect(await g.createCharge(input)).toEqual({ outcome: "unconfirmed" });
    expect(await g.getCharge(REF)).toEqual({ outcome: "unavailable" });
    expect(logs).toContainEqual({ op: "create", outcome: "unconfirmed", code: "network" });
  });

  it("o que o gateway recusaria de certeza nem sai da máquina", async () => {
    const g = gateway();
    expect(await g.createCharge({ ...input, merchantRef: "VD-012345678ABC" })).toEqual({ outcome: "rejected", code: "invalid_merchant_ref" });
    expect(await g.createCharge({ ...input, merchantRef: "VD0123456789ABCD" })).toEqual({ outcome: "rejected", code: "invalid_merchant_ref" });
    expect(await g.createCharge({ ...input, currency: "USD" })).toEqual({ outcome: "rejected", code: "unsupported_currency" });
    expect(await g.createCharge({ ...input, amountMinor: 0n })).toEqual({ outcome: "rejected", code: "invalid_amount" });
    expect(await g.createCharge({ ...input, amountMinor: -1n })).toEqual({ outcome: "rejected", code: "invalid_amount" });
    expect(await g.createCharge({ ...input, validityHours: 0 })).toEqual({ outcome: "rejected", code: "invalid_validity" });
    expect(server.requests).toHaveLength(0);
  });

  it("não segue redireccionamentos: o token não vai para outro endereço", async () => {
    const other = new FakeAppyPayServer(CREDENTIALS);
    await other.start();
    try {
      const g = gateway();
      server.next("create", { status: 307, text: "", headers: { Location: `${other.apiBaseUrl}/charges` } });
      expect(await g.createCharge(input)).toEqual({ outcome: "unconfirmed" });
      server.next("list", { status: 302, text: "", headers: { Location: `${other.apiBaseUrl}/charges` } });
      server.next("list", { status: 302, text: "", headers: { Location: `${other.apiBaseUrl}/charges` } });
      expect(await g.getCharge(REF)).toEqual({ outcome: "unavailable" });
      expect(other.requests).toHaveLength(0);
    } finally {
      await other.stop();
    }
  });
});

describe("consultar a cobrança", () => {
  it("procura pelo identificador nosso, com GET e o token", async () => {
    const g = gateway();
    await g.createCharge(input);
    await g.getCharge(REF);
    const sent = server.last("list");
    expect(sent.method).toBe("GET");
    expect(sent.path).toBe("/v2.0/charges");
    expect(sent.query.toString()).toBe(`merchantTransactionId=${REF}`);
    expect(sent.body).toBe("");
  });

  it("devolve o estado traduzido, o montante em unidade menor, a moeda e a referência", async () => {
    const g = gateway();
    await g.createCharge(input);
    const charge = server.charge(REF);
    expect(await g.getCharge(REF)).toEqual({
      outcome: "found",
      charge: {
        merchantRef: REF, status: "PENDING", amountMinor: 650_000n, currency: "AOA", feeMinor: 2_500n, providerRef: charge.id, rawStatus: "Pending",
        reference: { entity: FAKE_ENTITY, reference: charge.reference!.referenceNumber, expiresAt: new Date("2026-12-05T10:00:00Z") },
      },
    });
  });

  it("traduz os estados do gateway; um estado desconhecido nunca é pago", async () => {
    const g = gateway();
    await g.createCharge(input);
    const expected: [string, string][] = [
      ["Requested", "PENDING"], ["Pending", "PENDING"], ["Success", "CAPTURED"], ["SUCCESS", "CAPTURED"], ["Failed", "FAILED"],
      ["Cancelled", "FAILED"], ["Expired", "EXPIRED"], ["Paid", "UNKNOWN"], ["Reversed", "UNKNOWN"], ["", "UNKNOWN"],
    ];
    for (const [raw, status] of expected) {
      server.charge(REF).status = raw;
      expect(await g.getCharge(REF), raw).toMatchObject({ outcome: "found", charge: { status, rawStatus: raw } });
    }
    server.next("list", { status: 200, json: { payments: [{ id: "x", merchantTransactionId: REF, amount: 6500, currency: "AOA" }] } });
    expect(await g.getCharge(REF)).toMatchObject({ outcome: "found", charge: { status: "UNKNOWN", rawStatus: null } });
  });

  it("lê o montante sem contas em vírgula flutuante; o que não se lê com certeza fica sem montante", async () => {
    const g = gateway();
    await g.createCharge(input);
    const cases: [number | string | null, bigint | null][] = [
      [6500, 650_000n], [6500.5, 650_050n], ["6500.50", 650_050n], [0.01, 1n], ["1234567890123456.78", 123_456_789_012_345_678n],
      [6500.123, null], [-6500, null], ["6.500,00", null], [1e21, null], [null, null],
    ];
    for (const [amount, minor] of cases) {
      server.next("list", { status: 200, json: { payments: [{ id: "x", merchantTransactionId: REF, amount, currency: "aoa ", status: "Success" }] } });
      expect(await g.getCharge(REF), String(amount)).toMatchObject({ outcome: "found", charge: { amountMinor: minor, currency: "AOA", status: "CAPTURED" } });
    }
    server.next("list", { status: 200, json: { payments: [{ id: "x", merchantTransactionId: REF, amount: 6500, status: "Success" }] } });
    expect(await g.getCharge(REF)).toMatchObject({ outcome: "found", charge: { currency: null } });
  });

  it("referência com datas de sete casas, sem referência ou ilegível", async () => {
    const g = gateway();
    await g.createCharge(input);
    const charge = server.charge(REF);
    charge.reference = { referenceNumber: "123456789", dueDate: "2026-12-05T15:00:00.1234567", entity: "11620" };
    expect(await g.getCharge(REF)).toMatchObject({ charge: { reference: { entity: "11620", reference: "123456789", expiresAt: new Date("2026-12-05T15:00:00.123Z") } } });
    charge.reference = null;
    expect(await g.getCharge(REF)).toMatchObject({ outcome: "found", charge: { reference: null } });
    charge.reference = { referenceNumber: "123456789", dueDate: "05/12/2026", entity: "11620" };
    expect(await g.getCharge(REF)).toMatchObject({ outcome: "found", charge: { reference: null } });
  });

  it("lista vazia: não existe", async () => {
    const g = gateway();
    expect(await g.getCharge(REF)).toEqual({ outcome: "not_found" });
    expect(server.count("list")).toBe(1);
  });

  it("só aceita a cobrança com o identificador exacto; se vierem só outras, o filtro falhou e não se sabe", async () => {
    const g = gateway();
    await g.createCharge(input);
    await g.createCharge({ ...input, merchantRef: "VD0123456789ABD", amountMinor: 100n });
    const ours = server.listed(server.charge(REF));
    const other = server.listed(server.charge("VD0123456789ABD"));
    // O gateway ignorou o filtro e devolveu as últimas cobranças: a nossa não está lá.
    server.next("list", { status: 200, json: { payments: [{ ...other, status: "SUCCESS" }] } });
    expect(await g.getCharge(REF)).toEqual({ outcome: "unavailable" });
    expect(logs).toContainEqual({ op: "get", outcome: "unavailable", code: "filter_ignored", httpStatus: 200 });
    // Identificadores parecidos não contam: outra caixa, espaços, prefixo.
    for (const near of [REF.toLowerCase(), ` ${REF}`, `${REF}1`, REF.slice(0, 14)]) {
      server.next("list", { status: 200, json: { payments: [{ ...ours, merchantTransactionId: near, status: "SUCCESS" }] } });
      expect(await g.getCharge(REF), near).toEqual({ outcome: "unavailable" });
    }
    // A nossa no meio de outras: fica a nossa, com os dados dela.
    server.next("list", { status: 200, json: { payments: [{ ...other, status: "SUCCESS" }, ours, "lixo", { merchantTransactionId: 5 }] } });
    expect(await g.getCharge(REF)).toMatchObject({ outcome: "found", charge: { merchantRef: REF, status: "PENDING", amountMinor: 650_000n, providerRef: ours.id } });
  });

  it("duas cobranças diferentes com o nosso identificador: não escolhe", async () => {
    const g = gateway();
    await g.createCharge(input);
    const ours = server.listed(server.charge(REF));
    server.next("list", { status: 200, json: { payments: [ours, { ...ours, id: "outra-cobranca", status: "SUCCESS" }] } });
    expect(await g.getCharge(REF)).toEqual({ outcome: "unavailable" });
    expect(logs).toContainEqual({ op: "get", outcome: "unavailable", code: "ambiguous", httpStatus: 200 });
    // A mesma cobrança repetida na lista não é ambiguidade.
    server.next("list", { status: 200, json: { payments: [ours, ours] } });
    expect(await g.getCharge(REF)).toMatchObject({ outcome: "found" });
  });

  it("404 só quer dizer «não existe» quando é o gateway a dizê-lo", async () => {
    const g = gateway();
    server.next("list", { status: 404, json: { id: "x", responseStatus: { successful: false, status: "Failed", code: 404, message: "Not found" } } });
    expect(await g.getCharge(REF)).toEqual({ outcome: "not_found" });
    for (const reply of [{ status: 404, text: "<html>Not Found</html>" }, { status: 404, json: {} }, { status: 404, json: { responseStatus: { successful: true } } }]) {
      server.next("list", reply);
      expect(await g.getCharge(REF)).toEqual({ outcome: "unavailable" });
    }
  });

  it("uma leitura que falha repete-se uma vez: 5xx, tempo limite", async () => {
    const g = gateway();
    await g.createCharge(input);
    server.next("list", { status: 503, text: "" });
    expect(await g.getCharge(REF)).toMatchObject({ outcome: "found" });
    expect(server.count("list")).toBe(2);
    server.next("list", { status: 200, delayMs: 900, json: { payments: [] } });
    expect(await g.getCharge(REF)).toMatchObject({ outcome: "found" });
    expect(server.count("list")).toBe(4);
  });

  it("falha duas vezes: indisponível, e pára à segunda", async () => {
    const g = gateway();
    await g.createCharge(input);
    for (let i = 0; i < 3; i += 1) server.next("list", { status: 500, text: "" });
    expect(await g.getCharge(REF)).toEqual({ outcome: "unavailable" });
    expect(server.count("list")).toBe(2);
    expect(await g.getCharge(REF)).toMatchObject({ outcome: "found" });
  });

  it("400, 403, 429 e corpo que não se lê: indisponível, nunca «não existe», e sem repetir", async () => {
    const g = gateway();
    await g.createCharge(input);
    const replies = [
      { status: 400, json: { responseStatus: { successful: false, code: 400 } } }, { status: 403, text: "" }, { status: 429, text: "" }, { status: 204, text: "" },
      { status: 200, text: "<html>manutenção</html>" }, { status: 200, json: { payment: {} } }, { status: 200, json: { payments: "nenhum" } }, { status: 200, json: [] },
    ];
    for (const reply of replies) {
      const before = server.count("list");
      server.next("list", reply);
      expect(await g.getCharge(REF), `${reply.status}`).toEqual({ outcome: "unavailable" });
      expect(server.count("list") - before).toBe(1);
    }
  });

  describe("pelo identificador da cobrança", () => {
    it("vai por GET /charges/{id} e não procura", async () => {
      const g = gateway();
      await g.createCharge(input);
      const charge = server.charge(REF);
      server.pay(REF);
      expect(await g.getCharge(REF, charge.id)).toEqual({
        outcome: "found",
        charge: {
          merchantRef: REF, status: "CAPTURED", amountMinor: 650_000n, currency: "AOA", feeMinor: 2_500n, providerRef: charge.id, rawStatus: "SUCCESS",
          reference: { entity: FAKE_ENTITY, reference: charge.reference!.referenceNumber, expiresAt: new Date("2026-12-05T10:00:00Z") },
        },
      });
      expect(server.last("get").method).toBe("GET");
      expect(server.last("get").path).toBe(`/v2.0/charges/${charge.id}`);
      expect(server.count("list")).toBe(0);
      expect(logs).toEqual([]);
    });

    it("404, corpo que não se lê ou outra cobrança: procura pelo identificador nosso e regista porquê", async () => {
      const g = gateway();
      await g.createCharge(input);
      const charge = server.charge(REF);
      const ours = server.listed(charge);
      const cases: [Parameters<FakeAppyPayServer["next"]>[1], string, number][] = [
        [{ status: 404, json: { responseStatus: { successful: false, code: 404 } } }, "by_id_http", 404],
        [{ status: 403, text: "" }, "by_id_http", 403],
        [{ status: 200, json: { payments: [ours] } }, "by_id_bad_body", 200],
        [{ status: 200, text: "<html></html>" }, "by_id_bad_body", 200],
        [{ status: 200, json: { payment: { ...ours, merchantTransactionId: "VD0123456789ABD", status: "SUCCESS" } } }, "by_id_mismatch", 200],
        [{ status: 200, json: { payment: { ...ours, id: "outra-cobranca", status: "SUCCESS" } } }, "by_id_mismatch", 200],
      ];
      for (const [reply, code, httpStatus] of cases) {
        logs.length = 0;
        const before = server.count("list");
        server.next("get", reply);
        // A procura encontra a nossa, ainda por pagar: o «SUCCESS» da resposta errada não conta.
        expect(await g.getCharge(REF, charge.id), code).toMatchObject({ outcome: "found", charge: { status: "PENDING", providerRef: charge.id } });
        expect(server.count("list") - before, code).toBe(1);
        expect(logs, code).toEqual([{ op: "get", outcome: "fallback", code, httpStatus }]);
      }
    });

    it("cobrança que o gateway já não conhece pelo identificador e a procura vem vazia: não existe", async () => {
      const g = gateway();
      expect(await g.getCharge(REF, "id-que-nao-existe")).toEqual({ outcome: "not_found" });
      expect(server.count("get")).toBe(1);
      expect(server.count("list")).toBe(1);
    });

    it("gateway em baixo: repete a leitura uma vez e fica indisponível, sem procurar a seguir", async () => {
      const g = gateway();
      await g.createCharge(input);
      const charge = server.charge(REF);
      server.next("get", { status: 503, text: "" });
      expect(await g.getCharge(REF, charge.id)).toMatchObject({ outcome: "found" });
      expect(server.count("get")).toBe(2);
      server.next("get", { status: 500, text: "" });
      server.next("get", { status: 500, text: "" });
      expect(await g.getCharge(REF, charge.id)).toEqual({ outcome: "unavailable" });
      expect(server.count("get")).toBe(4);
      expect(server.count("list")).toBe(0);
    });

    it("um identificador de cobrança estranho não vai no caminho do pedido: só se procura", async () => {
      const g = gateway();
      await g.createCharge(input);
      for (const odd of ["../charges", "a/b", "id?x=1", "", "x".repeat(65)]) {
        expect(await g.getCharge(REF, odd), odd).toMatchObject({ outcome: "found" });
      }
      expect(server.count("get")).toBe(0);
      expect(server.count("list")).toBe(5);
    });
  });

  it("um identificador que não é dos nossos nem sai da máquina", async () => {
    const g = gateway();
    expect(await g.getCharge("VD 0123&x=1")).toEqual({ outcome: "not_found" });
    expect(await g.getCharge("")).toEqual({ outcome: "not_found" });
    expect(server.requests).toHaveLength(0);
  });
});

describe("tempo de cada pedido (para saber onde vai o tempo de uma referência)", () => {
  it("cada pedido ao gateway deixa o tempo que levou, também quando corre bem", async () => {
    const g = gateway();
    server.delay("create", 80);
    expect((await g.createCharge(input)).outcome).toBe("created");
    await g.getCharge(REF);
    expect(timings.map((t) => t.op)).toEqual(["token", "create", "get"]);
    for (const t of timings) {
      expect(Number.isInteger(t.ms) && t.ms >= 0).toBe(true);
      expect(t.httpStatus).toBe(200);
      expect(t.ahead).toBeUndefined();
    }
    expect(timings[1]!.ms).toBeGreaterThanOrEqual(70);
  });

  it("sem resposta, o tempo vai com o motivo (tempo limite ou rede), sem estado HTTP", async () => {
    const g = gateway();
    await g.getCharge(REF);
    server.next("create", { status: 200, delayMs: 800, json: {} });
    await g.createCharge(input);
    expect(timings.at(-1)).toMatchObject({ op: "create", reason: "timeout" });
    expect(timings.at(-1)!.httpStatus).toBeUndefined();
    expect(timings.at(-1)!.ms).toBeGreaterThanOrEqual(350);
    await server.stop();
    await g.getCharge(REF);
    expect(timings.at(-1)).toMatchObject({ op: "get", reason: "network" });
  });

  it("o registo do tempo, por omissão, é uma linha «info» só com a operação, o tempo e o estado, sem segredos", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const g = gateway({ timing: undefined });
      await g.createCharge(input);
      server.revokeTokens();
      await g.getCharge(REF);
      expect(info.mock.calls.length).toBeGreaterThanOrEqual(3);
      for (const call of info.mock.calls) {
        const line = JSON.parse(String(call[0])) as Record<string, unknown>;
        expect(line).toMatchObject({ level: "info", event: "appypay_timing" });
        expect(Object.keys(line).every((k) => ["level", "event", "op", "ms", "httpStatus", "reason", "ahead"].includes(k)), JSON.stringify(Object.keys(line))).toBe(true);
      }
      const written = info.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
      for (const secret of [CREDENTIALS.clientSecret, CREDENTIALS.clientId, REFERENCE_KEY, "test-token-", "Bearer", "127.0.0.1", REF]) expect(written, secret).not.toContain(secret);
    } finally {
      info.mockRestore();
    }
  });
});

describe("token sempre pronto (keepTokenWarm)", () => {
  /** Um relógio de renovação que não corre sozinho: o teste decide quando. */
  function manualSchedule() {
    const queued: { run: () => void; ms: number; cancelled: boolean }[] = [];
    return {
      queued,
      schedule: (run: () => void, ms: number) => {
        const item = { run, ms, cancelled: false };
        queued.push(item);
        return () => void (item.cancelled = true);
      },
      /** Corre a última renovação marcada e espera que o pedido de token acabe. */
      async fire(): Promise<void> {
        const item = queued.at(-1)!;
        expect(item.cancelled).toBe(false);
        item.run();
        await vi.waitFor(() => expect(queued.length).toBeGreaterThan(queued.indexOf(item) + 1));
      },
    };
  }

  it("pede o token logo, sem nenhum pedido à API, e a primeira referência já não espera por ele", async () => {
    const clock = manualSchedule();
    const g = gateway({ schedule: clock.schedule });
    g.keepTokenWarm();
    await vi.waitFor(() => expect(clock.queued).toHaveLength(1));
    expect(server.count("token")).toBe(1);
    expect(server.requests.every((r) => r.route === "token")).toBe(true);
    expect(timings).toEqual([expect.objectContaining({ op: "token", ahead: true, httpStatus: 200 })]);
    expect((await g.createCharge(input)).outcome).toBe("created");
    expect(server.count("token")).toBe(1);
    expect(timings.map((t) => t.op)).toEqual(["token", "create"]);
    g.stopTokenWarm();
  });

  it("renova cinco minutos antes de o token deixar de se usar, com o guardado ainda válido", async () => {
    const clock = manualSchedule();
    const g = gateway({ schedule: clock.schedule });
    g.keepTokenWarm();
    await vi.waitFor(() => expect(clock.queued).toHaveLength(1));
    // O token da hora deixa de se usar um minuto antes de acabar; a renovação vem cinco minutos antes disso.
    expect(clock.queued[0]!.ms).toBe(3_599_000 - 60_000 - TOKEN_AHEAD_MS);
    const first = (await g.getCharge(REF), server.last("list").headers.authorization);
    now = START + clock.queued[0]!.ms;
    await clock.fire();
    expect(server.count("token")).toBe(2);
    await g.getCharge(REF);
    expect(server.last("list").headers.authorization).not.toBe(first);
    // Passada a hora do primeiro token, o segundo ainda serve: nenhum pedido espera por um token novo.
    now = START + HOUR;
    await g.getCharge(REF);
    expect(server.count("token")).toBe(2);
    expect(clock.queued[1]!.ms).toBe(3_599_000 - 60_000 - TOKEN_AHEAD_MS);
    g.stopTokenWarm();
  });

  it("sem token (credenciais erradas ou gateway em baixo), tenta outra vez daqui a um minuto", async () => {
    const clock = manualSchedule();
    const g = gateway({ schedule: clock.schedule, clientSecret: "segredo-errado-de-teste" });
    g.keepTokenWarm();
    await vi.waitFor(() => expect(clock.queued).toHaveLength(1));
    expect(clock.queued[0]!.ms).toBe(TOKEN_WARM_RETRY_MS);
    expect(logs).toContainEqual({ op: "token", outcome: "failed", httpStatus: 401 });
    g.stopTokenWarm();
  });

  it("tokens que duram pouco não renovam mais de uma vez por minuto", async () => {
    server.expiresIn = 90;
    const clock = manualSchedule();
    const g = gateway({ schedule: clock.schedule });
    g.keepTokenWarm();
    await vi.waitFor(() => expect(clock.queued).toHaveLength(1));
    expect(clock.queued[0]!.ms).toBe(60_000);
    g.stopTokenWarm();
  });

  it("chamar duas vezes não abre outra renovação, e parar desmarca a que estava marcada", async () => {
    const clock = manualSchedule();
    const g = gateway({ schedule: clock.schedule });
    g.keepTokenWarm();
    g.keepTokenWarm();
    await vi.waitFor(() => expect(clock.queued).toHaveLength(1));
    expect(server.count("token")).toBe(1);
    g.stopTokenWarm();
    expect(clock.queued[0]!.cancelled).toBe(true);
  });

  it("com um pedido à API à espera do token, a renovação usa o mesmo pedido de token", async () => {
    const clock = manualSchedule();
    const g = gateway({ schedule: clock.schedule });
    server.delay("token", 80);
    const charge = g.createCharge(input);
    g.keepTokenWarm();
    expect((await charge).outcome).toBe("created");
    await vi.waitFor(() => expect(clock.queued).toHaveLength(1));
    expect(server.count("token")).toBe(1);
    g.stopTokenWarm();
  });
});

describe("segredos fora dos registos", () => {
  it("nem o registo, nem o objecto, nem os erros mostram o token, as chaves ou o segredo", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // Sem `log`: o registo por omissão, que escreve na consola.
      const g = gateway({ log: undefined });
      await g.createCharge(input);
      server.revokeTokens();
      await g.getCharge(REF);
      server.next("create", { status: 400, json: { responseStatus: { successful: false, code: 215, message: `eco ${CREDENTIALS.clientSecret}` } } });
      await g.createCharge({ ...input, merchantRef: "VD000000000000A" });
      server.next("create", { status: 500, text: `erro ${REFERENCE_KEY}` });
      await g.createCharge({ ...input, merchantRef: "VD000000000000B" });
      server.next("list", { status: 200, json: { payments: [{ merchantTransactionId: "outro" }] } });
      await g.getCharge(REF);
      const bad = gateway({ log: undefined, clientSecret: "segredo-errado-de-teste" });
      await bad.createCharge(input);
      await server.stop();
      await g.createCharge({ ...input, merchantRef: "VD000000000000C" });
      await g.getCharge(REF);

      const written = warn.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
      expect(warn.mock.calls.length).toBeGreaterThanOrEqual(6);
      for (const line of warn.mock.calls) expect(JSON.parse(String(line[0]))).toMatchObject({ level: "warn", event: "appypay" });
      const shown = [written, JSON.stringify(g), inspect(g, { depth: 6, showHidden: true }), JSON.stringify(bad), inspect(bad, { depth: 6, showHidden: true })].join("\n");
      const secrets = [CREDENTIALS.clientSecret, CREDENTIALS.clientId, REFERENCE_KEY, "segredo-errado-de-teste", "test-token-", "Bearer", "AADSTS"];
      for (const secret of secrets) expect(shown, secret).not.toContain(secret);
      expect(written).not.toContain("127.0.0.1");
    } finally {
      warn.mockRestore();
    }
  });

  it("o registo só leva a operação, o desfecho, o estado HTTP e um código curto", async () => {
    const g = gateway();
    server.next("create", { status: 400, json: { responseStatus: { successful: false, code: `${"9".repeat(80)}` } } });
    await g.createCharge(input);
    server.next("list", { status: 500, text: "" });
    server.next("list", { status: 500, text: "" });
    await g.getCharge(REF);
    expect(logs.length).toBeGreaterThan(0);
    for (const entry of logs) {
      expect(Object.keys(entry).every((k) => ["op", "outcome", "httpStatus", "code"].includes(k))).toBe(true);
      expect((entry.code ?? "").length).toBeLessThanOrEqual(48);
    }
  });
});

// ── Os casos de uso com o adaptador verdadeiro e o servidor falso ──

describe("os casos de uso com o adaptador da AppyPay", () => {
  const actor: Actor = { userId: "user-finance", organizationId: "org-1", role: "FINANCE_MANAGER", grants: [] };
  const request = { ip: "10.0.0.1", userAgent: "vitest" };
  const CLIENT = "client-ana-0001";
  const PROJECT = "project-ana-0001";
  let store: MemoryPaymentsStore;
  let deps: PaymentsDeps;
  let alerts: string[];

  beforeEach(() => {
    const clock = (): Date => new Date(now);
    store = new MemoryPaymentsStore(clock, [{ id: CLIENT, organizationId: "org-1", name: "Ana Maria Ferreira" }], [{ id: PROJECT, organizationId: "org-1", clientId: CLIENT, code: "VD-2026-001" }]);
    alerts = [];
    let codes = 0;
    let refs = 0;
    const sha = (code: string): string => createHash("sha256").update(code).digest("hex");
    deps = {
      store, gateway: gateway(), clock: { now: clock }, siteUrl: "https://versaodigitallda.com/",
      limiter: { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
      codes: { create: () => { codes += 1; const code = `PayCode_${String(codes).padStart(14, "0")}`; return { code, hash: sha(code) }; }, hash: sha },
      entropy: { bytes: (length) => { refs += 1; return Uint8Array.from({ length }, (_, i) => (refs * 37 + i * 11) % 256); } },
      alerts: { raise: async (alert) => void alerts.push(alert.kind) },
    };
  });

  const newRequest = (name: string) =>
    createPaymentRequest(deps, actor, { clientId: CLIENT, projectId: PROJECT, description: "Sessão de fotos no estúdio", amount: "25 000", idempotencyKey: `idem-key-${name}`.padEnd(20, "0") }, request);
  const payment = () => [...store.payments.values()].at(-1)!;
  const credits = (): bigint => store.ledger.filter((e) => e.direction === "CREDIT").reduce((sum, e) => sum + e.amountMinor, 0n);

  it("pedido, referência, pagamento no banco e confirmação pela consulta, com o montante guardado", async () => {
    const created = await newRequest("a");
    const merchantRef = payment().merchantRef;
    const charge = server.charge(merchantRef);
    expect(created).toMatchObject({ ok: true, referenceIssue: null, reference: { entity: FAKE_ENTITY, reference: charge.reference!.referenceNumber, expiresAt: new Date(START + 24 * HOUR) } });
    expect(charge.amountText).toBe("25000.00");
    expect(JSON.parse(server.last("create").body)).toMatchObject({ description: "Sessao de fotos no estudio", currency: "AOA" });
    // A resposta de criação disse «Success»: o pagamento fica pendente e nada entra no livro-razão.
    expect(payment().status).toBe("PENDING");
    expect(credits()).toBe(0n);
    expect(await verifyByMerchantRef(deps, merchantRef)).toMatchObject({ outcome: "checked", status: "PENDING", changed: false });

    server.pay(merchantRef);
    const searches = server.count("list");
    expect(await verifyByMerchantRef(deps, merchantRef)).toMatchObject({ outcome: "checked", status: "CAPTURED", changed: true });
    expect(credits()).toBe(2_500_000n);
    // Pendente com a referência criada: a consulta foi pelo identificador da cobrança, não pela procura.
    expect(server.last("get").path).toBe(`/v2.0/charges/${charge.id}`);
    expect(server.count("list")).toBe(searches);
    expect(await verifyByMerchantRef(deps, merchantRef)).toMatchObject({ status: "CAPTURED", changed: false });
    expect(credits()).toBe(2_500_000n);
    expect(alerts).toEqual([]);
  });

  it("pago no gateway com outro montante: não confirma e alerta", async () => {
    await newRequest("b");
    const merchantRef = payment().merchantRef;
    server.charge(merchantRef).amount = 24999.99;
    server.pay(merchantRef);
    expect(await verifyByMerchantRef(deps, merchantRef)).toMatchObject({ status: "PENDING", alert: "AMOUNT_MISMATCH" });
    expect(credits()).toBe(0n);
  });

  it("a resposta de criação perde-se: o pagamento fica iniciado e a verificação encontra a referência, sem segunda cobrança", async () => {
    server.next("create", { status: 200, delayMs: 900, afterDefault: true, json: {} });
    const created = await newRequest("c");
    expect(created).toMatchObject({ ok: true, reference: null, referenceIssue: "gateway_unconfirmed" });
    expect(payment().status).toBe("INITIATED");
    const merchantRef = payment().merchantRef;
    expect(await verifyByMerchantRef(deps, merchantRef)).toMatchObject({ outcome: "checked", status: "PENDING", changed: true });
    expect(payment().reference).toMatchObject({ entity: FAKE_ENTITY, reference: server.charge(merchantRef).reference!.referenceNumber });
    expect(server.count("create")).toBe(1);
    expect(server.charges.size).toBe(1);
  });

  it("erro do gateway não deixa o pagamento preso: falha depois da tolerância e o pedido aceita outra referência", async () => {
    server.next("create", { status: 503, text: "" });
    const created = await newRequest("d");
    if (!created.ok) throw new Error(created.code);
    expect(created).toMatchObject({ reference: null, referenceIssue: "gateway_unconfirmed" });
    const first = payment();
    // Enquanto o gateway não responde à consulta, nada se fecha.
    server.next("list", { status: 500, text: "" });
    server.next("list", { status: 500, text: "" });
    now += INITIATED_GRACE_MS;
    expect(await verifyByMerchantRef(deps, first.merchantRef)).toEqual({ outcome: "gateway_unavailable", status: "INITIATED" });
    // O gateway responde que a cobrança não existe: passada a tolerância, o pagamento falha.
    expect(await verifyByMerchantRef(deps, first.merchantRef)).toMatchObject({ outcome: "checked", status: "FAILED", changed: true });
    const again = await issueNewReference(deps, actor, { requestId: created.requestId, idempotencyKey: "idem-key-d-2".padEnd(20, "0") }, request);
    expect(again).toMatchObject({ ok: true, reference: { entity: FAKE_ENTITY }, referenceIssue: null });
    expect(payment().merchantRef).not.toBe(first.merchantRef);
    expect(payment().status).toBe("PENDING");
  });

  it("o gateway recusa a cobrança: o pagamento falha logo, com o código, e o pedido continua por pagar", async () => {
    server.next("create", { status: 400, json: { responseStatus: { successful: false, status: "Failed", code: 215, message: "x" } } });
    const created = await newRequest("e");
    if (!created.ok) throw new Error(created.code);
    expect(created).toMatchObject({ reference: null, referenceIssue: "gateway_rejected" });
    expect(payment().status).toBe("FAILED");
    expect(await cancelPaymentRequest(deps, actor, { requestId: created.requestId, reason: "Cliente desistiu do serviço" }, request)).toEqual({ ok: true });
  });

  it("o gateway dá a referência por expirada: o pagamento expira quando a validade guardada também passou", async () => {
    await newRequest("f");
    const merchantRef = payment().merchantRef;
    server.charge(merchantRef).status = "Expired";
    expect(await verifyByMerchantRef(deps, merchantRef)).toMatchObject({ status: "PENDING", changed: false, alert: null });
    now = START + 24 * HOUR + 30 * 60_000;
    expect(await verifyByMerchantRef(deps, merchantRef)).toMatchObject({ status: "EXPIRED", changed: true });
    expect(alerts).toEqual([]);
  });
});
