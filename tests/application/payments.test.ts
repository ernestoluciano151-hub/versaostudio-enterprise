// Casos de uso dos pagamentos por referência (ADR-046) com o gateway falso e uma base em memória: quem pode o
// quê, o pedido e a dívida, a referência, o verificador único (o webhook, a página e a tarefa são só gatilhos),
// cancelar, outra referência no mesmo pedido e a página pública. A base real está em tests/db.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createPaidRequest, recordManualPayment } from "@/application/billing/manual-payments";
import {
  cancelPaymentRequest, canBrowsePayments, canOverridePayments, canRequestPayments, createPaymentRequest, issueNewReference, listPaymentRequests,
  publicRequestStatus, readPaymentRequest, viewPublicRequest,
} from "@/application/billing/payment-requests";
import type { PaymentAlertKind, PaymentsDeps } from "@/application/billing/ports";
import { reconcileAwaitingPayments, requestCharge, verifyByMerchantRef, verifyPayment } from "@/application/billing/verify-payment";
import { EXPIRY_GRACE_MS, INITIATED_GRACE_MS } from "@/domain/billing/payment-verification";
import type { Actor } from "@/domain/identity/authorization";
import { STAFF_ROLES, type Role } from "@/domain/identity/permissions";
import { FAKE_ENTITY, FakePaymentGateway, fakeReferenceFor } from "@/infra/payments/fake-gateway";
import { MemoryPaymentsStore, type MemoryPayment } from "../support/payments-memory";

const START = new Date("2026-12-03T10:00:00Z").getTime();
const HOUR = 3_600_000;
const request = { ip: "10.0.0.1", userAgent: "vitest" };
const actor = (role: Role, organizationId = "org-1", grants: Actor["grants"] = []): Actor => ({ userId: `user-${role}`, organizationId, role, grants });
const finance = actor("FINANCE_MANAGER");
const owner = actor("OWNER");
const key = (name: string): string => `idem-key-${name}`.padEnd(20, "0");

const CLIENT = "client-ana-0001";
const OTHER_CLIENT = "client-rui-0002";
const FOREIGN_CLIENT = "client-org2-0003";
const PROJECT = "project-ana-0001";
const OTHER_PROJECT = "project-rui-0002";

interface World {
  now: number;
  store: MemoryPaymentsStore;
  gateway: FakePaymentGateway;
  alerts: { kind: PaymentAlertKind; paymentId: string; merchantRef: string }[];
  hits: Map<string, { count: number; resetAt: number }>;
  adminLimited: boolean;
  deps: PaymentsDeps;
}
let w: World;

beforeEach(() => {
  const world = { now: START, alerts: [], hits: new Map(), adminLimited: false } as unknown as World;
  const now = (): Date => new Date(world.now);
  world.store = new MemoryPaymentsStore(now, [
    { id: CLIENT, organizationId: "org-1", name: "Ana Maria Ferreira" },
    { id: OTHER_CLIENT, organizationId: "org-1", name: "Rui Costa" },
    { id: FOREIGN_CLIENT, organizationId: "org-2", name: "Outra Empresa" },
  ], [
    { id: PROJECT, organizationId: "org-1", clientId: CLIENT, code: "VD-2026-001" },
    { id: OTHER_PROJECT, organizationId: "org-1", clientId: OTHER_CLIENT, code: "VD-2026-002" },
  ]);
  world.gateway = new FakePaymentGateway({ environment: "test", now });
  let codes = 0;
  let refs = 0;
  world.deps = {
    store: world.store,
    gateway: world.gateway,
    // Janela fixa, como a do Redis: conta por chave e recusa a partir de max + 1.
    limiter: {
      hit: async (name, max, windowSeconds) => {
        if (world.adminLimited && name.startsWith("payments:admin:")) return { allowed: false, retryAfterSeconds: 30 };
        const entry = world.hits.get(name);
        if (entry === undefined || entry.resetAt <= world.now) {
          world.hits.set(name, { count: 1, resetAt: world.now + windowSeconds * 1000 });
          return { allowed: true, retryAfterSeconds: 0 };
        }
        entry.count += 1;
        return entry.count <= max ? { allowed: true, retryAfterSeconds: 0 } : { allowed: false, retryAfterSeconds: Math.ceil((entry.resetAt - world.now) / 1000) };
      },
    },
    clock: { now },
    codes: {
      create: () => {
        codes += 1;
        const code = `PayCode_${String(codes).padStart(14, "0")}`;
        return { code, hash: createHash("sha256").update(code).digest("hex") };
      },
      hash: (code) => createHash("sha256").update(code).digest("hex"),
    },
    entropy: {
      bytes: (length) => {
        refs += 1;
        return Uint8Array.from({ length }, (_, i) => (refs * 37 + i * 11) % 256);
      },
    },
    alerts: { raise: async (alert) => void world.alerts.push({ kind: alert.kind, paymentId: alert.paymentId, merchantRef: alert.merchantRef }) },
    siteUrl: "https://versaodigitallda.com/",
  };
  w = world;
});

const advance = (ms: number): void => void (w.now += ms);
const payments = (): MemoryPayment[] => [...w.store.payments.values()];
const lastPayment = (): MemoryPayment => payments().at(-1)!;
const balance = (projectId: string): bigint =>
  w.store.ledger.filter((e) => e.projectId === projectId).reduce((sum, e) => sum + (e.direction === "DEBIT" ? e.amountMinor : -e.amountMinor), 0n);

/** Cria um pedido de 25.000,00 Kz no projecto da Ana e devolve o identificador, o código do link e o pagamento. */
async function newRequest(name = "a", extra: Record<string, unknown> = {}): Promise<{ requestId: string; code: string; payment: MemoryPayment }> {
  const r = await createPaymentRequest(w.deps, finance, { clientId: CLIENT, projectId: PROJECT, description: "Sessão de fotos no estúdio", amount: "25 000", idempotencyKey: key(name), ...extra }, request);
  if (!r.ok) throw new Error(`pedido não criado: ${r.code}`);
  return { requestId: r.requestId, code: r.link?.split("/pagar/")[1] ?? "", payment: lastPayment() };
}
const watchOf = async (payment: MemoryPayment) => (await w.store.findWatch({ paymentId: payment.id }))!;

describe("quem pode o quê (rbac.md, payment:request e payment:read)", () => {
  it("criar, cancelar e gerar referência: titular e Financeiro e comercial; ver: os mesmos", () => {
    expect(STAFF_ROLES.filter((r) => canRequestPayments(actor(r)))).toEqual(["OWNER", "FINANCE_MANAGER"]);
    expect(STAFF_ROLES.filter((r) => canBrowsePayments(actor(r)))).toEqual(["OWNER", "FINANCE_MANAGER"]);
    expect(canRequestPayments(actor("CLIENT"))).toBe(false);
    // O cliente tem payment:read só dos seus (portal): não entra na lista do backoffice.
    expect(canBrowsePayments(actor("CLIENT"))).toBe(false);
    expect(canRequestPayments(actor("PRODUCER", "org-1", ["payment:request"]))).toBe(true);
  });

  it("os casos de uso recusam quem não pode, antes de tocar na base e no gateway", async () => {
    const { requestId } = await newRequest();
    const before = { requests: w.store.requests.size, payments: w.store.payments.size, ledger: w.store.ledger.length, calls: { ...w.gateway.calls } };
    for (const role of ["ADMIN", "PRODUCER", "CONTENT_MANAGER", "CLIENT"] as const) {
      const who = actor(role);
      expect(await createPaymentRequest(w.deps, who, { clientId: CLIENT, description: "Vídeo", amount: "1000", idempotencyKey: key(role) }, request)).toEqual({ ok: false, code: "forbidden" });
      expect(await cancelPaymentRequest(w.deps, who, { requestId, reason: "Cliente desistiu do serviço" }, request)).toEqual({ ok: false, code: "forbidden" });
      expect(await issueNewReference(w.deps, who, { requestId, idempotencyKey: key(`${role}-2`) }, request)).toEqual({ ok: false, code: "forbidden" });
      expect(await listPaymentRequests(w.deps, who, {})).toEqual({ ok: false, code: "forbidden" });
      expect(await readPaymentRequest(w.deps, who, requestId)).toEqual({ ok: false, code: "forbidden" });
    }
    expect({ requests: w.store.requests.size, payments: w.store.payments.size, ledger: w.store.ledger.length, calls: w.gateway.calls }).toEqual(before);
    expect(w.store.requests.get(requestId)?.status).toBe("OPEN");
  });
});

