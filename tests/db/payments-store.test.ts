// Pagamentos por referência na base (ADR-046, Fase A, migrações 025, 026 e 027): os casos de uso da aplicação a correr
// contra o Postgres verdadeiro, com a store Prisma e o gateway falso. O que se prova aqui é o que a memória não
// prova: as guardas e os índices da base, a RLS, as consultas sem contexto e dois pedidos ao mesmo tempo.
//
// Corre numa base só dele: a tarefa de reconciliação percorre os pagamentos por confirmar de TODAS as
// organizações, e não pode mexer nos pagamentos de outros ficheiros de teste.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { PaymentAlertKind, PaymentsDeps, PaymentUnderWatch } from "@/application/billing/ports";
import { EXPIRY_GRACE_MS } from "@/domain/billing/payment-verification";
import { PAYMENT_STATUSES, canTransition } from "@/domain/billing/payment-state";
import type { Actor } from "@/domain/identity/authorization";
import { freshDatabase, id } from "./helpers";

type Requests = typeof import("@/application/billing/payment-requests");
type Verifier = typeof import("@/application/billing/verify-payment");
type FakeGateway = import("@/infra/payments/fake-gateway").FakePaymentGateway;
type Store = import("@/infra/payments/store").PrismaPaymentsStore;

interface Org { orgId: string; userId: string; clientId: string; projectId: string; otherClientId: string; otherProjectId: string }

const HOUR = 3_600_000;
const request = { ip: "10.9.0.1", userAgent: "vitest" };
const key = () => randomBytes(16).toString("hex");
const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const actorOf = (o: Org): Actor => ({ userId: o.userId, organizationId: o.orgId, role: "OWNER", grants: [] });

let fresh: Awaited<ReturnType<typeof freshDatabase>>;
let admin: pg.Client;
let app: pg.Client;
let A: Org;
let B: Org;
let requests: Requests;
let verifier: Verifier;
let gateway: FakeGateway;
let store: Store;
let deps: PaymentsDeps;
let fakeReferenceFor: (merchantRef: string) => string;
let offset = 0;
const alerts: { kind: PaymentAlertKind; paymentId: string }[] = [];

const rows = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => (await admin.query(sql, params)).rows as T[];