describe("criar um pedido (D2)", () => {
  it("guarda o pedido e a dívida, pede a cobrança e devolve a referência e o link", async () => {
    const r = await createPaymentRequest(w.deps, finance, { clientId: CLIENT, projectId: PROJECT, description: "  Sessão de fotos\n no  estúdio ", amount: "25.000,50", idempotencyKey: key("a") }, request);
    if (!r.ok) throw new Error(r.code);
    expect(r).toMatchObject({ replayed: false, referenceIssue: null });
    expect(r.reference).toEqual({ entity: FAKE_ENTITY, reference: fakeReferenceFor(lastPayment().merchantRef), expiresAt: new Date(START + 24 * HOUR) });
    expect(r.link).toMatch(/^https:\/\/versaodigitallda\.com\/pagar\/PayCode_\d{14}$/);

    const stored = w.store.requests.get(r.requestId)!;
    expect(stored).toMatchObject({ status: "OPEN", clientId: CLIENT, projectId: PROJECT, description: "Sessão de fotos no estúdio", amountMinor: 2_500_050n, currency: "AOA", createdById: finance.userId });
    // Na base fica só o SHA-256 do código: o código está apenas no link devolvido a quem criou.
    const code = r.link!.split("/pagar/")[1]!;
    expect(stored.codeHash).toBe(createHash("sha256").update(code).digest("hex"));
    expect(Object.values(stored)).not.toContain(code);

    expect(w.store.ledger).toHaveLength(1);
    expect(w.store.ledger[0]).toMatchObject({ entryType: "PAYMENT_REQUESTED", direction: "DEBIT", amountMinor: 2_500_050n, currency: "AOA", paymentRequestId: r.requestId, projectId: PROJECT });
    expect(balance(PROJECT)).toBe(2_500_050n);

    const payment = lastPayment();
    expect(payment).toMatchObject({ status: "PENDING", amountMinor: 2_500_050n, currency: "AOA", expiresAt: new Date(START + 24 * HOUR) });
    expect(payment.merchantRef).toMatch(/^VD[0-9A-HJ-NP-Z]{13}$/);
    // O gateway recebe o montante guardado e a descrição sem acentos.
    expect(w.gateway.sent(payment.merchantRef)).toEqual({ amountMinor: 2_500_050n, currency: "AOA", description: "Sessao de fotos no estudio" });
    expect(w.store.audit.map((a) => a.action)).toEqual(["payment_request.created"]);
  });

  it("serve para um serviço avulso, sem projecto: a dívida não entra no saldo de nenhum projecto", async () => {
    const r = await createPaymentRequest(w.deps, owner, { clientId: CLIENT, projectId: "", description: "Fotos tipo passe", amount: "3500", idempotencyKey: key("a") }, request);
    expect(r).toMatchObject({ ok: true });
    expect(w.store.ledger[0]).toMatchObject({ projectId: null, amountMinor: 350_000n });
    expect(balance(PROJECT)).toBe(0n);
  });

  it("explica cada campo errado e não cria nada", async () => {
    const bad = await createPaymentRequest(w.deps, finance, { clientId: "../x", projectId: "?", description: "ab", amount: "12,345", idempotencyKey: "curta" }, request);
    if (bad.ok || bad.code !== "invalid") throw new Error("esperava invalid");
    expect(Object.keys(bad.fieldErrors).sort()).toEqual(["amount", "clientId", "description", "idempotencyKey", "projectId"]);
    for (const amount of ["0", "0,00", "-5", "1e3", "12.5", "", "abc", "6500.50"]) {
      const r = await createPaymentRequest(w.deps, finance, { clientId: CLIENT, description: "Vídeo do evento", amount, idempotencyKey: key("b") }, request);
      expect(r, amount).toMatchObject({ ok: false, code: "invalid", fieldErrors: { amount: expect.any(String) } });
    }
    expect(await createPaymentRequest(w.deps, finance, { clientId: CLIENT, description: "x".repeat(201), amount: "100", idempotencyKey: key("c") }, request)).toMatchObject({ ok: false, code: "invalid", fieldErrors: { description: expect.any(String) } });
    expect(w.store.requests.size).toBe(0);
    expect(w.gateway.calls.createCharge).toBe(0);
  });

  it("o cliente tem de ser da organização e o projecto tem de ser do cliente", async () => {
    expect(await createPaymentRequest(w.deps, finance, { clientId: FOREIGN_CLIENT, description: "Vídeo do evento", amount: "100", idempotencyKey: key("a") }, request)).toMatchObject({ ok: false, code: "invalid", fieldErrors: { clientId: expect.any(String) } });
    expect(await createPaymentRequest(w.deps, finance, { clientId: CLIENT, projectId: OTHER_PROJECT, description: "Vídeo do evento", amount: "100", idempotencyKey: key("b") }, request)).toMatchObject({ ok: false, code: "invalid", fieldErrors: { projectId: expect.any(String) } });
    expect(w.store.requests.size).toBe(0);
    expect(w.gateway.calls.createCharge).toBe(0);
  });

  it("limite por utilizador", async () => {
    w.adminLimited = true;
    expect(await createPaymentRequest(w.deps, finance, { clientId: CLIENT, description: "Vídeo do evento", amount: "100", idempotencyKey: key("a") }, request)).toEqual({ ok: false, code: "rate_limited", retryAfterSeconds: 30 });
    expect(w.store.requests.size).toBe(0);
  });

  it("o gateway recusa: o pedido e a dívida ficam, o pagamento falha e não fica nada preso", async () => {
    w.gateway.rejectNextCharge("limit_exceeded");
    const r = await createPaymentRequest(w.deps, finance, { clientId: CLIENT, projectId: PROJECT, description: "Vídeo do evento", amount: "100", idempotencyKey: key("a") }, request);
    expect(r).toMatchObject({ ok: true, reference: null, referenceIssue: "gateway_rejected" });
    expect(lastPayment()).toMatchObject({ status: "FAILED", failureCode: "gateway_rejected:limit_exceeded", reference: null });
    expect(balance(PROJECT)).toBe(10_000n);
    // O comercial gera a referência mais tarde, no mesmo pedido.
    if (!r.ok) throw new Error(r.code);
    const again = await issueNewReference(w.deps, finance, { requestId: r.requestId, idempotencyKey: key("b") }, request);
    expect(again).toMatchObject({ ok: true, outcome: "issued", reference: { entity: FAKE_ENTITY } });
    expect(w.store.ledger).toHaveLength(1);
  });

  it("dois pedidos iguais ao mesmo tempo: a recusa do identificador repetido não fecha o pagamento, fica a referência", async () => {
    // O primeiro pedido criou a cobrança; o segundo, igual e em paralelo, ainda vê o pagamento iniciado.
    w.gateway.loseNextCreateAnswer();
    await createPaymentRequest(w.deps, finance, { clientId: CLIENT, projectId: PROJECT, description: "Vídeo do evento", amount: "100", idempotencyKey: key("a") }, request);
    const stale = await w.store.findWatch({ paymentId: lastPayment().id });
    if (stale === null) throw new Error("sem pagamento");
    expect(stale.status).toBe("INITIATED");
    const charge = await requestCharge(w.deps, stale, { consultFirst: false });
    expect(charge).toEqual({ status: "PENDING", reference: { entity: FAKE_ENTITY, reference: fakeReferenceFor(stale.merchantRef), expiresAt: new Date(START + 24 * HOUR) }, issue: null });
    expect(lastPayment()).toMatchObject({ status: "PENDING", failureCode: null });
    expect(w.gateway.size).toBe(1);
  });

  it("um pagamento só se fecha no estado em que foi visto: quem decidiu com dados velhos não muda nada", async () => {
    w.gateway.loseNextCreateAnswer();
    await createPaymentRequest(w.deps, finance, { clientId: CLIENT, projectId: PROJECT, description: "Vídeo do evento", amount: "100", idempotencyKey: key("a") }, request);
    const stale = await w.store.findWatch({ paymentId: lastPayment().id });
    if (stale === null) throw new Error("sem pagamento");
    await reconcileAwaitingPayments(w.deps);
    expect(lastPayment().status).toBe("PENDING");
    expect(await w.store.closePayment(stale, "FAILED", { code: "charge_not_created", rawStatus: null })).toEqual({ applied: false, status: "PENDING" });
    expect(lastPayment()).toMatchObject({ status: "PENDING", failureCode: null });
  });

  it("o gateway em baixo: o pedido fica criado, o pagamento fica iniciado e é retomado com o mesmo identificador", async () => {
    w.gateway.setDown(true);
    const r = await createPaymentRequest(w.deps, finance, { clientId: CLIENT, projectId: PROJECT, description: "Vídeo do evento", amount: "100", idempotencyKey: key("a") }, request);
    expect(r).toMatchObject({ ok: true, reference: null, referenceIssue: "gateway_unconfirmed" });
    const stuck = lastPayment();
    expect(stuck.status).toBe("INITIATED");
    if (!r.ok) throw new Error(r.code);

    // Ainda em baixo: nada muda.
    expect(await issueNewReference(w.deps, finance, { requestId: r.requestId, idempotencyKey: key("b") }, request)).toMatchObject({ ok: true, outcome: "no_reference", referenceIssue: "gateway_unconfirmed" });
    expect(payments()).toHaveLength(1);

    w.gateway.setDown(false);
    const resumed = await issueNewReference(w.deps, finance, { requestId: r.requestId, idempotencyKey: key("c") }, request);
    expect(resumed).toMatchObject({ ok: true, outcome: "issued", reference: { entity: FAKE_ENTITY } });
    expect(payments()).toHaveLength(1);
    expect(lastPayment()).toMatchObject({ id: stuck.id, status: "PENDING", merchantRef: stuck.merchantRef });
    expect(w.gateway.size).toBe(1);
  });

  it("a resposta do gateway perde-se: a verificação encontra a cobrança e guarda a referência, sem segunda cobrança", async () => {
    w.gateway.loseNextCreateAnswer();
    const r = await createPaymentRequest(w.deps, finance, { clientId: CLIENT, description: "Vídeo do evento", amount: "100", idempotencyKey: key("a") }, request);
    expect(r).toMatchObject({ ok: true, reference: null, referenceIssue: "gateway_unconfirmed" });
    expect(lastPayment().status).toBe("INITIATED");
    expect(await reconcileAwaitingPayments(w.deps)).toMatchObject({ checked: 1, captured: 0, errors: 0 });
    expect(lastPayment()).toMatchObject({ status: "PENDING", reference: { entity: FAKE_ENTITY, reference: fakeReferenceFor(lastPayment().merchantRef) } });
    expect(w.gateway.calls.createCharge).toBe(1);
  });
});

describe("pedido repetido (Idempotency-Key, CLAUDE.md regra 5)", () => {
  const input = { clientId: CLIENT, projectId: PROJECT, description: "Vídeo do evento", amount: "100", idempotencyKey: key("a") };

  it("a mesma chave com os mesmos dados devolve o mesmo pedido: nem segundo pedido, nem segunda dívida, nem segunda cobrança", async () => {
    const first = await createPaymentRequest(w.deps, finance, input, request);
    const second = await createPaymentRequest(w.deps, finance, input, request);
    if (!first.ok || !second.ok) throw new Error("esperava ok");
    expect(second).toMatchObject({ requestId: first.requestId, replayed: true, link: null, reference: first.reference, referenceIssue: null });
    expect(w.store.requests.size).toBe(1);
    expect(w.store.ledger).toHaveLength(1);
    expect(payments()).toHaveLength(1);
    expect(w.gateway.calls.createCharge).toBe(1);
  });

  it("a mesma chave com outros dados é recusada", async () => {
    await createPaymentRequest(w.deps, finance, input, request);
    expect(await createPaymentRequest(w.deps, finance, { ...input, amount: "200" }, request)).toMatchObject({ ok: false, code: "conflict" });
    expect(w.store.requests.size).toBe(1);
    expect(balance(PROJECT)).toBe(10_000n);
  });

  it("repetido depois de a resposta se perder: consulta o gateway primeiro e não cobra duas vezes", async () => {
    w.gateway.loseNextCreateAnswer();
    await createPaymentRequest(w.deps, finance, input, request);
    const second = await createPaymentRequest(w.deps, finance, input, request);
    expect(second).toMatchObject({ ok: true, replayed: true, reference: { reference: fakeReferenceFor(lastPayment().merchantRef) }, referenceIssue: null });
    expect(w.gateway.calls.createCharge).toBe(1);
    expect(w.gateway.size).toBe(1);
    expect(payments()).toHaveLength(1);
  });
});