async function seedOrg(label: string, clientName: string): Promise<Org> {
  const o: Org = { orgId: "", userId: id(), clientId: id(), projectId: id(), otherClientId: id(), otherProjectId: id() };
  await admin.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, $2, $3, now())`, [o.userId, `Dona ${label}`, `dona-${o.userId}@exemplo.ao`]);
  o.orgId = (await admin.query(`SELECT app_create_organization($1, $2, $3) AS id`, [`Org ${label}`, `org-${label}-${o.userId.slice(0, 8)}`, o.userId])).rows[0].id as string;
  for (const [clientId, projectId, name, code] of [[o.clientId, o.projectId, clientName, `P-${label}-1`], [o.otherClientId, o.otherProjectId, "Grupo Kwanza, Lda", `P-${label}-2`]] as const) {
    await admin.query(`INSERT INTO "Client" (id, "organizationId", name, email, "updatedAt") VALUES ($1, $2, $3, $4, now())`, [clientId, o.orgId, name, `c-${clientId}@exemplo.ao`]);
    await admin.query(`INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, "updatedAt") VALUES ($1, $2, $3, $4, 'Projecto', 'AUDIOVISUAL_PRODUCTION', now())`, [projectId, o.orgId, clientId, code]);
  }
  return o;
}

interface PaymentRow { id: string; status: string; merchantRef: string; amountMinor: string; netMinor: string; capturedAt: Date | null; expiresAt: Date | null; failureCode: string | null; providerRef: string | null }
const paymentsOf = (requestId: string) =>
  rows<PaymentRow>(`SELECT id, status::text, "merchantRef", "amountMinor"::text, "netMinor"::text, "capturedAt", "expiresAt", "failureCode", "providerRef" FROM "Payment" WHERE "paymentRequestId" = $1 ORDER BY "initiatedAt", id`, [requestId]);
const lastPaymentOf = async (requestId: string): Promise<PaymentRow> => (await paymentsOf(requestId)).at(-1)!;
const requestOf = async (requestId: string) =>
  (await rows<{ status: string; codeHash: string; paidAt: Date | null; cancelledAt: Date | null; cancelledById: string | null; cancelReason: string | null }>(
    `SELECT status::text, "codeHash", "paidAt", "cancelledAt", "cancelledById", "cancelReason" FROM "PaymentRequest" WHERE id = $1`, [requestId]))[0]!;
const ledgerOf = (requestId: string) =>
  rows<{ entryType: string; direction: string; amountMinor: string; paymentId: string | null; reversalOfId: string | null; projectId: string | null }>(
    `SELECT "entryType"::text, direction::text, "amountMinor"::text, "paymentId", "reversalOfId", "projectId" FROM "LedgerEntry" WHERE "paymentRequestId" = $1 ORDER BY "recordedAt", id`, [requestId]);
const balanceOf = async (requestId: string): Promise<bigint> =>
  (await ledgerOf(requestId)).reduce((sum, e) => sum + (e.direction === "DEBIT" ? BigInt(e.amountMinor) : -BigInt(e.amountMinor)), 0n);
const auditOf = (entityId: string) =>
  rows<{ action: string; actorId: string | null; actorType: string; severity: string; after: Record<string, unknown> | null; reason: string | null; ip: string | null }>(
    `SELECT action, "actorId", "actorType"::text, severity::text, after, reason, ip FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at, id`, [entityId]);
const eventsOf = (paymentId: string) =>
  rows<{ eventType: string; organizationId: string; payload: Record<string, unknown> }>(`SELECT "eventType", "organizationId", payload FROM "DomainEvent" WHERE "aggregateId" = $1`, [paymentId]);

/** Cria um pedido de 25.000,00 Kz pelo caso de uso e devolve o que o teste precisa para o seguir. */
async function create(o: Org = A, input: { description?: string; amount?: string; projectId?: string | null; clientId?: string; idempotencyKey?: string } = {}) {
  const r = await requests.createPaymentRequest(deps, actorOf(o), {
    clientId: input.clientId ?? o.clientId, projectId: input.projectId === undefined ? o.projectId : input.projectId ?? "",
    description: input.description ?? "Sessão de fotografia no estúdio", amount: input.amount ?? "25.000", idempotencyKey: input.idempotencyKey ?? key(),
  }, request);
  if (!r.ok) throw new Error(`pedido não criado: ${r.code}`);
  const payment = await lastPaymentOf(r.requestId);
  return { ...r, code: r.link?.split("/pagar/")[1] ?? "", payment };
}

beforeAll(async () => {
  fresh = await freshDatabase();
  process.env.DATABASE_URL = fresh.appUrl;
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  admin = new pg.Client({ connectionString: fresh.ownerUrl, options: "-c TimeZone=UTC" });
  app = new pg.Client({ connectionString: fresh.appUrl, options: "-c TimeZone=UTC" });
  await admin.connect();
  await app.connect();
  A = await seedOrg("pa", "Ana Paula Domingos");
  B = await seedOrg("pb", "Bento Kiala");
  const [storeModule, codes, fake] = await Promise.all([import("@/infra/payments/store"), import("@/infra/payments/pay-codes"), import("@/infra/payments/fake-gateway")]);
  requests = await import("@/application/billing/payment-requests");
  verifier = await import("@/application/billing/verify-payment");
  fakeReferenceFor = fake.fakeReferenceFor;
  const clock = { now: () => new Date(Date.now() + offset) };
  gateway = new fake.FakePaymentGateway({ environment: "test", now: clock.now });
  store = new storeModule.PrismaPaymentsStore();
  const recorded = new storeModule.AuditPaymentAlerts();
  deps = {
    store, gateway, clock, codes: codes.payCodes,
    limiter: { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
    entropy: { bytes: (length) => randomBytes(length) },
    alerts: { raise: async (alert) => { alerts.push({ kind: alert.kind, paymentId: alert.paymentId }); await recorded.raise(alert); } },
    siteUrl: "https://versaodigitallda.com",
  };
});

afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  await app?.end();
  await admin?.end();
  await fresh?.drop();
});

beforeEach(() => {
  offset = 0;
  alerts.length = 0;
});

describe("criar um pedido (D2)", () => {
  it("grava o pedido, a dívida, o pagamento com a referência e a auditoria; o código do link não fica na base", async () => {
    const r = await create();
    expect(r).toMatchObject({ replayed: false, referenceIssue: null });
    expect(r.code).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(r.reference).toMatchObject({ entity: "00000", reference: fakeReferenceFor(r.payment.merchantRef) });

    const saved = await requestOf(r.requestId);
    expect(saved).toMatchObject({ status: "OPEN", codeHash: sha256(r.code), paidAt: null, cancelledAt: null });
    expect(r.payment).toMatchObject({ status: "PENDING", amountMinor: "2500000", netMinor: "0", capturedAt: null, failureCode: null });
    expect(r.payment.merchantRef).toMatch(/^[0-9A-Z]{15}$/);
    expect(r.payment.expiresAt?.getTime()).toBe(r.reference?.expiresAt.getTime());
    expect(await rows(`SELECT reference, "entityCode" FROM "EMISPaymentReference" WHERE "paymentId" = $1`, [r.payment.id]))
      .toEqual([{ reference: r.reference?.reference, entityCode: "00000" }]);
    expect(await ledgerOf(r.requestId)).toEqual([{ entryType: "PAYMENT_REQUESTED", direction: "DEBIT", amountMinor: "2500000", paymentId: null, reversalOfId: null, projectId: A.projectId }]);

    const audit = await auditOf(r.requestId);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "payment_request.created", actorId: A.userId, actorType: "USER", severity: "NOTICE", ip: "10.9.0.1" });
    expect(audit[0]?.after).toEqual({ clientId: A.clientId, projectId: A.projectId, amountMinor: "2500000", currency: "AOA", paymentId: r.payment.id, method: "REFERENCE" });
    // Guardar a referência também fica registado, pelo sistema e sem o número da referência.
    expect(await auditOf(r.payment.id)).toEqual([expect.objectContaining({
      action: "payment.reference_attached", actorId: null, actorType: "SYSTEM", severity: "INFO",
      after: { status: "PENDING", entity: "00000", expiresAt: r.reference?.expiresAt.toISOString() },
    })]);
    // O código só existe no link: nem na auditoria, nem em nenhuma coluna do pedido.
    const everything = JSON.stringify([audit, await rows(`SELECT * FROM "PaymentRequest" WHERE id = $1`, [r.requestId])]);
    expect(everything).not.toContain(r.code);
  });

  it("um cliente de outra organização, ou um projecto de outro cliente, não cria nada", async () => {
    const before = (await rows(`SELECT 1 FROM "PaymentRequest"`)).length;
    const foreignClient = await requests.createPaymentRequest(deps, actorOf(A), { clientId: B.clientId, description: "Vídeo do evento", amount: "100", idempotencyKey: key() }, request);
    expect(foreignClient).toMatchObject({ ok: false, code: "invalid", fieldErrors: { clientId: expect.any(String) } });
    const foreignProject = await requests.createPaymentRequest(deps, actorOf(A), { clientId: A.clientId, projectId: A.otherProjectId, description: "Vídeo do evento", amount: "100", idempotencyKey: key() }, request);
    expect(foreignProject).toMatchObject({ ok: false, code: "invalid", fieldErrors: { projectId: expect.any(String) } });
    expect(await rows(`SELECT 1 FROM "PaymentRequest"`)).toHaveLength(before);
  });

  it("repetido com a mesma chave devolve o mesmo pedido, sem link e sem segunda cobrança; com outros dados é recusado", async () => {
    const idempotencyKey = key();
    const first = await create(A, { idempotencyKey });
    const charges = gateway.calls.createCharge;
    const second = await create(A, { idempotencyKey });
    expect(second).toMatchObject({ requestId: first.requestId, replayed: true, link: null, reference: { reference: first.reference?.reference } });
    expect(gateway.calls.createCharge).toBe(charges);
    expect(await paymentsOf(first.requestId)).toHaveLength(1);
    expect(await ledgerOf(first.requestId)).toHaveLength(1);
    expect(await auditOf(first.requestId)).toHaveLength(1);

    const other = await requests.createPaymentRequest(deps, actorOf(A), { clientId: A.clientId, projectId: A.projectId, description: "Sessão de fotografia no estúdio", amount: "30.000", idempotencyKey }, request);
    expect(other).toMatchObject({ ok: false, code: "conflict" });
    // A chave é por organização: a mesma chave noutra organização cria o pedido dela.
    const elsewhere = await create(B, { idempotencyKey });
    expect(elsewhere.replayed).toBe(false);
    expect(elsewhere.requestId).not.toBe(first.requestId);
  });

  it("dois pedidos iguais ao mesmo tempo: um só pedido, uma só cobrança, e os dois recebem a referência", async () => {
    const idempotencyKey = key();
    const description = `Duplo clique ${id().slice(0, 8)}`;
    const before = gateway.size;
    const results = await Promise.all([1, 2, 3].map(() => create(A, { idempotencyKey, description })));
    const saved = await rows<{ id: string }>(`SELECT id FROM "PaymentRequest" WHERE description = $1`, [description]);
    expect(saved).toHaveLength(1);
    const requestId = saved[0]!.id;
    expect(results.map((r) => r.requestId)).toEqual([requestId, requestId, requestId]);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(results.filter((r) => r.link !== null)).toHaveLength(1);
    const payments = await paymentsOf(requestId);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ status: "PENDING", failureCode: null });
    expect(gateway.size).toBe(before + 1);
    for (const r of results) expect(r).toMatchObject({ referenceIssue: null, reference: { reference: fakeReferenceFor(payments[0]!.merchantRef) } });
    expect(await ledgerOf(requestId)).toHaveLength(1);
    expect(await rows(`SELECT 1 FROM "EMISPaymentReference" WHERE "paymentId" = $1`, [payments[0]!.id])).toHaveLength(1);
  });
});

describe("confirmar um pagamento (CLAUDE.md regra 3)", () => {
  it("pago no banco e verificado: pagamento confirmado, crédito, pedido pago, auditoria e evento, uma só vez", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef);
    expect(await verifier.verifyByMerchantRef(deps, r.payment.merchantRef)).toMatchObject({ outcome: "checked", status: "CAPTURED", changed: true, alert: null });

    const paid = await lastPaymentOf(r.requestId);
    expect(paid).toMatchObject({ status: "CAPTURED", netMinor: "2500000", providerRef: `fake-${r.reference?.reference}` });
    expect(paid.capturedAt).toBeInstanceOf(Date);
    const saved = await requestOf(r.requestId);
    expect(saved.status).toBe("PAID");
    expect(saved.paidAt).toBeInstanceOf(Date);
    expect((await ledgerOf(r.requestId)).map((e) => [e.entryType, e.direction, e.amountMinor, e.paymentId])).toEqual([
      ["PAYMENT_REQUESTED", "DEBIT", "2500000", null], ["PAYMENT_RECEIVED", "CREDIT", "2500000", r.payment.id],
    ]);
    expect(await balanceOf(r.requestId)).toBe(0n);
    expect((await auditOf(r.payment.id)).at(-1)).toMatchObject({ action: "payment.captured", actorId: null, actorType: "SYSTEM", severity: "NOTICE" });
    expect((await auditOf(r.payment.id)).map((a) => a.action)).toEqual(["payment.reference_attached", "payment.captured"]);
    expect(await eventsOf(r.payment.id)).toEqual([{
      eventType: "PaymentCaptured", organizationId: A.orgId,
      payload: { paymentId: r.payment.id, paymentRequestId: r.requestId, clientId: A.clientId, projectId: A.projectId, amountMinor: "2500000", feeMinor: "0", currency: "AOA", requestStatus: "PAID", alert: null, method: "REFERENCE" },
    }]);

    // Um aviso repetido não muda nada.
    expect(await verifier.verifyByMerchantRef(deps, r.payment.merchantRef)).toMatchObject({ outcome: "checked", status: "CAPTURED", changed: false });
    expect(await ledgerOf(r.requestId)).toHaveLength(2);
    expect(await eventsOf(r.payment.id)).toHaveLength(1);
    expect(alerts).toEqual([]);
  });

  it("cinco verificações ao mesmo tempo lançam um só crédito e um só evento", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef);
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => verifier.verifyByMerchantRef(deps, r.payment.merchantRef)));
    expect(results.filter((x) => x.outcome === "checked" && x.changed)).toHaveLength(1);
    expect(results.every((x) => x.outcome === "checked" && x.status === "CAPTURED")).toBe(true);
    expect((await ledgerOf(r.requestId)).filter((e) => e.entryType === "PAYMENT_RECEIVED")).toHaveLength(1);
    expect(await eventsOf(r.payment.id)).toHaveLength(1);
    expect((await requestOf(r.requestId)).status).toBe("PAID");
  });

  it("o banco confirma outro montante: nada é confirmado e fica um alerta crítico na auditoria", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef, 100n);
    expect(await verifier.verifyByMerchantRef(deps, r.payment.merchantRef)).toMatchObject({ outcome: "checked", status: "PENDING", changed: false, alert: "AMOUNT_MISMATCH" });
    expect((await lastPaymentOf(r.requestId)).status).toBe("PENDING");
    expect((await requestOf(r.requestId)).status).toBe("OPEN");
    expect(await ledgerOf(r.requestId)).toHaveLength(1);
    expect((await auditOf(r.payment.id)).map((a) => a.action)).toEqual(["payment.reference_attached", "payment.alert"]);
    expect((await auditOf(r.payment.id)).at(-1)).toMatchObject({ action: "payment.alert", actorType: "SYSTEM", severity: "CRITICAL", after: { kind: "AMOUNT_MISMATCH", merchantRef: r.payment.merchantRef } });
  });

  it("um pagamento fechado não se confirma: a base recusa a transição mesmo a quem escreve directamente", async () => {
    const r = await create();
    gateway.fail(r.payment.merchantRef);
    expect(await verifier.verifyByMerchantRef(deps, r.payment.merchantRef)).toMatchObject({ outcome: "checked", status: "FAILED", changed: true });
    expect(await lastPaymentOf(r.requestId)).toMatchObject({ status: "FAILED", failureCode: "gateway_failed" });
    const watch = await store.findWatch({ paymentId: r.payment.id });
    if (watch === null) throw new Error("sem pagamento");
    expect(await store.capturePayment(watch, { providerRef: null, rawStatus: "Success", feeMinor: 0n })).toEqual({ applied: false, status: "FAILED", requestStatus: "OPEN", alert: null });

    await app.query("BEGIN");
    await app.query("SELECT app_set_tenant($1, $2)", [A.orgId, null]);
    const refused = await app.query(`UPDATE "Payment" SET status = 'CAPTURED', "netMinor" = "amountMinor", "capturedAt" = now() WHERE id = $1`, [r.payment.id]).then(() => null, (e: { code?: string; constraint?: string }) => e);
    await app.query("ROLLBACK");
    expect(refused).toMatchObject({ code: "23514", constraint: "payment_request_status_transition" });
    expect(await ledgerOf(r.requestId)).toHaveLength(1);
  });
});

describe("cancelar um pedido (D11)", () => {
  const reason = "O cliente desistiu do serviço";

  it("cancela com motivo: estorno da dívida, quem e quando, auditoria; segunda vez e outra organização não mudam nada", async () => {
    const r = await create();
    expect(await requests.cancelPaymentRequest(deps, actorOf(B), { requestId: r.requestId, reason }, request)).toMatchObject({ ok: false, code: "not_found" });
    expect((await requestOf(r.requestId)).status).toBe("OPEN");

    expect(await requests.cancelPaymentRequest(deps, actorOf(A), { requestId: r.requestId, reason }, request)).toEqual({ ok: true });
    const saved = await requestOf(r.requestId);
    expect(saved).toMatchObject({ status: "CANCELLED", cancelledById: A.userId, cancelReason: reason, paidAt: null });
    expect(saved.cancelledAt).toBeInstanceOf(Date);
    const ledger = await ledgerOf(r.requestId);
    expect(ledger).toHaveLength(2);
    expect(ledger[1]).toMatchObject({ direction: "CREDIT", amountMinor: "2500000", paymentId: null, projectId: A.projectId });
    expect(ledger[1]?.reversalOfId).not.toBeNull();
    expect(await balanceOf(r.requestId)).toBe(0n);
    expect((await auditOf(r.requestId)).at(-1)).toMatchObject({ action: "payment_request.cancelled", actorId: A.userId, severity: "WARNING", reason, after: { status: "CANCELLED" } });

    expect(await requests.cancelPaymentRequest(deps, actorOf(A), { requestId: r.requestId, reason }, request)).toMatchObject({ ok: false, code: "not_open" });
    expect(await ledgerOf(r.requestId)).toHaveLength(2);
  });

  it("um pedido pago não se cancela", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef);
    await verifier.verifyByMerchantRef(deps, r.payment.merchantRef);
    expect(await requests.cancelPaymentRequest(deps, actorOf(A), { requestId: r.requestId, reason }, request)).toMatchObject({ ok: false, code: "not_open" });
    expect((await requestOf(r.requestId)).status).toBe("PAID");
    expect(await ledgerOf(r.requestId)).toHaveLength(2);
  });

  it("pago depois de cancelado: o dinheiro entra no livro-razão, o pedido fica cancelado e sai um alerta crítico", async () => {
    const r = await create();
    await requests.cancelPaymentRequest(deps, actorOf(A), { requestId: r.requestId, reason }, request);
    gateway.pay(r.payment.merchantRef);
    expect(await verifier.verifyByMerchantRef(deps, r.payment.merchantRef)).toMatchObject({ outcome: "checked", status: "CAPTURED", changed: true, alert: "PAID_AFTER_CANCEL" });
    expect((await requestOf(r.requestId)).status).toBe("CANCELLED");
    expect((await lastPaymentOf(r.requestId)).status).toBe("CAPTURED");
    // Débito, estorno e crédito: o cliente fica com 25.000,00 Kz a seu favor.
    expect(await balanceOf(r.requestId)).toBe(-2_500_000n);
    expect(alerts).toEqual([{ kind: "PAID_AFTER_CANCEL", paymentId: r.payment.id }]);
    expect((await auditOf(r.payment.id)).map((a) => [a.action, a.severity])).toEqual([["payment.reference_attached", "INFO"], ["payment.captured", "CRITICAL"], ["payment.alert", "CRITICAL"]]);
    expect((await eventsOf(r.payment.id))[0]?.payload).toMatchObject({ requestStatus: "CANCELLED", alert: "PAID_AFTER_CANCEL" });
  });

  it("cancelar e confirmar ao mesmo tempo: ou fica pago, ou fica cancelado com alerta; nunca os dois sem rasto", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef);
    const [cancelled, verified] = await Promise.all([
      requests.cancelPaymentRequest(deps, actorOf(A), { requestId: r.requestId, reason }, request),
      verifier.verifyByMerchantRef(deps, r.payment.merchantRef),
    ]);
    expect(verified).toMatchObject({ outcome: "checked", status: "CAPTURED" });
    const saved = await requestOf(r.requestId);
    if (cancelled.ok) {
      expect(saved.status).toBe("CANCELLED");
      expect(alerts).toEqual([{ kind: "PAID_AFTER_CANCEL", paymentId: r.payment.id }]);
      expect(await balanceOf(r.requestId)).toBe(-2_500_000n);
    } else {
      expect(cancelled.code).toBe("not_open");
      expect(saved.status).toBe("PAID");
      expect(alerts).toEqual([]);
      expect(await balanceOf(r.requestId)).toBe(0n);
    }
  });
});

describe("outra referência no mesmo pedido (D11)", () => {
  it("com a referência expirada: fecha a antiga e gera outra no mesmo pedido, sem nova dívida", async () => {
    const r = await create();
    offset = 24 * HOUR + EXPIRY_GRACE_MS + 1_000;
    const again = await requests.issueNewReference(deps, actorOf(A), { requestId: r.requestId, idempotencyKey: key() }, request);
    expect(again).toMatchObject({ ok: true, outcome: "issued", referenceIssue: null });
    const payments = await paymentsOf(r.requestId);
    expect(payments.map((p) => [p.status, p.failureCode])).toEqual([["EXPIRED", "reference_expired"], ["PENDING", null]]);
    expect(again.ok && again.reference?.reference).toBe(fakeReferenceFor(payments[1]!.merchantRef));
    expect(payments[1]!.merchantRef).not.toBe(payments[0]!.merchantRef);
    expect(await ledgerOf(r.requestId)).toHaveLength(1);
    expect((await auditOf(r.requestId)).map((a) => a.action)).toEqual(["payment_request.created", "payment_request.reference_requested"]);
    expect((await auditOf(r.payment.id)).map((a) => a.action)).toEqual(["payment.reference_attached", "payment.expired"]);
  });

  it("com a referência ainda válida não gera outra", async () => {
    const r = await create();
    const again = await requests.issueNewReference(deps, actorOf(A), { requestId: r.requestId, idempotencyKey: key() }, request);
    expect(again).toMatchObject({ ok: true, outcome: "reference_active", reference: { reference: r.reference?.reference } });
    expect(await paymentsOf(r.requestId)).toHaveLength(1);
  });

  it("dois pedidos de nova referência ao mesmo tempo: fica um só pagamento em curso", async () => {
    gateway.rejectNextCharge("limit_exceeded");
    const r = await create();
    expect(r).toMatchObject({ reference: null, referenceIssue: "gateway_rejected" });
    expect(r.payment).toMatchObject({ status: "FAILED", failureCode: "gateway_rejected:limit_exceeded" });
    const results = await Promise.all([1, 2, 3].map(() => requests.issueNewReference(deps, actorOf(A), { requestId: r.requestId, idempotencyKey: key() }, request)));
    for (const x of results) expect(x.ok || x.code === "conflict").toBe(true);
    expect(results.some((x) => x.ok && x.outcome === "issued")).toBe(true);
    const payments = await paymentsOf(r.requestId);
    expect(payments.filter((p) => p.status === "INITIATED" || p.status === "PENDING")).toHaveLength(1);
    expect(payments).toHaveLength(2);
    expect(await ledgerOf(r.requestId)).toHaveLength(1);
  });

  it("o pedido de outra organização não existe para quem pede", async () => {
    const r = await create();
    expect(await requests.issueNewReference(deps, actorOf(B), { requestId: r.requestId, idempotencyKey: key() }, request)).toMatchObject({ ok: false, code: "not_found" });
    expect(await store.addPayment(actorOf(B), r.requestId, { merchantRef: "VD0000000000B01", idempotencyKey: key() }, request)).toEqual({ outcome: "not_found" });
  });
});

describe("um pagamento só muda no estado em que foi visto", () => {
  let stale: PaymentUnderWatch;
  let requestId: string;

  beforeAll(async () => {
    gateway.loseNextCreateAnswer();
    const r = await create();
    expect(r).toMatchObject({ reference: null, referenceIssue: "gateway_unconfirmed" });
    requestId = r.requestId;
    const watch = await store.findWatch({ paymentId: r.payment.id });
    if (watch === null) throw new Error("sem pagamento");
    stale = watch;
    expect(stale.status).toBe("INITIATED");
    // Entretanto, a verificação encontra a cobrança e guarda a referência.
    expect(await verifier.verifyByMerchantRef(deps, stale.merchantRef)).toMatchObject({ outcome: "checked", status: "PENDING", changed: true });
  });

  it("fechar com dados velhos não muda nada: a referência guardada continua a poder ser paga", async () => {
    expect(await store.closePayment(stale, "FAILED", { code: "charge_not_created", rawStatus: null })).toEqual({ applied: false, status: "PENDING" });
    expect(await lastPaymentOf(requestId)).toMatchObject({ status: "PENDING", failureCode: null });
    expect((await auditOf(stale.paymentId)).map((a) => a.action)).toEqual(["payment.reference_attached"]);
  });

  it("a recusa do identificador repetido não fecha o pagamento: quem pede recebe a referência que existe", async () => {
    const charge = await verifier.requestCharge(deps, stale, { consultFirst: false });
    expect(charge).toMatchObject({ status: "PENDING", issue: null, reference: { reference: fakeReferenceFor(stale.merchantRef) } });
    expect((await lastPaymentOf(requestId)).status).toBe("PENDING");
  });

  it("guardar a referência outra vez não muda nada nem duplica a referência", async () => {
    const reference = { entity: "00000", reference: "999999999", expiresAt: new Date(Date.now() + HOUR), providerRef: "outro", rawStatus: "Pending" };
    expect(await store.attachReference(stale, reference)).toEqual({ applied: false, status: "PENDING" });
    expect(await rows(`SELECT reference FROM "EMISPaymentReference" WHERE "paymentId" = $1`, [stale.paymentId])).toEqual([{ reference: fakeReferenceFor(stale.merchantRef) }]);
  });
});

describe("ver no backoffice", () => {
  it("a lista e o detalhe só mostram os pedidos da organização de quem pede", async () => {
    const mine = await create(A, { description: "Só da organização A" });
    const theirs = await create(B, { description: "Só da organização B" });
    const list = await requests.listPaymentRequests(deps, actorOf(A), {});
    if (!list.ok) throw new Error(list.code);
    expect(list.rows.some((x) => x.id === mine.requestId)).toBe(true);
    expect(list.rows.some((x) => x.id === theirs.requestId)).toBe(false);
    expect(list.rows.find((x) => x.id === mine.requestId)).toMatchObject({ clientName: "Ana Paula Domingos", projectCode: "P-pa-1", amountMinor: 2_500_000n, currency: "AOA", status: "OPEN" });
    const sorted = [...list.rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    expect(list.rows.map((x) => x.createdAt.getTime())).toEqual(sorted.map((x) => x.createdAt.getTime()));

    const paidOnly = await requests.listPaymentRequests(deps, actorOf(A), { status: "PAID" });
    expect(paidOnly.ok && paidOnly.rows.every((x) => x.status === "PAID")).toBe(true);
    const byClient = await requests.listPaymentRequests(deps, actorOf(A), { clientId: A.otherClientId });
    expect(byClient.ok && byClient.rows).toEqual([]);

    expect(await requests.readPaymentRequest(deps, actorOf(A), theirs.requestId)).toMatchObject({ ok: false, code: "not_found" });
    const detail = await requests.readPaymentRequest(deps, actorOf(A), mine.requestId);
    if (!detail.ok) throw new Error(detail.code);
    expect(detail.request).toMatchObject({
      id: mine.requestId, createdByName: "Dona pa", cancelledByName: null, cancelReason: null, referenceState: "active", canCancel: true, canIssueNewReference: false,
      payments: [{ id: mine.payment.id, status: "PENDING", merchantRef: mine.payment.merchantRef, reference: { entity: "00000", reference: mine.reference?.reference } }],
    });
  });
});

describe("o formulário do pedido: clientes e projectos (backoffice)", () => {
  it("só os clientes activos da organização e só os projectos não cancelados do cliente escolhido", async () => {
    const deletedClient = id();
    const cancelledProject = id();
    await admin.query(`INSERT INTO "Client" (id, "organizationId", name, email, "deletedAt", "updatedAt") VALUES ($1, $2, 'Cliente apagado', $3, now(), now())`, [deletedClient, A.orgId, `c-${deletedClient}@exemplo.ao`]);
    await admin.query(`INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, status, "updatedAt") VALUES ($1, $2, $3, 'P-cancelado', 'Cancelado', 'AUDIOVISUAL_PRODUCTION', 'CANCELLED', now())`, [cancelledProject, A.orgId, A.clientId]);

    const none = await requests.newRequestTargets(deps, actorOf(A), "");
    if (!none.ok) throw new Error(none.code);
    const ids = none.targets.clients.map((c) => c.id);
    expect(ids).toContain(A.clientId);
    expect(ids).toContain(A.otherClientId);
    expect(ids).not.toContain(deletedClient);
    expect(ids).not.toContain(B.clientId);
    expect(none).toMatchObject({ clientId: null, targets: { projects: [] } });

    const chosen = await requests.newRequestTargets(deps, actorOf(A), A.clientId);
    expect(chosen).toMatchObject({ ok: true, clientId: A.clientId, targets: { projects: [{ id: A.projectId, code: "P-pa-1", name: "Projecto" }] } });

    // Um cliente de outra organização não é escolhido nem dá projectos.
    expect(await requests.newRequestTargets(deps, actorOf(A), B.clientId)).toMatchObject({ ok: true, clientId: null, targets: { projects: [] } });
    const admin_ = { ...actorOf(A), role: "ADMIN" as const };
    expect(await requests.newRequestTargets(deps, admin_, A.clientId)).toEqual({ ok: false, code: "forbidden" });
  });
});

describe("a Área do Cliente (ADR-046, requisito 8)", () => {
  it("vê só os pedidos por pagar e pagos da sua empresa, com a referência do pagamento mais recente", async () => {
    const { PrismaPortalStore } = await import("@/infra/portal/store");
    const portal = new PrismaPortalStore();
    const mine = await create(A, { description: "Pedido da empresa no portal" });
    const other = await create(A, { clientId: A.otherClientId, projectId: A.otherProjectId, description: "Pedido de outra empresa" });
    const cancelled = await create(A, { description: "Pedido cancelado no portal" });
    expect((await requests.cancelPaymentRequest(deps, actorOf(A), { requestId: cancelled.requestId, reason: "Pedido criado por engano no teste" }, request)).ok).toBe(true);
    const foreign = await create(B, { description: "Pedido de outra organização" });

    const scope = { organizationId: A.orgId, clientId: A.clientId, userId: A.userId };
    const seen = await portal.paymentRequests(scope, 50);
    const ids = seen.map((r) => r.id);
    expect(ids).toContain(mine.requestId);
    expect(ids).not.toContain(other.requestId);
    expect(ids).not.toContain(cancelled.requestId);
    expect(ids).not.toContain(foreign.requestId);
    expect(seen.find((r) => r.id === mine.requestId)).toMatchObject({
      description: "Pedido da empresa no portal", amountMinor: 2_500_000n, currency: "AOA", status: "OPEN", projectId: A.projectId, projectName: "Projecto",
      lastPayment: { status: "PENDING", reference: { entity: "00000", reference: mine.reference?.reference } },
    });
    // Outra organização com o mesmo utilizador: a base recusa o contexto antes de ler (RLS, app_set_tenant).
    await expect(portal.paymentRequests({ ...scope, organizationId: B.orgId }, 50)).rejects.toThrow(/não tem acesso a esta organização/);
  });
});

describe("consultas sem contexto de organização (migração 026)", () => {
  it("sem contexto, o papel da aplicação não lê pedidos nem pagamentos: só as três consultas", async () => {
    await create();
    expect((await app.query(`SELECT count(*)::int AS n FROM "PaymentRequest"`)).rows[0].n).toBe(0);
    expect((await app.query(`SELECT count(*)::int AS n FROM "Payment"`)).rows[0].n).toBe(0);
    expect((await app.query(`SELECT count(*)::int AS n FROM app_awaiting_payments(1000)`)).rows[0].n).toBeGreaterThan(0);
  });

  it("o verificador encontra o pagamento pelo identificador do pagamento ou pelo do gateway, e só pagamentos de pedidos", async () => {
    const r = await create(B, { description: "Vídeo do casamento" });
    const byId = await store.findWatch({ paymentId: r.payment.id });
    expect(byId).toMatchObject({ paymentId: r.payment.id, organizationId: B.orgId, requestId: r.requestId, status: "PENDING", amountMinor: 2_500_000n, currency: "AOA", merchantRef: r.payment.merchantRef, description: "Vídeo do casamento" });
    expect(byId?.initiatedAt).toBeInstanceOf(Date);
    expect(byId?.expiresAt?.getTime()).toBe(r.payment.expiresAt?.getTime());
    expect(await store.findWatch({ merchantRef: r.payment.merchantRef })).toEqual(byId);
    expect(await store.findWatch({ paymentId: id() })).toBeNull();
    expect(await store.findWatch({ merchantRef: "VD0000000000000" })).toBeNull();
    // Um pagamento antigo, sem pedido, não é assunto do verificador.
    const legacy = id();
    await admin.query(`INSERT INTO "Payment" (id, "organizationId", provider, method, "amountMinor", "updatedAt") VALUES ($1, $2, 'EMIS', 'MULTICAIXA_EXPRESS', 150000, now())`, [legacy, B.orgId]);
    expect(await store.findWatch({ paymentId: legacy })).toBeNull();
    // A função exige exactamente um dos dois identificadores.
    expect((await app.query(`SELECT 1 FROM app_payment_watch($1, $2)`, [r.payment.id, r.payment.merchantRef])).rows).toEqual([]);
    expect((await app.query(`SELECT 1 FROM app_payment_watch(NULL, NULL)`)).rows).toEqual([]);
  });

  it("o identificador da cobrança no gateway lê-se no contexto da organização do pagamento, e só nesse", async () => {
    const r = await create(B, { description: "Sessão de retrato" });
    const watched = { paymentId: r.payment.id, organizationId: B.orgId };
    // O gateway falso devolve-o ao criar a referência, como a AppyPay, e a store guarda-o no pagamento.
    expect(r.payment.providerRef).toMatch(/^fake-/);
    expect(await store.findProviderRef(watched)).toBe(r.payment.providerRef);
    // Com a organização errada, a RLS e o filtro não deixam ver nada.
    expect(await store.findProviderRef({ paymentId: r.payment.id, organizationId: A.orgId })).toBeNull();
    expect(await store.findProviderRef({ paymentId: id(), organizationId: B.orgId })).toBeNull();
  });

  it("a página pública recebe só o primeiro nome do cliente, e nada sem o código", async () => {
    const r = await create();
    const raw = (await app.query(`SELECT * FROM app_public_payment_request($1)`, [sha256(r.code)])).rows;
    expect(raw).toHaveLength(1);
    expect(Object.keys(raw[0]).sort()).toEqual(["amountMinor", "clientName", "currency", "description", "organizationId", "requestId", "status"]);
    expect(raw[0].clientName).toBe("Ana");
    expect(await store.publicView(sha256("codigo-que-nao-existe-0000000000"))).toBeNull();

    const view = await requests.viewPublicRequest(deps, r.code, "10.9.0.2");
    if (!view.ok) throw new Error(view.code);
    expect(view.view).toMatchObject({ firstName: "Ana", description: "Sessão de fotografia no estúdio", amountMinor: 2_500_000n, currency: "AOA", state: "open", referenceState: "active" });
    expect(JSON.stringify(view.view, (_, v) => (typeof v === "bigint" ? v.toString() : v))).not.toMatch(/Paula|Domingos|exemplo\.ao/);
    expect(await requests.viewPublicRequest(deps, `${r.code.slice(0, -1)}${r.code.endsWith("A") ? "B" : "A"}`, "10.9.0.2")).toEqual({ ok: false, code: "not_found" });

    // A página aberta pergunta o estado: consulta o gateway e, pago, passa a «pago».
    gateway.pay(r.payment.merchantRef);
    const status = await requests.publicRequestStatus(deps, r.code, "10.9.0.2");
    expect(status).toMatchObject({ ok: true });
    const after = await requests.viewPublicRequest(deps, r.code, "10.9.0.2");
    expect(after.ok && after.view.state).toBe("paid");
    expect((await requestOf(r.requestId)).status).toBe("PAID");
  });

  it("a tarefa de reconciliação percorre os pagamentos por confirmar de todas as organizações, do mais antigo para o mais recente", async () => {
    const a = await create(A);
    const b = await create(B);
    const awaiting = await store.listAwaiting(1000);
    const expected = await rows<{ id: string }>(`SELECT id FROM "Payment" WHERE "paymentRequestId" IS NOT NULL AND status IN ('INITIATED', 'PENDING') ORDER BY "initiatedAt", id`);
    expect(awaiting.map((p) => p.paymentId)).toEqual(expected.map((p) => p.id));
    expect(new Set(awaiting.map((p) => p.organizationId))).toEqual(new Set([A.orgId, B.orgId]));
    expect(await store.listAwaiting(2)).toEqual(awaiting.slice(0, 2));
    expect(await store.listAwaiting(0)).toEqual([]);

    gateway.pay(a.payment.merchantRef);
    gateway.pay(b.payment.merchantRef);
    const summary = await verifier.reconcileAwaitingPayments(deps);
    expect(summary).toMatchObject({ checked: awaiting.length, captured: 2, errors: 0, unavailable: 0, stoppedEarly: false });
    expect((await requestOf(a.requestId)).status).toBe("PAID");
    expect((await requestOf(b.requestId)).status).toBe("PAID");
    expect((await eventsOf(b.payment.id))[0]).toMatchObject({ organizationId: B.orgId });
    expect((await store.listAwaiting(1000)).some((p) => p.paymentId === a.payment.id || p.paymentId === b.payment.id)).toBe(false);
  });
});

describe("a guarda do estado do pagamento (migração 026)", () => {
  // O estado e o reembolsado andam juntos (CHECK Payment_refund_status): o teste põe os dois de acordo, para a
  // única recusa possível ser a da tabela de transições.
  const SET_STATUS = `status = $2::"PaymentStatus", "refundedMinor" = CASE $2 WHEN 'REFUNDED' THEN "amountMinor" WHEN 'PARTIALLY_REFUNDED' THEN 1 ELSE 0 END`;

  it("a tabela de transições da base é a do domínio, par a par", async () => {
    const r = await create();
    const differences: string[] = [];
    for (const from of PAYMENT_STATUSES) {
      for (const to of PAYMENT_STATUSES) {
        if (from === to) continue;
        await admin.query("BEGIN");
        try {
          // Só a guarda desta migração fica activa: o que se compara é a tabela de transições, não as outras regras.
          await admin.query(`ALTER TABLE "Payment" DISABLE TRIGGER USER`);
          await admin.query(`UPDATE "Payment" SET ${SET_STATUS}, "netMinor" = "amountMinor" - "feeMinor", "capturedAt" = now() WHERE id = $1`, [r.payment.id, from]);
          await admin.query(`ALTER TABLE "Payment" ENABLE TRIGGER "Payment_request_status"`);
          const error = await admin.query(`UPDATE "Payment" SET ${SET_STATUS} WHERE id = $1`, [r.payment.id, to]).then(() => null, (e: { constraint?: string; message: string }) => e);
          if (error !== null && error.constraint !== "payment_request_status_transition") throw new Error(`${from} → ${to}: ${error.message}`);
          if ((error === null) !== canTransition(from, to)) differences.push(`${from} → ${to}`);
        } finally {
          await admin.query("ROLLBACK");
        }
      }
    }
    expect(differences).toEqual([]);
    expect((await lastPaymentOf(r.requestId)).status).toBe("PENDING");
  });

  it("repetir o estado actual não é erro, e um pagamento sem pedido fica fora da guarda", async () => {
    const r = await create();
    await admin.query(`UPDATE "Payment" SET status = 'PENDING' WHERE id = $1`, [r.payment.id]);
    const legacy = id();
    await admin.query(`INSERT INTO "Payment" (id, "organizationId", provider, method, "amountMinor", status, "updatedAt") VALUES ($1, $2, 'EMIS', 'MULTICAIXA_EXPRESS', 150000, 'FAILED', now())`, [legacy, A.orgId]);
    await admin.query("BEGIN");
    try {
      await admin.query(`ALTER TABLE "Payment" DISABLE TRIGGER USER`);
      await admin.query(`ALTER TABLE "Payment" ENABLE TRIGGER "Payment_request_status"`);
      await admin.query(`UPDATE "Payment" SET status = 'PENDING' WHERE id = $1`, [legacy]);
    } finally {
      await admin.query("ROLLBACK");
    }
  });
});

describe("os avisos do gateway na base (webhook, ADR-046 §3)", () => {
  type Notice = typeof import("@/application/billing/receive-gateway-notice");
  type Notices = import("@/infra/payments/notices").PrismaGatewayNotices;
  type NoticeDeps = import("@/application/billing/ports").NoticeDeps;
  // Valor de teste, inventado para este ficheiro.
  const SECRET = "teste_valor-do-cabecalho_fedcba9876543210";
  let notice: Notice;
  let notices: Notices;
  let noticeDeps: NoticeDeps;

  interface EventRow {
    organizationId: string | null; provider: string; providerEventId: string; eventType: string; paymentId: string | null; payload: Record<string, unknown>;
    signatureValid: boolean; sourceIp: string | null; processedAt: Date | null; processingError: string | null; attempts: number;
  }
  const noticesOf = (paymentId: string) =>
    rows<EventRow>(`SELECT "organizationId", provider::text, "providerEventId", "eventType", "paymentId", payload, "signatureValid", "sourceIp", "processedAt", "processingError", attempts FROM "PaymentProviderEvent" WHERE "paymentId" = $1 ORDER BY "receivedAt", id`, [paymentId]);
  const body = (merchantRef: string, status = "Success") => JSON.stringify({ id: id(), merchantTransactionId: merchantRef, amount: 25000, responseStatus: { successful: true, status } });
  const send = (text: string, secret: string | null = SECRET) => notice.receiveGatewayNotice(noticeDeps, { secret, ip: "203.0.113.7", body: async () => text });
  const watchOf = async (paymentId: string): Promise<PaymentUnderWatch> => (await store.findWatch({ paymentId }))!;

  beforeAll(async () => {
    notice = await import("@/application/billing/receive-gateway-notice");
    const infra = await import("@/infra/payments/notices");
    notices = new infra.PrismaGatewayNotices();
    noticeDeps = { store, gateway, limiter: deps.limiter, clock: deps.clock, alerts: deps.alerts, notices, secret: new infra.HeaderNoticeSecret(SECRET) };
  });

  it("um aviso de um pagamento pago: confirmado pela consulta, e o aviso fica guardado na organização do pagamento", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef);
    const text = body(r.payment.merchantRef);
    expect(await send(text)).toEqual({ outcome: "received", verification: "checked" });
    expect((await lastPaymentOf(r.requestId)).status).toBe("CAPTURED");
    expect((await ledgerOf(r.requestId)).map((e) => e.entryType)).toEqual(["PAYMENT_REQUESTED", "PAYMENT_RECEIVED"]);
    const stored = await noticesOf(r.payment.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      organizationId: A.orgId, provider: "APPYPAY", providerEventId: sha256(text), eventType: "charge.notice", paymentId: r.payment.id,
      payload: JSON.parse(text), signatureValid: false, sourceIp: "203.0.113.7", processingError: null, attempts: 1,
    });
    expect(stored[0]?.processedAt).toBeInstanceOf(Date);
  });

  it("sem o cabeçalho certo nada fica na base, e um aviso sem o gateway confirmar não muda o pagamento", async () => {
    const r = await create();
    expect(await send(body(r.payment.merchantRef), "outro-valor-qualquer-com-mais-de-32-caracteres")).toEqual({ outcome: "refused" });
    expect(await send(body(r.payment.merchantRef), null)).toEqual({ outcome: "refused" });
    expect(await noticesOf(r.payment.id)).toEqual([]);
    expect(await send(body(r.payment.merchantRef))).toEqual({ outcome: "received", verification: "checked" });
    expect((await lastPaymentOf(r.requestId)).status).toBe("PENDING");
    expect(await ledgerOf(r.requestId)).toHaveLength(1);
    expect(await noticesOf(r.payment.id)).toHaveLength(1);
  });

  it("um aviso igual não cria segunda linha: conta a chegada, e depois de tratado não volta a consultar", async () => {
    const r = await create();
    const watch = await watchOf(r.payment.id);
    const first = { eventId: sha256("aviso-1"), payload: { merchantTransactionId: r.payment.merchantRef }, sourceIp: null };
    expect(await notices.record(watch, first)).toEqual({ repeated: false, processed: false });
    expect(await notices.record(watch, first)).toEqual({ repeated: true, processed: false });
    await notices.settle(watch, first.eventId, { processed: false, error: "gateway_unavailable" });
    expect((await noticesOf(r.payment.id))[0]).toMatchObject({ attempts: 2, processedAt: null, processingError: "gateway_unavailable", sourceIp: null });
    await notices.settle(watch, first.eventId, { processed: true });
    expect(await notices.record(watch, first)).toEqual({ repeated: true, processed: true });
    const stored = await noticesOf(r.payment.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ attempts: 3, processingError: null });
    expect(stored[0]?.processedAt).toBeInstanceOf(Date);

    gateway.pay(r.payment.merchantRef);
    const text = body(r.payment.merchantRef);
    await send(text);
    const lookups = gateway.calls.getCharge;
    expect(await send(text)).toEqual({ outcome: "repeated" });
    expect(gateway.calls.getCharge).toBe(lookups);
    expect(await ledgerOf(r.requestId)).toHaveLength(2);
  });

  it("dois avisos iguais ao mesmo tempo: uma linha, um crédito", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef);
    const text = body(r.payment.merchantRef);
    const results = await Promise.all([send(text), send(text), send(text)]);
    for (const result of results) expect(["received", "repeated"]).toContain(result.outcome);
    const stored = await noticesOf(r.payment.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.attempts).toBe(3);
    expect((await ledgerOf(r.requestId)).filter((e) => e.entryType === "PAYMENT_RECEIVED")).toHaveLength(1);
    expect(await eventsOf(r.payment.id)).toHaveLength(1);
  });

  it("os avisos só se vêem dentro da organização do pagamento (RLS)", async () => {
    const r = await create();
    await send(body(r.payment.merchantRef));
    const count = async (orgId: string | null): Promise<number> => {
      await app.query("BEGIN");
      try {
        if (orgId !== null) await app.query("SELECT app_set_tenant($1, $2)", [orgId, null]);
        return (await app.query(`SELECT count(*)::int AS n FROM "PaymentProviderEvent" WHERE "paymentId" = $1`, [r.payment.id])).rows[0].n as number;
      } finally {
        await app.query("ROLLBACK");
      }
    };
    expect(await count(A.orgId)).toBe(1);
    expect(await count(B.orgId)).toBe(0);
    expect(await count(null)).toBe(0);
  });

  it("um pagamento de outra organização não recebe o aviso por engano: fica na dele", async () => {
    const r = await create(B);
    gateway.pay(r.payment.merchantRef);
    expect(await send(body(r.payment.merchantRef))).toEqual({ outcome: "received", verification: "checked" });
    expect((await noticesOf(r.payment.id)).map((n) => n.organizationId)).toEqual([B.orgId]);
    expect((await lastPaymentOf(r.requestId)).status).toBe("CAPTURED");
  });
});

describe("um alerta por pagamento e por tipo", () => {
  it("verificar várias vezes o mesmo problema deixa um só alerta na auditoria", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef, 2_400_000n);
    for (let i = 0; i < 3; i += 1) {
      expect(await verifier.verifyByMerchantRef(deps, r.payment.merchantRef)).toMatchObject({ outcome: "checked", status: "PENDING", alert: "AMOUNT_MISMATCH" });
    }
    expect((await auditOf(r.payment.id)).filter((a) => a.action === "payment.alert")).toHaveLength(1);
    // Outro tipo de alerta no mesmo pagamento é outro registo.
    const recorded = new (await import("@/infra/payments/store")).AuditPaymentAlerts();
    const watch = (await store.findWatch({ paymentId: r.payment.id }))!;
    for (let i = 0; i < 2; i += 1) await recorded.raise({ kind: "CHARGE_MISSING", organizationId: watch.organizationId, paymentId: watch.paymentId, merchantRef: watch.merchantRef });
    expect((await auditOf(r.payment.id)).filter((a) => a.action === "payment.alert").map((a) => a.after?.kind)).toEqual(["AMOUNT_MISMATCH", "CHARGE_MISSING"]);
  });
});

describe("a comissão, o aviso ao Financeiro e o comprovativo (etapa 9, migração 027)", () => {
  const feeOf = (paymentId: string) => rows<{ feeMinor: string; netMinor: string }>(`SELECT "feeMinor"::text, "netMinor"::text FROM "Payment" WHERE id = $1`, [paymentId]);
  const noticesOf = (requestId: string) =>
    rows<{ recipientId: string; actorId: string | null; kind: string; title: string; body: string | null; entityType: string | null }>(
      `SELECT "recipientId", "actorId", kind::text, title, body, "entityType" FROM "TeamNotification" WHERE "entityId" = $1 ORDER BY "recipientId"`, [requestId]);
  const receiptsOf = (paymentId: string) =>
    rows<{ id: string; organizationId: string; recipient: string; status: string; attempts: number; payload: Record<string, unknown>; sentAt: Date | null; error: string | null }>(
      `SELECT id, "organizationId", recipient, status::text, attempts, payload, "sentAt", error FROM "NotificationEvent" WHERE "eventType" = 'payment.receipt' AND "entityId" = $1`, [paymentId]);

  /** Corre uma instrução como a aplicação, dentro da organização, e desfaz. Devolve o erro, ou as linhas. */
  async function asApp(o: Org, sql: string, params: unknown[]): Promise<{ code?: string; message: string } | Record<string, unknown>[]> {
    await app.query("BEGIN");
    try {
      await app.query("SELECT app_set_tenant($1, $2)", [o.orgId, null]);
      return (await app.query(sql, params)).rows as Record<string, unknown>[];
    } catch (error) {
      return { code: (error as { code?: string }).code, message: (error as Error).message };
    } finally {
      await app.query("ROLLBACK");
    }
  }

  it("com comissão: fica no pagamento (líquido) e no livro-razão, sem projecto; o saldo do projecto fica a zero", async () => {
    const projectId = id();
    await admin.query(`INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, "updatedAt") VALUES ($1, $2, $3, 'P-fee-1', 'Projecto', 'AUDIOVISUAL_PRODUCTION', now())`, [projectId, A.orgId, A.clientId]);
    const r = await create(A, { projectId });
    gateway.pay(r.payment.merchantRef, undefined, 2_500n);
    expect(await verifier.verifyByMerchantRef(deps, r.payment.merchantRef)).toMatchObject({ status: "CAPTURED", changed: true, alert: null });
    expect(await feeOf(r.payment.id)).toEqual([{ feeMinor: "2500", netMinor: "2497500" }]);
    expect((await ledgerOf(r.requestId)).map((e) => [e.entryType, e.direction, e.amountMinor, e.paymentId, e.projectId])).toEqual([
      ["PAYMENT_REQUESTED", "DEBIT", "2500000", null, projectId],
      ["PAYMENT_RECEIVED", "CREDIT", "2500000", r.payment.id, projectId],
      ["FEE_CHARGED", "DEBIT", "2500", r.payment.id, null],
    ]);
    // O saldo que decide o download (app_project_balance) não vê a comissão: o cliente pagou tudo.
    expect(await asApp(A, `SELECT "currency", "balanceMinor"::text FROM app_project_balance($1)`, [projectId])).toEqual([{ currency: "AOA", balanceMinor: "0" }]);
    expect((await auditOf(r.payment.id)).at(-1)?.after).toMatchObject({ feeMinor: "2500" });
    expect((await eventsOf(r.payment.id))[0]?.payload).toMatchObject({ feeMinor: "2500" });

    // Repetir não lança outra comissão.
    await verifier.verifyByMerchantRef(deps, r.payment.merchantRef);
    expect((await ledgerOf(r.requestId)).filter((e) => e.entryType === "FEE_CHARGED")).toHaveLength(1);
  });

  it("a base recusa uma comissão com projecto, uma segunda comissão e uma comissão diferente da do pagamento", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef, undefined, 2_500n);
    await verifier.verifyByMerchantRef(deps, r.payment.merchantRef);
    const insertFee = (amount: string, projectId: string | null) => asApp(A,
      `INSERT INTO "LedgerEntry" (id, "organizationId", "entryType", direction, currency, "amountMinor", "paymentId", "projectId", description)
       VALUES ($1, $2, 'FEE_CHARGED', 'DEBIT', 'AOA', $3, $4, $5, 'teste') RETURNING id`, [id(), A.orgId, amount, r.payment.id, projectId]);
    expect(await insertFee("2500", A.projectId)).toMatchObject({ code: "23514", message: expect.stringMatching(/comissão do gateway não entra no saldo/) });
    expect(await insertFee("2500", null)).toMatchObject({ code: "23505" });
    expect(await insertFee("2400", null)).toMatchObject({ code: "23514", message: expect.stringMatching(/comissão do movimento tem de ser a do pagamento/) });
    // Uma comissão num crédito, ou sem pagamento, também não passa.
    expect(await asApp(A,
      `INSERT INTO "LedgerEntry" (id, "organizationId", "entryType", direction, currency, "amountMinor", "paymentId", description)
       VALUES ($1, $2, 'FEE_CHARGED', 'CREDIT', 'AOA', 2500, $3, 'teste')`, [id(), A.orgId, r.payment.id]))
      .toMatchObject({ code: "23514", message: expect.stringMatching(/LedgerEntry_fee_shape/) });
    expect(await asApp(A, `INSERT INTO "LedgerEntry" (id, "organizationId", "entryType", direction, currency, "amountMinor", description) VALUES ($1, $2, 'FEE_CHARGED', 'DEBIT', 'AOA', 100, 'x')`, [id(), A.orgId]))
      .toMatchObject({ code: "23514" });
  });

  it("o estorno de uma comissão também fica sem projecto", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef, undefined, 2_500n);
    await verifier.verifyByMerchantRef(deps, r.payment.merchantRef);
    const fee = (await rows<{ id: string }>(`SELECT id FROM "LedgerEntry" WHERE "paymentId" = $1 AND "entryType" = 'FEE_CHARGED'`, [r.payment.id]))[0]!;
    const reversal = await asApp(A,
      `INSERT INTO "LedgerEntry" (id, "organizationId", "entryType", direction, currency, "amountMinor", "paymentId", "reversalOfId", description)
       VALUES ($1, $2, 'ADJUSTMENT', 'CREDIT', 'AOA', 2500, $3, $4, 'estorno') RETURNING "projectId", "paymentRequestId"`, [id(), A.orgId, r.payment.id, fee.id]);
    expect(reversal).toEqual([{ projectId: null, paymentRequestId: r.requestId }]);
  });

  it("aviso «pago, por facturar»: ao Financeiro; sem nenhum, aos titulares. Sem autor, uma vez", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef);
    await verifier.verifyByMerchantRef(deps, r.payment.merchantRef);
    await verifier.verifyByMerchantRef(deps, r.payment.merchantRef);
    expect(await noticesOf(r.requestId)).toEqual([{
      recipientId: A.userId, actorId: null, kind: "READY_TO_INVOICE", entityType: "PaymentRequest",
      title: "Pago, por facturar: Ana Paula Domingos · Kz 25.000", body: "«Sessão de fotografia no estúdio» foi pago por referência. Emita a factura no VN INVOICE.",
    }]);

    // Com um Financeiro activo na organização, o aviso vai só para ele.
    const financeId = id();
    await admin.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Fina Neto', $2, now())`, [financeId, `fin-${financeId}@exemplo.ao`]);
    await admin.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'FINANCE_MANAGER', now())`, [id(), B.orgId, financeId]);
    const b = await create(B);
    gateway.pay(b.payment.merchantRef);
    await verifier.verifyByMerchantRef(deps, b.payment.merchantRef);
    expect((await noticesOf(b.requestId)).map((n) => n.recipientId)).toEqual([financeId]);
  });

  it("o comprovativo entra na fila na mesma transacção, um por pagamento, com o e-mail do cliente", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef);
    await verifier.verifyByMerchantRef(deps, r.payment.merchantRef);
    await verifier.verifyByMerchantRef(deps, r.payment.merchantRef);
    const queued = await receiptsOf(r.payment.id);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      organizationId: A.orgId, recipient: `c-${A.clientId}@exemplo.ao`, status: "QUEUED", attempts: 0,
      payload: {
        paymentRequestId: r.requestId, clientName: "Ana Paula Domingos", description: "Sessão de fotografia no estúdio", amountMinor: "2500000",
        currency: "AOA", receiptNumber: r.payment.merchantRef, entity: "00000", reference: fakeReferenceFor(r.payment.merchantRef),
      },
    });
    const { readReceiptFacts } = await import("@/application/billing/payment-receipts");
    expect(readReceiptFacts(queued[0]!.payload)).not.toBeNull();
  });

  it("a fila: a tarefa encontra os de todas as organizações sem contexto, mas só lê e muda cada um dentro da sua", async () => {
    const a = await create(A);
    const b = await create(B);
    for (const x of [a, b]) {
      gateway.pay(x.payment.merchantRef);
      await verifier.verifyByMerchantRef(deps, x.payment.merchantRef);
    }
    const [ra] = await receiptsOf(a.payment.id);
    const [rb] = await receiptsOf(b.payment.id);
    const { PrismaReceiptQueue } = await import("@/infra/payments/receipts");
    const queue = new PrismaReceiptQueue();
    const due = await queue.listDue(500);
    expect(due).toContainEqual({ id: ra!.id, organizationId: A.orgId });
    expect(due).toContainEqual({ id: rb!.id, organizationId: B.orgId });
    // Sem contexto, o papel da aplicação não lê a fila directamente.
    expect((await app.query(`SELECT count(*)::int AS n FROM "NotificationEvent"`)).rows[0].n).toBe(0);
    // Com a organização errada, nada.
    expect(await queue.claim({ id: ra!.id, organizationId: B.orgId })).toBeNull();

    const claimed = await queue.claim({ id: ra!.id, organizationId: A.orgId });
    expect(claimed).toMatchObject({ paymentId: a.payment.id, recipient: `c-${A.clientId}@exemplo.ao`, attempts: 1 });
    expect((await receiptsOf(a.payment.id))[0]).toMatchObject({ status: "SENDING", attempts: 1 });
    await queue.markSent(claimed!);
    expect((await receiptsOf(a.payment.id))[0]).toMatchObject({ status: "SENT", error: null });
    expect((await receiptsOf(a.payment.id))[0]?.sentAt).toBeInstanceOf(Date);
    expect((await queue.listDue(500)).map((x) => x.id)).not.toContain(ra!.id);
    expect(await queue.claim({ id: ra!.id, organizationId: A.orgId })).toBeNull();

    const other = await queue.claim({ id: rb!.id, organizationId: B.orgId });
    await queue.markFailed(other!, "send_failed", false);
    expect((await receiptsOf(b.payment.id))[0]).toMatchObject({ status: "QUEUED", error: "send_failed", attempts: 1 });
    const again = await queue.claim({ id: rb!.id, organizationId: B.orgId });
    await queue.markFailed(again!, "send_failed", true);
    expect((await receiptsOf(b.payment.id))[0]).toMatchObject({ status: "FAILED", attempts: 2 });
    const audit = (await auditOf(b.payment.id)).filter((x) => x.action === "payment.receipt_failed");
    expect(audit).toEqual([expect.objectContaining({ severity: "CRITICAL", actorType: "SYSTEM", after: { notificationId: rb!.id, failure: "send_failed", attempts: 2 } })]);
    expect(JSON.stringify(audit)).not.toContain("@exemplo.ao");
  });

  it("o envio pelo caso de uso: um e-mail por comprovativo, para o cliente, e não volta a sair", async () => {
    const r = await create();
    gateway.pay(r.payment.merchantRef);
    await verifier.verifyByMerchantRef(deps, r.payment.merchantRef);
    const { sendPaymentReceipts } = await import("@/application/billing/payment-receipts");
    const { PrismaReceiptQueue } = await import("@/infra/payments/receipts");
    const sent: string[] = [];
    const mailer = { configured: true, sendReceipt: async (to: string) => void sent.push(to) };
    const first = await sendPaymentReceipts({ queue: new PrismaReceiptQueue(), mailer }, 500);
    expect(first.sent).toBeGreaterThanOrEqual(1);
    expect(sent).toContain(`c-${A.clientId}@exemplo.ao`);
    expect((await receiptsOf(r.payment.id))[0]).toMatchObject({ status: "SENT" });
    sent.length = 0;
    expect(await sendPaymentReceipts({ queue: new PrismaReceiptQueue(), mailer }, 500)).toEqual({ sent: 0, retrying: 0, failed: 0, waitingForEmail: 0 });
    expect(sent).toEqual([]);
  });
});

// Por último: a tarefa percorre todos os pagamentos por confirmar desta base.
describe("a tarefa de reconciliação como processo (dist/ops/payments-reconcile.mjs)", () => {
  const ROOT = new URL("../../", import.meta.url).pathname;
  const run = (env: Record<string, string>) =>
    spawnSync("node", [`${ROOT}dist/ops/payments-reconcile.mjs`], { env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", DATABASE_URL: fresh.appUrl, ...env }, encoding: "utf8", timeout: 60_000 });

  beforeAll(() => {
    execFileSync("npm", ["run", "build:ops"], { cwd: ROOT, stdio: "ignore" });
  });

  it("com os pagamentos desligados sai com 3 e não toca em nada", async () => {
    const r = await create();
    const out = run({});
    expect(out.status).toBe(3);
    expect(out.stderr).toContain("pagamentos desligados");
    expect(await auditOf(r.payment.id)).toHaveLength(1);
    expect((await lastPaymentOf(r.requestId)).status).toBe("PENDING");
  });

  it("configuração incompleta: sai com 2, e a mensagem só tem nomes de variáveis", () => {
    const out = run({ PAYMENTS_GATEWAY: "appypay-test", APPYPAY_CLIENT_ID: "11111111-2222-3333-4444-555555555555" });
    expect(out.status).toBe(2);
    expect(out.stderr).toMatch(/^ERRO: Configuração inválida: APPYPAY_\*/);
    expect(out.stderr).not.toContain("11111111");
    expect(out.stderr).not.toContain(fresh.appUrl);
  });

  it("percorre os pagamentos por confirmar, grava e regista cada alerta uma só vez, e o resumo só tem contagens", async () => {
    const r = await create();
    const pending = (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM "Payment" WHERE provider = 'APPYPAY' AND status = 'PENDING'`))[0]!.n;
    // Os que ainda não têm este alerta na auditoria (um teste acima já o gravou num deles).
    const withoutAlert = (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM "Payment" p WHERE p.provider = 'APPYPAY' AND p.status = 'PENDING' AND NOT EXISTS (
      SELECT 1 FROM "AuditLog" a WHERE a."entityId" = p.id AND a.action = 'payment.alert' AND a.after->>'kind' = 'CHARGE_MISSING')`))[0]!.n;
    expect(withoutAlert).toBeGreaterThan(0);
    // O gateway falso de outro processo não conhece estas cobranças: cada pagamento pendente dá «cobrança em falta».
    const first = run({ PAYMENTS_GATEWAY: "fake" });
    expect(first.status).toBe(1);
    // Cada alerta novo sai numa linha de registo, com os identificadores do pagamento e mais nada.
    const lines = first.stderr.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(withoutAlert);
    expect(lines).toContainEqual({ level: "error", event: "payment.alert", kind: "CHARGE_MISSING", paymentId: r.payment.id, merchantRef: r.payment.merchantRef });
    expect(first.stderr).not.toContain(fresh.appUrl);
    expect(first.stdout).toMatch(new RegExp(`^pagamentos: verificados \\d+, confirmados 0, falhados \\d+, expirados \\d+, alertas ${pending}, sem resposta do gateway 0, erros 0\\n`
      // Sem chave do e-mail, o que ainda estiver na fila fica por enviar, e a tarefa di-lo.
      + `comprovativos: enviados 0, a repetir 0, desistidos 0(, por enviar \\d+ \\(envio de e-mail não configurado\\))?\\n$`));
    expect(first.stdout).not.toContain(r.payment.merchantRef);
    expect(first.stdout).not.toContain(r.payment.id);
    expect((await lastPaymentOf(r.requestId)).status).toBe("PENDING");
    expect((await auditOf(r.payment.id)).map((a) => [a.action, a.after?.kind ?? null])).toEqual([["payment.reference_attached", null], ["payment.alert", "CHARGE_MISSING"]]);
    // Cinco minutos depois, o mesmo problema não volta a encher a auditoria.
    const second = run({ PAYMENTS_GATEWAY: "fake" });
    expect(second.status).toBe(1);
    expect(second.stderr).toBe("");
    expect(second.stdout).toBe(first.stdout);
    expect((await auditOf(r.payment.id)).filter((a) => a.action === "payment.alert")).toHaveLength(1);
  });
});

describe("cash e TPA ao balcão (ADR-049, migração 032)", () => {
  type Manual = typeof import("@/application/billing/manual-payments");
  let manual: Manual;
  beforeAll(async () => {
    manual = await import("@/application/billing/manual-payments");
  });
  const teamNotices = (requestId: string) =>
    rows<{ recipientId: string; actorId: string | null; title: string; body: string }>(`SELECT "recipientId", "actorId", title, body FROM "TeamNotification" WHERE "entityId" = $1`, [requestId]);
  const receipts = (paymentId: string) =>
    rows<{ recipient: string; payload: Record<string, unknown> }>(`SELECT recipient, payload FROM "NotificationEvent" WHERE "entityId" = $1 AND "eventType" = 'payment.receipt'`, [paymentId]);
  const manualRow = (paymentId: string) =>
    rows<{ provider: string; method: string; status: string; providerRef: string | null; confirmedById: string | null; feeMinor: string; netMinor: string; capturedAt: Date | null }>(
      `SELECT provider::text, method::text, status::text, "providerRef", "confirmedById", "feeMinor"::text, "netMinor"::text, "capturedAt" FROM "Payment" WHERE id = $1`, [paymentId]);
  const paidInput = (extra: Record<string, unknown> = {}) => ({
    clientId: A.clientId, projectId: A.projectId, description: "Fotos no estúdio", amount: "4.000", idempotencyKey: key(), method: "CASH", ...extra,
  });

  it("novo pedido em cash: pedido pago, débito e crédito, pagamento confirmado por quem registou, auditoria crítica, evento, aviso e comprovativo", async () => {
    const calls = gateway.calls.createCharge;
    const r = await manual.createPaidRequest(deps, actorOf(A), paidInput(), request);
    expect(r).toMatchObject({ ok: true, replayed: false, method: "CASH" });
    if (!r.ok) return;
    expect(gateway.calls.createCharge).toBe(calls);
    expect((await requestOf(r.requestId)).status).toBe("PAID");
    expect((await requestOf(r.requestId)).paidAt).toBeInstanceOf(Date);
    expect(await balanceOf(r.requestId)).toBe(0n);
    const [payment] = await paymentsOf(r.requestId);
    expect(await manualRow(payment!.id)).toEqual([expect.objectContaining({
      provider: "CASH", method: "CASH", status: "CAPTURED", providerRef: null, confirmedById: A.userId, feeMinor: "0", netMinor: "400000",
    })]);
    const audit = (await auditOf(payment!.id)).find((a) => a.action === "payment.manual_confirmed");
    expect(audit).toMatchObject({ actorId: A.userId, actorType: "USER", severity: "CRITICAL", reason: "Pago em cash ao balcão", ip: "10.9.0.1" });
    expect(audit!.after).toMatchObject({ method: "CASH", slip: null, amountMinor: "400000", requestStatus: "PAID" });
    expect((await eventsOf(payment!.id)).map((e) => [e.eventType, e.payload.method])).toEqual([["PaymentCaptured", "CASH"]]);
    // A titular registou e é a única da organização: não recebe aviso de si própria.
    expect(await teamNotices(r.requestId)).toEqual([]);
    const queued = await receipts(payment!.id);
    expect(queued).toHaveLength(1);
    expect(queued[0]!.payload).toMatchObject({ method: "CASH", slip: null, entity: null, reference: null, receiptNumber: payment!.merchantRef });
    const { readReceiptFacts } = await import("@/application/billing/payment-receipts");
    expect(readReceiptFacts(queued[0]!.payload)).toMatchObject({ method: "CASH" });

    // Repetir o envio devolve o mesmo pedido, sem segundo pagamento.
    const again = await manual.createPaidRequest(deps, actorOf(A), { ...paidInput(), idempotencyKey: (await rows<{ k: string }>(`SELECT "idempotencyKey" AS k FROM "Payment" WHERE id = $1`, [payment!.id]))[0]!.k }, request);
    expect(again).toMatchObject({ ok: true, replayed: true, requestId: r.requestId });
    expect(await paymentsOf(r.requestId)).toHaveLength(1);
  });

  it("TPA num pedido por referência: o pedido fica pago, a referência continua pendente; paga depois, entra com alerta", async () => {
    const r = await create();
    expect(r.payment.status).toBe("PENDING");
    const slip = `T${randomBytes(4).toString("hex").toUpperCase()}`;
    const done = await manual.recordManualPayment(deps, actorOf(A), { requestId: r.requestId, method: "POS_TERMINAL", slip: slip.toLowerCase(), idempotencyKey: key() }, request);
    expect(done).toEqual({ ok: true, replayed: false, method: "POS_TERMINAL" });
    expect((await requestOf(r.requestId)).status).toBe("PAID");
    const [reference, tpa] = await paymentsOf(r.requestId);
    expect(reference!.status).toBe("PENDING");
    expect(await manualRow(tpa!.id)).toEqual([expect.objectContaining({ provider: "POS_TERMINAL", method: "CARD_LOCAL", providerRef: slip, confirmedById: A.userId })]);
    expect((await auditOf(tpa!.id)).find((a) => a.action === "payment.manual_confirmed")!.reason).toBe(`Pago por TPA ao balcão, talão n.º ${slip}`);
    expect((await receipts(tpa!.id))[0]!.payload).toMatchObject({ method: "POS_TERMINAL", slip });

    const view = await requests.readPaymentRequest(deps, actorOf(A), r.requestId);
    expect(view.ok && view.request.payments.map((p) => [p.method, p.slip, p.confirmedByName])).toEqual([["POS_TERMINAL", slip, "Dona pa"], ["REFERENCE", null, null]]);
    expect(view.ok && view.request.canRecordManualPayment).toBe(false);

    // O mesmo talão noutro pedido é recusado com uma mensagem clara.
    const other = await create();
    expect(await manual.recordManualPayment(deps, actorOf(A), { requestId: other.requestId, method: "POS_TERMINAL", slip, idempotencyKey: key() }, request))
      .toMatchObject({ ok: false, code: "conflict" });

    // O cliente paga também a referência: o crédito entra e o pedido fica com o alerta «pago outra vez».
    gateway.pay(r.payment.merchantRef);
    await verifier.verifyByMerchantRef(deps, r.payment.merchantRef);
    expect((await lastPaymentOf(r.requestId)).status).toBe("CAPTURED");
    expect(alerts.filter((a) => a.paymentId === r.payment.id).map((a) => a.kind)).toEqual(["PAID_TWICE"]);
  });

  it("o aviso «pago, por facturar» vai para os outros, com quem registou como autor", async () => {
    const financeId = id();
    await admin.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Fábio Neto', $2, now())`, [financeId, `fn-${financeId}@exemplo.ao`]);
    const membership = id();
    await admin.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'FINANCE_MANAGER', now())`, [membership, A.orgId, financeId]);
    try {
      const r = await manual.createPaidRequest(deps, actorOf(A), paidInput({ method: "POS_TERMINAL", slip: `N${randomBytes(4).toString("hex")}` }), request);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(await teamNotices(r.requestId)).toEqual([{
        recipientId: financeId, actorId: A.userId, title: "Pago, por facturar: Ana Paula Domingos · Kz 4.000",
        body: "«Fotos no estúdio» foi pago por TPA, ao balcão. Emita a factura no VN INVOICE.",
      }]);
    } finally {
      await admin.query(`UPDATE "Membership" SET "isActive" = false WHERE id = $1`, [membership]);
    }
  });

  it("dois registos ao mesmo tempo no mesmo pedido: um só fica; o outro vê o pedido já pago", async () => {
    const r = await create();
    const results = await Promise.all([0, 1].map(() => manual.recordManualPayment(deps, actorOf(A), { requestId: r.requestId, method: "CASH", idempotencyKey: key() }, request)));
    expect(results.filter((x) => x.ok)).toHaveLength(1);
    expect(results.filter((x) => !x.ok)).toEqual([{ ok: false, code: "not_open" }]);
    expect((await ledgerOf(r.requestId)).filter((e) => e.entryType === "PAYMENT_RECEIVED")).toHaveLength(1);
  });

  it("o pedido de outra organização não existe para quem regista; um pedido cancelado não se dá por pago", async () => {
    const b = await create(B);
    expect(await manual.recordManualPayment(deps, actorOf(A), { requestId: b.requestId, method: "CASH", idempotencyKey: key() }, request)).toEqual({ ok: false, code: "not_found" });
    const a = await create();
    await requests.cancelPaymentRequest(deps, actorOf(A), { requestId: a.requestId, reason: "O cliente desistiu da sessão" }, request);
    expect(await manual.recordManualPayment(deps, actorOf(A), { requestId: a.requestId, method: "CASH", idempotencyKey: key() }, request)).toEqual({ ok: false, code: "not_open" });
  });
});