describe("verificador único (CLAUDE.md regra 3, ADR-046 §3)", () => {
  it("o gateway confirma o pagamento com o montante guardado: confirmado, crédito, pedido pago e evento", async () => {
    const { requestId, payment } = await newRequest();
    w.gateway.pay(payment.merchantRef);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "checked", status: "CAPTURED", changed: true, alert: null });
    expect(payment).toMatchObject({ status: "CAPTURED", capturedAt: new Date(START) });
    expect(w.store.requests.get(requestId)).toMatchObject({ status: "PAID", paidAt: new Date(START) });
    expect(w.store.ledger.map((e) => [e.entryType, e.direction, e.amountMinor])).toEqual([["PAYMENT_REQUESTED", "DEBIT", 2_500_000n], ["PAYMENT_RECEIVED", "CREDIT", 2_500_000n]]);
    expect(w.store.ledger[1]).toMatchObject({ paymentId: payment.id, paymentRequestId: requestId, projectId: PROJECT });
    expect(balance(PROJECT)).toBe(0n);
    expect(w.store.outbox).toEqual([{ eventType: "PaymentCaptured", paymentId: payment.id, requestId }]);
  });

  it("com comissão: fica no pagamento e no livro-razão, ligada ao pagamento e fora do saldo do projecto (ADR-046 §5)", async () => {
    const { requestId, payment } = await newRequest();
    w.gateway.pay(payment.merchantRef, undefined, 2_500n);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "checked", status: "CAPTURED", changed: true, alert: null });
    expect(payment.feeMinor).toBe(2_500n);
    expect(w.store.ledger.map((e) => [e.entryType, e.direction, e.amountMinor])).toEqual([
      ["PAYMENT_REQUESTED", "DEBIT", 2_500_000n], ["PAYMENT_RECEIVED", "CREDIT", 2_500_000n], ["FEE_CHARGED", "DEBIT", 2_500n],
    ]);
    expect(w.store.ledger[2]).toMatchObject({ paymentId: payment.id, paymentRequestId: requestId, projectId: null });
    // A comissão é da empresa: o cliente que pagou tudo fica com o saldo a zero e o download abre.
    expect(balance(PROJECT)).toBe(0n);
    // Repetir não lança a comissão outra vez.
    await verifyByMerchantRef(w.deps, payment.merchantRef);
    expect(w.store.ledger.filter((e) => e.entryType === "FEE_CHARGED")).toHaveLength(1);
  });

  it("sem comissão na resposta não há lançamento; uma comissão fora do intervalo não entra e alerta uma vez", async () => {
    const a = await newRequest("a");
    w.gateway.pay(a.payment.merchantRef);
    await verifyByMerchantRef(w.deps, a.payment.merchantRef);
    expect(a.payment.feeMinor).toBe(0n);
    expect(w.store.ledger.some((e) => e.entryType === "FEE_CHARGED")).toBe(false);

    const b = await newRequest("b");
    w.gateway.pay(b.payment.merchantRef, undefined, 2_500_001n);
    expect(await verifyByMerchantRef(w.deps, b.payment.merchantRef)).toEqual({ outcome: "checked", status: "CAPTURED", changed: true, alert: "FEE_OUT_OF_RANGE" });
    expect(b.payment.feeMinor).toBe(0n);
    expect(w.store.ledger.some((e) => e.entryType === "FEE_CHARGED")).toBe(false);
    await verifyByMerchantRef(w.deps, b.payment.merchantRef);
    expect(w.alerts).toEqual([{ kind: "FEE_OUT_OF_RANGE", paymentId: b.payment.id, merchantRef: b.payment.merchantRef }]);
  });

  it("quem chega segundo à confirmação (outra verificação já confirmou) não repete o alerta da comissão", async () => {
    const { payment } = await newRequest();
    w.gateway.pay(payment.merchantRef, undefined, 2_500_001n);
    // Entre a leitura e a gravação, outra verificação confirmou: a gravação desta não muda nada.
    const store = Object.assign(Object.create(w.store) as typeof w.store, {
      capturePayment: async () => ({ applied: false, status: "CAPTURED" as const, requestStatus: "PAID" as const, alert: null }),
    });
    expect(await verifyByMerchantRef({ ...w.deps, store }, payment.merchantRef)).toEqual({ outcome: "checked", status: "CAPTURED", changed: false, alert: null });
    expect(w.alerts).toEqual([]);
  });

  it("um aviso repetido não duplica nada", async () => {
    const { payment } = await newRequest();
    w.gateway.pay(payment.merchantRef);
    await verifyByMerchantRef(w.deps, payment.merchantRef);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "checked", status: "CAPTURED", changed: false, alert: null });
    expect(w.store.ledger).toHaveLength(2);
    expect(w.store.outbox).toHaveLength(1);
    expect(w.alerts).toHaveLength(0);
  });

  it("um aviso forjado não confirma: sem pagamento no gateway, nada muda", async () => {
    const { requestId, payment } = await newRequest();
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "checked", status: "PENDING", changed: false, alert: null });
    expect(payment.status).toBe("PENDING");
    expect(w.store.requests.get(requestId)?.status).toBe("OPEN");
    expect(w.store.ledger).toHaveLength(1);
  });

  it("um identificador de outro sistema é ignorado sem consultar o gateway; um desconhecido não é encontrado", async () => {
    await newRequest();
    const calls = w.gateway.calls.getCharge;
    expect(await verifyByMerchantRef(w.deps, "VN0123456789ABC")).toEqual({ outcome: "ignored" });
    expect(await verifyByMerchantRef(w.deps, "qualquer coisa")).toEqual({ outcome: "ignored" });
    expect(await verifyByMerchantRef(w.deps, "VD0000000000000")).toEqual({ outcome: "not_found" });
    expect(w.gateway.calls.getCharge).toBe(calls);
  });

  it("pago com outro montante: não confirma e alerta", async () => {
    const { requestId, payment } = await newRequest();
    w.gateway.pay(payment.merchantRef, 2_499_999n);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "checked", status: "PENDING", changed: false, alert: "AMOUNT_MISMATCH" });
    expect(payment.status).toBe("PENDING");
    expect(w.store.requests.get(requestId)?.status).toBe("OPEN");
    expect(balance(PROJECT)).toBe(2_500_000n);
    expect(w.alerts).toEqual([{ kind: "AMOUNT_MISMATCH", paymentId: payment.id, merchantRef: payment.merchantRef }]);
  });

  it("um estado que o site não conhece não muda nada e alerta", async () => {
    const { payment } = await newRequest();
    w.gateway.setUnknownStatus(payment.merchantRef, "Reversed");
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toMatchObject({ status: "PENDING", changed: false, alert: "UNKNOWN_STATUS" });
    expect(w.store.ledger).toHaveLength(1);
  });

  it("o gateway devolve a cobrança de outro identificador: não muda nada e alerta", async () => {
    const { payment } = await newRequest();
    const other = (await newRequest("b")).payment;
    w.gateway.pay(other.merchantRef);
    const swapped = { ...w.deps, gateway: { createCharge: w.gateway.createCharge.bind(w.gateway), getCharge: async () => w.gateway.getCharge(other.merchantRef) } };
    expect(await verifyByMerchantRef(swapped, payment.merchantRef)).toMatchObject({ status: "PENDING", changed: false, alert: "REFERENCE_MISMATCH" });
    expect(payment.status).toBe("PENDING");
  });

  it("o gateway diz que falhou: o pagamento falha; o pedido e a dívida ficam (D11)", async () => {
    const { requestId, payment } = await newRequest();
    w.gateway.fail(payment.merchantRef);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "checked", status: "FAILED", changed: true, alert: null });
    expect(payment).toMatchObject({ status: "FAILED", failureCode: "gateway_failed" });
    expect(w.store.requests.get(requestId)?.status).toBe("OPEN");
    expect(balance(PROJECT)).toBe(2_500_000n);
  });

  it("a referência só expira depois da tolerância; o pedido não expira", async () => {
    const { requestId, payment } = await newRequest();
    advance(24 * HOUR + EXPIRY_GRACE_MS - 1);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toMatchObject({ status: "PENDING", changed: false });
    advance(1);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "checked", status: "EXPIRED", changed: true, alert: null });
    expect(payment.failureCode).toBe("reference_expired");
    expect(w.store.requests.get(requestId)?.status).toBe("OPEN");
    expect(balance(PROJECT)).toBe(2_500_000n);
  });

  it("um pagamento feito no último minuto ainda é confirmado dentro da tolerância", async () => {
    const { requestId, payment } = await newRequest();
    advance(24 * HOUR + 60_000);
    w.gateway.pay(payment.merchantRef);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toMatchObject({ status: "CAPTURED", changed: true });
    expect(w.store.requests.get(requestId)?.status).toBe("PAID");
  });

  it("o gateway em baixo não muda nada", async () => {
    const { payment } = await newRequest();
    w.gateway.setDown(true);
    advance(48 * HOUR);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "gateway_unavailable", status: "PENDING" });
    expect(payment.status).toBe("PENDING");
  });

  it("um pagamento iniciado sem cobrança no gateway falha depois da tolerância, e não antes", async () => {
    w.gateway.setDown(true);
    const { payment } = await newRequest();
    w.gateway.setDown(false);
    advance(INITIATED_GRACE_MS - 1);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toMatchObject({ status: "INITIATED", changed: false, alert: null });
    advance(1);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "checked", status: "FAILED", changed: true, alert: null });
    expect(payment.failureCode).toBe("charge_not_created");
    expect(w.gateway.calls.createCharge).toBe(1);
  });

  it("uma cobrança que desaparece do gateway não falha o pagamento: alerta", async () => {
    const { payment } = await newRequest();
    w.gateway.forget(payment.merchantRef);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toMatchObject({ status: "PENDING", changed: false, alert: "CHARGE_MISSING" });
  });

  it("uma referência de outro montante nunca é guardada: o pagamento falha e alerta", async () => {
    w.gateway.loseNextCreateAnswer();
    const { payment } = await newRequest();
    const wrong = { ...w.deps, gateway: { createCharge: w.gateway.createCharge.bind(w.gateway), getCharge: async (ref: string) => {
      const found = await w.gateway.getCharge(ref);
      return found.outcome === "found" ? { outcome: "found" as const, charge: { ...found.charge, amountMinor: 250_000n } } : found;
    } } };
    expect(await verifyByMerchantRef(wrong, payment.merchantRef)).toEqual({ outcome: "checked", status: "FAILED", changed: true, alert: "AMOUNT_MISMATCH" });
    expect(payment).toMatchObject({ status: "FAILED", failureCode: "amount_mismatch", reference: null });
  });

  it("pago com outro montante antes de termos a referência: não se guarda a referência nem se confirma; alerta", async () => {
    w.gateway.loseNextCreateAnswer();
    const { requestId, payment } = await newRequest();
    w.gateway.pay(payment.merchantRef, 1n);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "checked", status: "INITIATED", changed: false, alert: "AMOUNT_MISMATCH" });
    expect(payment).toMatchObject({ status: "INITIATED", reference: null });
    expect(w.store.requests.get(requestId)?.status).toBe("OPEN");
    expect(w.store.ledger).toHaveLength(1);
  });

  it("um pagamento que já fechámos e aparece pago não reabre: alerta", async () => {
    const { requestId, payment } = await newRequest();
    advance(24 * HOUR + EXPIRY_GRACE_MS);
    await verifyByMerchantRef(w.deps, payment.merchantRef);
    expect(payment.status).toBe("EXPIRED");
    w.gateway.pay(payment.merchantRef);
    expect(await verifyByMerchantRef(w.deps, payment.merchantRef)).toEqual({ outcome: "checked", status: "EXPIRED", changed: false, alert: "CAPTURED_AFTER_CLOSED" });
    expect(w.store.requests.get(requestId)?.status).toBe("OPEN");
    expect(w.store.ledger).toHaveLength(1);
  });
});

describe("cancelar um pedido (D11)", () => {
  it("com motivo: o pedido fica cancelado, entra o estorno e a dívida desaparece", async () => {
    const { requestId } = await newRequest();
    expect(await cancelPaymentRequest(w.deps, owner, { requestId, reason: "  Cliente desistiu\tdo serviço " }, request)).toEqual({ ok: true });
    expect(w.store.requests.get(requestId)).toMatchObject({ status: "CANCELLED", cancelledById: owner.userId, cancelReason: "Cliente desistiu do serviço", cancelledAt: new Date(START) });
    expect(w.store.ledger).toHaveLength(2);
    expect(w.store.ledger[1]).toMatchObject({ entryType: "ADJUSTMENT", direction: "CREDIT", amountMinor: 2_500_000n, reversalOfId: w.store.ledger[0]!.id, paymentRequestId: requestId, projectId: PROJECT });
    expect(balance(PROJECT)).toBe(0n);
    expect(w.store.audit.map((a) => a.action)).toEqual(["payment_request.created", "payment_request.cancelled"]);
  });

  it("sem motivo ou com motivo curto não cancela", async () => {
    const { requestId } = await newRequest();
    for (const reason of ["", "curto", "x".repeat(501)]) {
      expect(await cancelPaymentRequest(w.deps, owner, { requestId, reason }, request)).toMatchObject({ ok: false, code: "invalid", fieldErrors: { reason: expect.any(String) } });
    }
    expect(w.store.requests.get(requestId)?.status).toBe("OPEN");
    expect(w.store.ledger).toHaveLength(1);
  });

  it("um pedido pago ou já cancelado não se cancela; um de outra organização não existe", async () => {
    const paid = await newRequest("a");
    w.gateway.pay(paid.payment.merchantRef);
    await verifyByMerchantRef(w.deps, paid.payment.merchantRef);
    expect(await cancelPaymentRequest(w.deps, owner, { requestId: paid.requestId, reason: "Cliente desistiu do serviço" }, request)).toEqual({ ok: false, code: "not_open" });
    const open = await newRequest("b");
    await cancelPaymentRequest(w.deps, owner, { requestId: open.requestId, reason: "Cliente desistiu do serviço" }, request);
    expect(await cancelPaymentRequest(w.deps, owner, { requestId: open.requestId, reason: "Cliente desistiu do serviço" }, request)).toEqual({ ok: false, code: "not_open" });
    expect(await cancelPaymentRequest(w.deps, actor("OWNER", "org-2"), { requestId: paid.requestId, reason: "Cliente desistiu do serviço" }, request)).toEqual({ ok: false, code: "not_found" });
    expect(await cancelPaymentRequest(w.deps, owner, { requestId: "../outro", reason: "Cliente desistiu do serviço" }, request)).toEqual({ ok: false, code: "not_found" });
    // Débito e crédito do pedido pago; débito e estorno do cancelado. Nenhuma recusa escreveu no livro-razão.
    expect(w.store.ledger.map((e) => e.entryType)).toEqual(["PAYMENT_REQUESTED", "PAYMENT_RECEIVED", "PAYMENT_REQUESTED", "ADJUSTMENT"]);
  });

  it("a referência de um pedido cancelado ainda pode ser paga no banco: o dinheiro fica registado como crédito e alerta", async () => {
    const { requestId, payment } = await newRequest();
    await cancelPaymentRequest(w.deps, owner, { requestId, reason: "Cliente desistiu do serviço" }, request);
    expect(payment.status).toBe("PENDING");
    w.gateway.pay(payment.merchantRef);
    expect(await reconcileAwaitingPayments(w.deps)).toMatchObject({ checked: 1, captured: 1, alerts: 1 });
    expect(payment.status).toBe("CAPTURED");
    expect(w.store.requests.get(requestId)?.status).toBe("CANCELLED");
    expect(balance(PROJECT)).toBe(-2_500_000n);
    expect(w.alerts).toEqual([{ kind: "PAID_AFTER_CANCEL", paymentId: payment.id, merchantRef: payment.merchantRef }]);
  });
});

describe("outra referência no mesmo pedido (D11)", () => {
  it("com a referência ainda válida não se gera outra: devolve a que existe", async () => {
    const { requestId, payment } = await newRequest();
    const r = await issueNewReference(w.deps, finance, { requestId, idempotencyKey: key("b") }, request);
    expect(r).toEqual({ ok: true, outcome: "reference_active", reference: payment.reference, referenceIssue: null });
    expect(payments()).toHaveLength(1);
    expect(w.gateway.calls.createCharge).toBe(1);
  });

  it("com a referência expirada: verifica primeiro, fecha a antiga e gera outra, sem nova dívida", async () => {
    const { requestId, payment } = await newRequest();
    advance(24 * HOUR + EXPIRY_GRACE_MS);
    const r = await issueNewReference(w.deps, finance, { requestId, idempotencyKey: key("b") }, request);
    expect(r).toMatchObject({ ok: true, outcome: "issued", reference: { entity: FAKE_ENTITY, reference: fakeReferenceFor(lastPayment().merchantRef), expiresAt: new Date(w.now + 24 * HOUR) }, referenceIssue: null });
    expect(payment.status).toBe("EXPIRED");
    expect(payments()).toHaveLength(2);
    expect(lastPayment()).toMatchObject({ status: "PENDING", amountMinor: 2_500_000n });
    expect(lastPayment().merchantRef).not.toBe(payment.merchantRef);
    expect(w.store.ledger).toHaveLength(1);
    expect(balance(PROJECT)).toBe(2_500_000n);
    expect(w.store.requests.get(requestId)?.status).toBe("OPEN");
  });

  it("se o cliente pagou entretanto, a verificação confirma e não se gera outra referência", async () => {
    const { requestId, payment } = await newRequest();
    advance(24 * HOUR + EXPIRY_GRACE_MS);
    w.gateway.pay(payment.merchantRef);
    expect(await issueNewReference(w.deps, finance, { requestId, idempotencyKey: key("b") }, request)).toEqual({ ok: true, outcome: "already_paid", reference: null, referenceIssue: null });
    expect(w.store.requests.get(requestId)?.status).toBe("PAID");
    expect(payments()).toHaveLength(1);
    expect(w.gateway.calls.createCharge).toBe(1);
  });

  it("repetir o pedido com a mesma chave não cria um terceiro pagamento", async () => {
    const { requestId } = await newRequest();
    advance(24 * HOUR + EXPIRY_GRACE_MS);
    const first = await issueNewReference(w.deps, finance, { requestId, idempotencyKey: key("b") }, request);
    const second = await issueNewReference(w.deps, finance, { requestId, idempotencyKey: key("b") }, request);
    expect(second).toMatchObject({ ok: true, outcome: "reference_active", reference: first.ok ? first.reference : null });
    expect(payments()).toHaveLength(2);
    expect(w.gateway.calls.createCharge).toBe(2);
  });

  it("num pedido pago ou cancelado não há referência nova; sem chave também não", async () => {
    const paid = await newRequest("a");
    w.gateway.pay(paid.payment.merchantRef);
    await verifyByMerchantRef(w.deps, paid.payment.merchantRef);
    expect(await issueNewReference(w.deps, finance, { requestId: paid.requestId, idempotencyKey: key("x") }, request)).toEqual({ ok: false, code: "not_open" });
    const cancelled = await newRequest("b");
    await cancelPaymentRequest(w.deps, owner, { requestId: cancelled.requestId, reason: "Cliente desistiu do serviço" }, request);
    expect(await issueNewReference(w.deps, finance, { requestId: cancelled.requestId, idempotencyKey: key("y") }, request)).toEqual({ ok: false, code: "not_open" });
    expect(await issueNewReference(w.deps, finance, { requestId: cancelled.requestId }, request)).toMatchObject({ ok: false, code: "invalid" });
    expect(await issueNewReference(w.deps, actor("OWNER", "org-2"), { requestId: paid.requestId, idempotencyKey: key("z") }, request)).toEqual({ ok: false, code: "not_found" });
    expect(payments()).toHaveLength(2);
  });
});

describe("ver no backoffice", () => {
  it("a lista é da organização, com filtro por estado e por cliente; a ficha diz o que se pode fazer", async () => {
    const a = await newRequest("a");
    const b = await newRequest("b", { clientId: OTHER_CLIENT, projectId: OTHER_PROJECT });
    await cancelPaymentRequest(w.deps, owner, { requestId: b.requestId, reason: "Cliente desistiu do serviço" }, request);
    const all = await listPaymentRequests(w.deps, finance, {});
    if (!all.ok) throw new Error(all.code);
    expect(all.rows.map((r) => [r.id, r.status, r.clientName, r.projectCode])).toEqual([[b.requestId, "CANCELLED", "Rui Costa", "VD-2026-002"], [a.requestId, "OPEN", "Ana Maria Ferreira", "VD-2026-001"]]);
    expect(await listPaymentRequests(w.deps, finance, { status: "OPEN" })).toMatchObject({ rows: [{ id: a.requestId }] });
    expect(await listPaymentRequests(w.deps, finance, { status: "INVENTADO", clientId: OTHER_CLIENT })).toMatchObject({ rows: [{ id: b.requestId }] });
    expect(await listPaymentRequests(w.deps, actor("OWNER", "org-2"), {})).toEqual({ ok: true, rows: [] });

    const open = await readPaymentRequest(w.deps, finance, a.requestId);
    expect(open).toMatchObject({ ok: true, request: { status: "OPEN", referenceState: "active", canCancel: true, canIssueNewReference: false, payments: [{ status: "PENDING", reference: { entity: FAKE_ENTITY } }] } });
    advance(24 * HOUR);
    expect(await readPaymentRequest(w.deps, finance, a.requestId)).toMatchObject({ request: { referenceState: "expired" } });
    expect(await readPaymentRequest(w.deps, finance, b.requestId)).toMatchObject({ request: { status: "CANCELLED", canCancel: false, canIssueNewReference: false, cancelReason: "Cliente desistiu do serviço" } });
    expect(await readPaymentRequest(w.deps, actor("OWNER", "org-2"), a.requestId)).toEqual({ ok: false, code: "not_found" });
    expect(await readPaymentRequest(w.deps, finance, "../x")).toEqual({ ok: false, code: "not_found" });
  });
});

describe("página pública /pagar/<código>", () => {
  it("mostra só o primeiro nome, a descrição, o montante e os dados para pagar", async () => {
    const { code, payment } = await newRequest();
    const r = await viewPublicRequest(w.deps, code, "41.0.0.1");
    if (!r.ok) throw new Error(r.code);
    expect(r.view).toEqual({
      firstName: "Ana", description: "Sessão de fotos no estúdio", amountMinor: 2_500_000n, currency: "AOA", state: "open", referenceState: "active",
      reference: payment.reference,
    });
  });

  it("um código mal formado nem chega à base; um desconhecido não existe", async () => {
    await newRequest();
    let lookups = 0;
    const counting = { ...w.deps, store: Object.assign(Object.create(w.store) as MemoryPaymentsStore, { publicView: async (hash: string) => (lookups += 1, w.store.publicView(hash)) }) };
    for (const bad of ["", "curto", "../../etc/passwd", "a".repeat(65), "com espaço no meio 1234"]) {
      expect(await viewPublicRequest(counting, bad, "41.0.0.1"), bad).toEqual({ ok: false, code: "not_found" });
    }
    expect(lookups).toBe(0);
    expect(await viewPublicRequest(counting, "PayCode_99999999999999", "41.0.0.1")).toEqual({ ok: false, code: "not_found" });
    expect(lookups).toBe(1);
  });

  it("limite por endereço IP", async () => {
    const { code } = await newRequest();
    for (let i = 0; i < 60; i += 1) expect((await viewPublicRequest(w.deps, code, "41.0.0.9")).ok).toBe(true);
    expect(await viewPublicRequest(w.deps, code, "41.0.0.9")).toMatchObject({ ok: false, code: "rate_limited" });
    expect((await viewPublicRequest(w.deps, code, "41.0.0.10")).ok).toBe(true);
  });

  it("a referência expirada, o pedido pago e o pedido cancelado não mostram dados para pagar", async () => {
    const expired = await newRequest("a");
    const paid = await newRequest("b");
    const cancelled = await newRequest("c");
    w.gateway.pay(paid.payment.merchantRef);
    await verifyByMerchantRef(w.deps, paid.payment.merchantRef);
    await cancelPaymentRequest(w.deps, owner, { requestId: cancelled.requestId, reason: "Cliente desistiu do serviço" }, request);
    expect(await viewPublicRequest(w.deps, paid.code, null)).toMatchObject({ view: { state: "paid", referenceState: "none", reference: null } });
    expect(await viewPublicRequest(w.deps, cancelled.code, null)).toMatchObject({ view: { state: "cancelled", referenceState: "none", reference: null } });
    advance(24 * HOUR);
    expect(await viewPublicRequest(w.deps, expired.code, null)).toMatchObject({ view: { state: "open", referenceState: "expired", reference: null } });
  });

  it("o estado chama o verificador, que consulta o gateway no máximo uma vez de 10 em 10 segundos por pagamento", async () => {
    const { code, payment } = await newRequest();
    const calls = w.gateway.calls.getCharge;
    expect(await publicRequestStatus(w.deps, code, "41.0.0.1")).toEqual({ ok: true, state: "open", referenceState: "active" });
    advance(5_000);
    w.gateway.pay(payment.merchantRef);
    expect(await publicRequestStatus(w.deps, code, "41.0.0.2")).toEqual({ ok: true, state: "open", referenceState: "active" });
    expect(w.gateway.calls.getCharge).toBe(calls + 1);
    advance(5_000);
    expect(await publicRequestStatus(w.deps, code, "41.0.0.1")).toEqual({ ok: true, state: "paid", referenceState: "none" });
    expect(w.gateway.calls.getCharge).toBe(calls + 2);
    // Pago: a página deixa de fazer consultas ao gateway.
    advance(60_000);
    await publicRequestStatus(w.deps, code, "41.0.0.1");
    expect(w.gateway.calls.getCharge).toBe(calls + 2);
  });

  it("o estado de um código que não existe não diz nada nem consulta o gateway", async () => {
    await newRequest();
    const calls = w.gateway.calls.getCharge;
    expect(await publicRequestStatus(w.deps, "PayCode_99999999999999", "41.0.0.1")).toEqual({ ok: false, code: "not_found" });
    expect(w.gateway.calls.getCharge).toBe(calls);
  });
});

describe("tarefa de reconciliação (sem webhook, ADR-046 §3)", () => {
  it("confirma, falha e expira o que estiver por confirmar; o que já fechou não volta a ser consultado", async () => {
    const paid = await newRequest("a");
    const failed = await newRequest("b");
    const waiting = await newRequest("c");
    w.gateway.pay(paid.payment.merchantRef);
    w.gateway.fail(failed.payment.merchantRef);
    expect(await reconcileAwaitingPayments(w.deps)).toEqual({ checked: 3, captured: 1, failed: 1, expired: 0, alerts: 0, unavailable: 0, errors: 0, stoppedEarly: false });
    expect([paid.payment.status, failed.payment.status, waiting.payment.status]).toEqual(["CAPTURED", "FAILED", "PENDING"]);
    const calls = w.gateway.calls.getCharge;
    advance(24 * HOUR + EXPIRY_GRACE_MS);
    expect(await reconcileAwaitingPayments(w.deps)).toMatchObject({ checked: 1, expired: 1 });
    expect(w.gateway.calls.getCharge).toBe(calls + 1);
    expect(await reconcileAwaitingPayments(w.deps)).toMatchObject({ checked: 0 });
  });

  it("o erro de um pagamento não pára os outros", async () => {
    const first = await newRequest("a");
    const second = await newRequest("b");
    w.gateway.pay(second.payment.merchantRef);
    const broken = { ...w.deps, gateway: { createCharge: w.gateway.createCharge.bind(w.gateway), getCharge: async (ref: string) => {
      if (ref === first.payment.merchantRef) throw new Error("resposta que não se lê");
      return w.gateway.getCharge(ref);
    } } };
    expect(await reconcileAwaitingPayments(broken)).toMatchObject({ checked: 1, captured: 1, errors: 1 });
    expect(second.payment.status).toBe("CAPTURED");
  });

  it("com o gateway em baixo pára à terceira falha seguida e não muda nada", async () => {
    for (const name of ["a", "b", "c", "d", "e"]) await newRequest(name);
    w.gateway.setDown(true);
    const calls = w.gateway.calls.getCharge;
    expect(await reconcileAwaitingPayments(w.deps)).toEqual({ checked: 0, captured: 0, failed: 0, expired: 0, alerts: 0, unavailable: 3, errors: 0, stoppedEarly: true });
    expect(w.gateway.calls.getCharge).toBe(calls + 3);
    expect(payments().every((p) => p.status === "PENDING")).toBe(true);
  });

  it("a verificação com limite é só a do gatilho público; a tarefa consulta sempre", async () => {
    const { payment } = await newRequest();
    const watch = await watchOf(payment);
    expect(await verifyPayment(w.deps, watch, { throttle: true })).toMatchObject({ outcome: "checked" });
    expect(await verifyPayment(w.deps, watch, { throttle: true })).toEqual({ outcome: "throttled", status: "PENDING" });
    expect(await verifyPayment(w.deps, watch, { throttle: false })).toMatchObject({ outcome: "checked" });
  });
});

describe("cash e TPA ao balcão (ADR-049)", () => {
  const paidInput = (name: string, extra: Record<string, unknown> = {}) => ({
    clientId: CLIENT, projectId: PROJECT, description: "Sessão de fotos no estúdio", amount: "4 000", idempotencyKey: key(name), method: "CASH", ...extra,
  });
  const audits = (action: string) => w.store.audit.filter((a) => a.action === action);

  it("só titular e Financeiro (payment:override); payment:request concedido sozinho não chega", async () => {
    expect(STAFF_ROLES.filter((r) => canOverridePayments(actor(r)))).toEqual(["OWNER", "FINANCE_MANAGER"]);
    const admin = actor("ADMIN", "org-1", ["payment:request", "payment:read"]);
    expect(await createPaidRequest(w.deps, admin, paidInput("x"), request)).toEqual({ ok: false, code: "forbidden" });
    const { requestId } = await newRequest();
    expect(await recordManualPayment(w.deps, admin, { requestId, method: "CASH", idempotencyKey: key("m") }, request)).toEqual({ ok: false, code: "forbidden" });
    const adminView = await readPaymentRequest(w.deps, admin, requestId);
    expect(adminView.ok).toBe(true);
    expect(adminView.ok && adminView.request.canRecordManualPayment).toBe(false);
    for (const who of STAFF_ROLES.filter((r) => !["OWNER", "FINANCE_MANAGER"].includes(r))) {
      expect((await createPaidRequest(w.deps, actor(who), paidInput(`r-${who}`), request)).ok).toBe(false);
    }
    expect(w.store.payments.size).toBe(1);
  });

  it("novo pedido em cash: nasce pago, com débito e crédito, sem pedir nada ao gateway", async () => {
    const r = await createPaidRequest(w.deps, finance, paidInput("cash"), request);
    expect(r).toMatchObject({ ok: true, replayed: false, method: "CASH" });
    if (!r.ok) return;
    const view = await readPaymentRequest(w.deps, finance, r.requestId);
    expect(view.ok && view.request.status).toBe("PAID");
    expect(view.ok && view.request.payments.map((p) => [p.status, p.method, p.slip, p.confirmedByName])).toEqual([["CAPTURED", "CASH", null, finance.userId]]);
    expect(view.ok && view.request.canRecordManualPayment).toBe(false);
    expect(balance(PROJECT)).toBe(0n);
    expect(w.gateway.calls.createCharge).toBe(0);
    expect(audits("payment.manual_confirmed")).toHaveLength(1);
    expect(audits("payment.manual_confirmed")[0]!.actorId).toBe(finance.userId);
    expect(w.store.outbox.map((e) => e.eventType)).toEqual(["PaymentCaptured"]);
  });

  it("TPA: o talão é obrigatório e fica normalizado; o mesmo talão não entra duas vezes", async () => {
    const missing = await createPaidRequest(w.deps, owner, paidInput("t0", { method: "POS_TERMINAL", slip: " " }), request);
    expect(missing.ok === false && missing.code === "invalid" && Object.keys(missing.fieldErrors)).toEqual(["slip"]);
    const bad = await createPaidRequest(w.deps, owner, paidInput("t1", { method: "POS_TERMINAL", slip: "12;drop" }), request);
    expect(bad.ok === false && bad.code).toBe("invalid");

    const ok = await createPaidRequest(w.deps, owner, paidInput("t2", { method: "POS_TERMINAL", slip: " ab 12-3 " }), request);
    expect(ok).toMatchObject({ ok: true, method: "POS_TERMINAL" });
    expect(lastPayment()).toMatchObject({ status: "CAPTURED", method: "POS_TERMINAL", providerRef: "AB12-3", confirmedById: owner.userId });
    expect(audits("payment.manual_confirmed")[0]!.slip).toBe("AB12-3");

    const again = await createPaidRequest(w.deps, owner, paidInput("t3", { method: "POS_TERMINAL", slip: "AB12-3" }), request);
    expect(again).toMatchObject({ ok: false, code: "conflict" });
    expect(w.store.requests.size).toBe(1);
  });

  it("no cash, o talão escrito por engano não fica; forma desconhecida é recusada", async () => {
    await createPaidRequest(w.deps, finance, paidInput("c", { slip: "999" }), request);
    expect(lastPayment().providerRef).toBeNull();
    const r = await createPaidRequest(w.deps, finance, paidInput("d", { method: "APPYPAY" }), request);
    expect(r.ok === false && r.code === "invalid" && Object.keys(r.fieldErrors)).toEqual(["method"]);
  });

  it("os erros do pedido e da forma aparecem juntos", async () => {
    const r = await createPaidRequest(w.deps, finance, paidInput("e", { amount: "0", method: "POS_TERMINAL", slip: "" }), request);
    expect(r.ok === false && r.code === "invalid" && Object.keys(r.fieldErrors).sort()).toEqual(["amount", "slip"]);
  });

  it("repetir o envio devolve o mesmo pedido; a mesma chave com outra forma é recusada (CLAUDE.md regra 5)", async () => {
    const first = await createPaidRequest(w.deps, finance, paidInput("rep"), request);
    const second = await createPaidRequest(w.deps, finance, paidInput("rep"), request);
    expect(second).toMatchObject({ ok: true, replayed: true, requestId: first.ok ? first.requestId : "" });
    expect(await createPaidRequest(w.deps, finance, paidInput("rep", { method: "POS_TERMINAL", slip: "123" }), request)).toMatchObject({ ok: false, code: "conflict" });
    expect(w.store.payments.size).toBe(1);
  });

  it("pedido por referência pago ao balcão: fica pago; a referência fica até expirar e, se for paga, entra com alerta", async () => {
    const { requestId, payment } = await newRequest();
    expect(payment.status).toBe("PENDING");
    const view = await readPaymentRequest(w.deps, finance, requestId);
    expect(view.ok && view.request.canRecordManualPayment).toBe(true);

    const r = await recordManualPayment(w.deps, finance, { requestId, method: "POS_TERMINAL", slip: "000451", idempotencyKey: key("balcao") }, request);
    expect(r).toEqual({ ok: true, replayed: false, method: "POS_TERMINAL" });
    expect(w.store.requests.get(requestId)!.status).toBe("PAID");
    expect(payment.status).toBe("PENDING");
    expect(balance(PROJECT)).toBe(0n);
    expect(await recordManualPayment(w.deps, finance, { requestId, method: "POS_TERMINAL", slip: "000451", idempotencyKey: key("balcao") }, request))
      .toEqual({ ok: true, replayed: true, method: "POS_TERMINAL" });

    w.gateway.pay(payment.merchantRef);
    await verifyPayment(w.deps, await watchOf(payment), { throttle: false });
    expect(payment.status).toBe("CAPTURED");
    expect(w.alerts.map((a) => a.kind)).toEqual(["PAID_TWICE"]);
  });

  it("só num pedido por pagar; o pedido tem de existir; a chave de outro pedido é recusada", async () => {
    const a = await newRequest("a");
    const b = await newRequest("b", { clientId: OTHER_CLIENT, projectId: OTHER_PROJECT });
    expect(await recordManualPayment(w.deps, finance, { requestId: "request-nao-existe", method: "CASH", idempotencyKey: key("n") }, request)).toEqual({ ok: false, code: "not_found" });
    expect(await recordManualPayment(w.deps, finance, { requestId: "x", method: "CASH", idempotencyKey: key("n") }, request)).toEqual({ ok: false, code: "not_found" });
    expect(await recordManualPayment(w.deps, finance, { requestId: a.requestId, method: "CASH", idempotencyKey: "curta" }, request)).toMatchObject({ ok: false, code: "invalid" });
    await recordManualPayment(w.deps, finance, { requestId: a.requestId, method: "CASH", idempotencyKey: key("k") }, request);
    expect(await recordManualPayment(w.deps, finance, { requestId: b.requestId, method: "CASH", idempotencyKey: key("k") }, request)).toMatchObject({ ok: false, code: "conflict" });
    expect(await recordManualPayment(w.deps, finance, { requestId: a.requestId, method: "CASH", idempotencyKey: key("k2") }, request)).toEqual({ ok: false, code: "not_open" });
    await cancelPaymentRequest(w.deps, finance, { requestId: b.requestId, reason: "O cliente desistiu da sessão" }, request);
    expect(await recordManualPayment(w.deps, finance, { requestId: b.requestId, method: "CASH", idempotencyKey: key("k3") }, request)).toEqual({ ok: false, code: "not_open" });
  });

  it("respeita o limite de operações do backoffice", async () => {
    w.adminLimited = true;
    expect(await createPaidRequest(w.deps, finance, paidInput("lim"), request)).toMatchObject({ ok: false, code: "rate_limited" });
    expect(w.store.requests.size).toBe(0);
  });
});
