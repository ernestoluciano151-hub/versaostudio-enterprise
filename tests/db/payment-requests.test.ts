// Pedido de pagamento (ADR-046, migração 025): as regras que a base impõe, mesmo que a aplicação erre.
// O pedido nasce por pagar e só muda de estado uma vez; «pago» exige um pagamento confirmado; um só pagamento em
// curso por pedido; os movimentos do pedido no livro-razão não se duplicam; cada organização vê só os seus.
import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/domain/identity/permissions";
import { connect, id, inTenant, insert, newUser, seedTenant, SQLSTATE, sqlState, type Tenant } from "./helpers";

let owner: pg.Client;
let app: pg.Client;
let A: Tenant;
let B: Tenant;

const now = () => new Date().toISOString();
const hash = () => createHash("sha256").update(randomBytes(16)).digest("hex");
let seq = 0;
/** 15 letras maiúsculas e algarismos, com o prefixo do site. */
const merchantRef = () => `VD${(++seq).toString().padStart(5, "0")}${randomBytes(4).toString("hex").toUpperCase()}`;

const asOwner = <T>(t: Tenant, work: () => Promise<T>) => inTenant(app, t.orgId, t.ownerUserId, work);
const asSystem = <T>(t: Tenant, work: () => Promise<T>) => inTenant(app, t.orgId, null, work);

interface RequestOptions { t?: Tenant; userId?: string | null; projectId?: string | null; clientId?: string; amountMinor?: string; currency?: string; description?: string; status?: string; createdById?: string }

function requestRow(o: RequestOptions = {}): Record<string, string | null> {
  const t = o.t ?? A;
  return {
    id: id(), organizationId: t.orgId, clientId: o.clientId ?? t.clientId, projectId: o.projectId === undefined ? t.projectId : o.projectId,
    description: o.description ?? "Sessão de fotografia no estúdio", amountMinor: o.amountMinor ?? "2500000", currency: o.currency ?? "AOA",
    codeHash: hash(), createdById: o.createdById ?? t.ownerUserId, updatedAt: now(), ...(o.status ? { status: o.status } : {}),
  };
}

async function newRequest(o: RequestOptions = {}): Promise<string> {
  const t = o.t ?? A;
  const row = requestRow(o);
  await inTenant(app, t.orgId, o.userId === undefined ? t.ownerUserId : o.userId, () => insert(app, "PaymentRequest", row));
  return row.id!;
}

interface PaymentOptions { t?: Tenant; amountMinor?: string; currency?: string; clientId?: string | null; status?: string; merchantRef?: string | null; provider?: string }

/** Um pagamento por referência nasce iniciado (migração 032); o estado pedido chega-se por uma transição permitida. */
async function newPayment(requestId: string | null, o: PaymentOptions = {}): Promise<string> {
  const t = o.t ?? A;
  const paymentId = id();
  const status = o.status ?? "PENDING";
  await asSystem(t, async () => {
    await insert(app, "Payment", {
      id: paymentId, organizationId: t.orgId, clientId: o.clientId === undefined ? t.clientId : o.clientId, provider: o.provider ?? "APPYPAY", method: "MULTICAIXA_REFERENCE",
      amountMinor: o.amountMinor ?? "2500000", currency: o.currency ?? "AOA", status: requestId === null ? status : "INITIATED",
      merchantRef: o.merchantRef === undefined ? merchantRef() : o.merchantRef, paymentRequestId: requestId, updatedAt: now(),
    });
    if (requestId !== null && status !== "INITIATED") await app.query(`UPDATE "Payment" SET "status" = $2, "updatedAt" = now() WHERE id = $1`, [paymentId, status]);
  });
  return paymentId;
}

const setPayment = (paymentId: string, set: string, t: Tenant = A) =>
  asSystem(t, () => app.query(`UPDATE "Payment" SET ${set}, "updatedAt" = now() WHERE id = $1`, [paymentId]));
const capture = (paymentId: string, t: Tenant = A) => setPayment(paymentId, `"status" = 'CAPTURED', "netMinor" = "amountMinor", "capturedAt" = now()`, t);

const setRequest = (requestId: string, set: string, params: unknown[] = [], t: Tenant = A, userId: string | null = t.ownerUserId) =>
  inTenant(app, t.orgId, userId, () => app.query(`UPDATE "PaymentRequest" SET ${set}, "updatedAt" = now() WHERE id = $1`, [requestId, ...params]));
const cancel = (requestId: string, t: Tenant = A, userId: string | null = t.ownerUserId) =>
  setRequest(requestId, `"status" = 'CANCELLED', "cancelledById" = $2, "cancelReason" = 'Cliente desistiu do serviço'`, [userId ?? t.ownerUserId], t, userId);

interface LedgerOptions { t?: Tenant; entryType: string; direction: "DEBIT" | "CREDIT"; amountMinor?: string; currency?: string; paymentRequestId?: string | null; paymentId?: string | null; projectId?: string | null; reversalOfId?: string | null }

async function ledger(o: LedgerOptions): Promise<string> {
  const t = o.t ?? A;
  const entryId = id();
  await asSystem(t, () => insert(app, "LedgerEntry", {
    id: entryId, organizationId: t.orgId, entryType: o.entryType, direction: o.direction, amountMinor: o.amountMinor ?? "2500000", currency: o.currency ?? "AOA",
    paymentRequestId: o.paymentRequestId ?? null, paymentId: o.paymentId ?? null, projectId: o.projectId ?? null, reversalOfId: o.reversalOfId ?? null, description: o.entryType,
  }));
  return entryId;
}

const debit = (requestId: string, o: Partial<LedgerOptions> = {}) => ledger({ entryType: "PAYMENT_REQUESTED", direction: "DEBIT", paymentRequestId: requestId, ...o });
const credit = (paymentId: string, o: Partial<LedgerOptions> = {}) => ledger({ entryType: "PAYMENT_RECEIVED", direction: "CREDIT", paymentId, ...o });

async function request(requestId: string): Promise<{ status: string; paidAt: Date | null; cancelledAt: Date | null; cancelledById: string | null; cancelReason: string | null }> {
  return (await owner.query(`SELECT "status", "paidAt", "cancelledAt", "cancelledById", "cancelReason" FROM "PaymentRequest" WHERE id = $1`, [requestId])).rows[0];
}

async function entry(entryId: string): Promise<{ projectId: string | null; paymentRequestId: string | null }> {
  return (await owner.query(`SELECT "projectId", "paymentRequestId" FROM "LedgerEntry" WHERE id = $1`, [entryId])).rows[0];
}

async function projectBalance(projectId: string, t: Tenant = A): Promise<Record<string, string>> {
  const rows = await asSystem(t, async () => (await app.query<{ currency: string; balanceMinor: string }>(`SELECT currency, "balanceMinor"::text FROM app_project_balance($1)`, [projectId])).rows);
  return Object.fromEntries(rows.map((r) => [r.currency, r.balanceMinor]));
}

async function newProject(t: Tenant = A, clientId: string = t.clientId): Promise<string> {
  const projectId = id();
  await insert(owner, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `PR-${++seq}-${projectId.slice(0, 6)}`, name: "Projecto", type: "PHOTOGRAPHY", updatedAt: now() });
  return projectId;
}

async function newMember(t: Tenant, role: string, grants: string[] = []): Promise<string> {
  const userId = await newUser(owner, `pr-${role.toLowerCase()}-${id().slice(0, 6)}`);
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, isActive: true, updatedAt: now() });
  if (grants.length > 0) await owner.query(`UPDATE "Membership" SET "grantedPermissions" = $1 WHERE "organizationId" = $2 AND "userId" = $3`, [grants, t.orgId, userId]);
  return userId;
}

beforeAll(async () => {
  owner = await connect("owner");
  app = await connect("app");
  A = await seedTenant(app, `pr-${id().slice(0, 6)}`);
  B = await seedTenant(app, `ps-${id().slice(0, 6)}`);
});

afterAll(async () => {
  await app.end();
  await owner.end();
});

describe("estrutura da migração 025", () => {
  it("os enums ganharam os valores novos", async () => {
    const values = async (type: string) => (await owner.query<{ v: string }>(`SELECT e.enumlabel AS v FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 ORDER BY e.enumsortorder`, [type])).rows.map((r) => r.v);
    expect(await values("PaymentProvider")).toContain("APPYPAY");
    expect(await values("LedgerEntryType")).toContain("PAYMENT_REQUESTED");
    expect(await values("PaymentRequestStatus")).toEqual(["OPEN", "PAID", "CANCELLED"]);
  });

  it("os índices únicos e os triggers existem", async () => {
    const indexes = (await owner.query<{ i: string }>(`SELECT indexname AS i FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1) ORDER BY 1`,
      [["LedgerEntry_one_request_credit", "LedgerEntry_one_request_debit", "Payment_merchantRef_key", "Payment_one_open_per_request", "PaymentRequest_codeHash_key"]])).rows.map((r) => r.i);
    expect(indexes).toEqual(["LedgerEntry_one_request_credit", "LedgerEntry_one_request_debit", "PaymentRequest_codeHash_key", "Payment_merchantRef_key", "Payment_one_open_per_request"]);
    const triggers = (await owner.query<{ t: string }>(`SELECT tgname AS t FROM pg_trigger WHERE tgname = ANY($1) ORDER BY 1`, [["PaymentRequest_guard", "Payment_request_link", "Payment_request_method"]])).rows.map((r) => r.t);
    expect(triggers).toEqual(["PaymentRequest_guard", "Payment_request_link", "Payment_request_method"]);
  });

  it("a aplicação não apaga pedidos", async () => {
    const requestId = await newRequest();
    expect(await sqlState(async () => asOwner(A, () => app.query(`DELETE FROM "PaymentRequest" WHERE id = $1`, [requestId])))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(async () => app.query(`TRUNCATE "PaymentRequest" CASCADE`))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("o catálogo das concessões pontuais é o do código, com payment:request", async () => {
    const def = (await owner.query<{ d: string }>(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'Membership_granted_permissions_known'`)).rows[0]!.d;
    const inBase = [...def.matchAll(/'([a-z_]+:[a-z_]+)'/g)].map((m) => m[1]!).sort();
    expect(inBase).toEqual([...PERMISSIONS].sort());
    expect(inBase).toContain("payment:request");
  });
});

describe("criar um pedido", () => {
  it("o titular cria; o pedido nasce por pagar, sem desfecho", async () => {
    const requestId = await newRequest();
    expect(await request(requestId)).toEqual({ status: "OPEN", paidAt: null, cancelledAt: null, cancelledById: null, cancelReason: null });
  });

  it("serve para um serviço avulso, sem projecto", async () => {
    expect(await request(await newRequest({ projectId: null }))).toMatchObject({ status: "OPEN" });
  });

  it("só quem tem payment:request cria, em nome do utilizador da sessão", async () => {
    const producer = await newMember(A, "PRODUCER");
    const admin = await newMember(A, "ADMIN");
    const finance = await newMember(A, "FINANCE_MANAGER");
    const granted = await newMember(A, "PRODUCER", ["payment:request"]);
    for (const userId of [producer, admin]) {
      expect(await sqlState(async () => newRequest({ userId, createdById: userId })), userId).toBe(SQLSTATE.insufficientPrivilege);
    }
    for (const userId of [finance, granted]) {
      expect(await sqlState(async () => newRequest({ userId, createdById: userId })), userId).toBe(SQLSTATE.ok);
    }
    // Em nome de outra pessoa, sem sessão, ou por alguém de outra organização: recusado.
    expect(await sqlState(async () => newRequest({ userId: finance, createdById: A.ownerUserId }))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(async () => newRequest({ userId: null }))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(async () => newRequest({ userId: B.ownerUserId, createdById: B.ownerUserId }))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("não nasce pago nem cancelado", async () => {
    expect(await sqlState(async () => asOwner(A, () => insert(app, "PaymentRequest", { ...requestRow(), status: "PAID", paidAt: now() })))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => asOwner(A, () => insert(app, "PaymentRequest", { ...requestRow(), status: "CANCELLED", cancelledAt: now(), cancelledById: A.ownerUserId, cancelReason: "Motivo com dez letras" })))).toBe(SQLSTATE.check);
  });

  it("montante positivo, moeda ISO, descrição de 3 a 200 caracteres, código SHA-256 único", async () => {
    expect(await sqlState(async () => newRequest({ amountMinor: "0" }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => newRequest({ amountMinor: "-100" }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => newRequest({ currency: "kz" }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => newRequest({ description: "  ab  " }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => newRequest({ description: "a".repeat(201) }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => asOwner(A, () => insert(app, "PaymentRequest", { ...requestRow(), codeHash: "abc" })))).toBe(SQLSTATE.check);
    const row = requestRow();
    await asOwner(A, () => insert(app, "PaymentRequest", row));
    expect(await sqlState(async () => asOwner(A, () => insert(app, "PaymentRequest", { ...requestRow(), codeHash: row.codeHash! })))).toBe(SQLSTATE.unique);
  });

  it("o projecto tem de ser do cliente do pedido", async () => {
    const otherClient = id();
    await insert(owner, "Client", { id: otherClient, organizationId: A.orgId, name: "Outro cliente", email: `outro-${otherClient.slice(0, 6)}@exemplo.ao`, updatedAt: now() });
    const otherProject = await newProject(A, otherClient);
    expect(await sqlState(async () => newRequest({ projectId: otherProject }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => newRequest({ projectId: otherProject, clientId: otherClient }))).toBe(SQLSTATE.ok);
  });

  it("cada organização vê e escreve só os seus pedidos", async () => {
    const requestId = await newRequest();
    const seenByB = await asOwner(B, async () => (await app.query(`SELECT 1 FROM "PaymentRequest" WHERE id = $1`, [requestId])).rows);
    expect(seenByB).toHaveLength(0);
    expect((await app.query(`SELECT 1 FROM "PaymentRequest"`)).rows).toHaveLength(0); // sem contexto: nada
    // B a escrever um pedido na organização A, ou com o cliente e o projecto de A: recusado.
    expect(await sqlState(async () => inTenant(app, B.orgId, B.ownerUserId, () => insert(app, "PaymentRequest", requestRow({ t: A, createdById: B.ownerUserId }))))).toBe(SQLSTATE.rls);
    expect(await sqlState(async () => newRequest({ t: B, clientId: A.clientId, projectId: null }))).toBe(SQLSTATE.foreignKey);
    const updated = await asOwner(B, async () => (await app.query(`UPDATE "PaymentRequest" SET "updatedAt" = now() WHERE id = $1`, [requestId])).rowCount);
    expect(updated).toBe(0);
  });
});

describe("mudar um pedido", () => {
  it("o cliente, o projecto, a descrição, o montante, a moeda e o código não mudam", async () => {
    const requestId = await newRequest();
    const otherProject = await newProject();
    const changes: [string, unknown[]][] = [
      [`"amountMinor" = 1`, []], [`"description" = 'Outra descrição'`, []], [`"currency" = 'USD'`, []], [`"codeHash" = $2`, [hash()]],
      [`"projectId" = $2`, [otherProject]], [`"projectId" = NULL`, []], [`"createdById" = $2`, [await newMember(A, "FINANCE_MANAGER")]], [`"createdAt" = now()`, []],
    ];
    for (const [set, params] of changes) expect(await sqlState(async () => setRequest(requestId, set, params)), set).toBe(SQLSTATE.check);
    expect(await request(requestId)).toMatchObject({ status: "OPEN" });
  });

  it("cancelar: por quem tem payment:request, com motivo; a base escreve a data", async () => {
    const requestId = await newRequest();
    expect(await sqlState(async () => setRequest(requestId, `"status" = 'CANCELLED', "cancelledById" = $2, "cancelReason" = 'curto'`, [A.ownerUserId]))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => setRequest(requestId, `"status" = 'CANCELLED', "cancelledById" = $2`, [A.ownerUserId]))).toBe(SQLSTATE.check);
    const producer = await newMember(A, "PRODUCER");
    expect(await sqlState(async () => cancel(requestId, A, producer))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(async () => setRequest(requestId, `"status" = 'CANCELLED', "cancelledById" = $2, "cancelReason" = 'Cliente desistiu do serviço'`, [producer]))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(async () => setRequest(requestId, `"status" = 'CANCELLED', "cancelledById" = $2, "cancelReason" = 'Cliente desistiu do serviço'`, [A.ownerUserId], A, null))).toBe(SQLSTATE.insufficientPrivilege);
    await cancel(requestId);
    const after = await request(requestId);
    expect(after).toMatchObject({ status: "CANCELLED", cancelledById: A.ownerUserId, cancelReason: "Cliente desistiu do serviço", paidAt: null });
    expect(after.cancelledAt).toBeInstanceOf(Date);
  });

  it("«pago» só com um pagamento confirmado do próprio pedido; a base escreve a data", async () => {
    const requestId = await newRequest();
    const other = await newRequest();
    expect(await sqlState(async () => setRequest(requestId, `"status" = 'PAID'`, [], A, null))).toBe(SQLSTATE.check);
    const paymentId = await newPayment(requestId);
    expect(await sqlState(async () => setRequest(requestId, `"status" = 'PAID'`, [], A, null))).toBe(SQLSTATE.check); // ainda por confirmar
    await capture(await newPayment(other));
    expect(await sqlState(async () => setRequest(requestId, `"status" = 'PAID'`, [], A, null))).toBe(SQLSTATE.check); // confirmado, mas de outro pedido
    await capture(paymentId);
    // Sem utilizador na sessão: é o verificador (webhook ou tarefa) que marca como pago.
    await setRequest(requestId, `"status" = 'PAID'`, [], A, null);
    const after = await request(requestId);
    expect(after).toMatchObject({ status: "PAID", cancelledAt: null });
    expect(after.paidAt).toBeInstanceOf(Date);
  });

  it("um pedido pago ou cancelado não muda mais", async () => {
    const paid = await newRequest();
    await capture(await newPayment(paid));
    await setRequest(paid, `"status" = 'PAID'`, [], A, null);
    expect(await sqlState(async () => cancel(paid))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => setRequest(paid, `"status" = 'OPEN'`))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => setRequest(paid, `"paidAt" = now() - interval '1 day'`))).toBe(SQLSTATE.check);

    const cancelled = await newRequest();
    await cancel(cancelled);
    expect(await sqlState(async () => setRequest(cancelled, `"status" = 'OPEN'`))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => setRequest(cancelled, `"status" = 'PAID'`, [], A, null))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => setRequest(cancelled, `"cancelReason" = 'Outro motivo, reescrito depois'`))).toBe(SQLSTATE.check);
  });

  it("um pedido com pagamento confirmado não se cancela", async () => {
    const requestId = await newRequest();
    await capture(await newPayment(requestId));
    expect(await sqlState(async () => cancel(requestId))).toBe(SQLSTATE.check);
  });
});

describe("pagamento de um pedido", () => {
  it("tem o cliente, o montante e a moeda do pedido, sem factura", async () => {
    const requestId = await newRequest();
    expect(await sqlState(async () => newPayment(requestId, { amountMinor: "2499999" }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => newPayment(requestId, { currency: "USD" }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => newPayment(requestId, { clientId: null }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => newPayment(requestId))).toBe(SQLSTATE.ok);
  });

  it("um só pagamento em curso por pedido; depois de expirar, entra outro", async () => {
    const requestId = await newRequest();
    const first = await newPayment(requestId);
    expect(await sqlState(async () => newPayment(requestId))).toBe(SQLSTATE.unique);
    expect(await sqlState(async () => newPayment(requestId, { status: "INITIATED" }))).toBe(SQLSTATE.unique);
    await setPayment(first, `"status" = 'EXPIRED'`);
    expect(await sqlState(async () => newPayment(requestId))).toBe(SQLSTATE.ok);
  });

  it("um pedido pago ou cancelado não recebe pagamentos novos", async () => {
    const cancelled = await newRequest();
    await cancel(cancelled);
    expect(await sqlState(async () => newPayment(cancelled))).toBe(SQLSTATE.check);
    const paid = await newRequest();
    await capture(await newPayment(paid));
    await setRequest(paid, `"status" = 'PAID'`, [], A, null);
    expect(await sqlState(async () => newPayment(paid))).toBe(SQLSTATE.check);
  });

  it("o identificador tem 15 letras maiúsculas e algarismos, é único e obrigatório no EasyPay", async () => {
    const requestId = await newRequest();
    for (const bad of ["VD123", "vd0000000000001", "VD00000000000-1", "VD0000000000000X"]) {
      expect(await sqlState(async () => newPayment(requestId, { merchantRef: bad })), bad).toBe(SQLSTATE.check);
    }
    expect(await sqlState(async () => newPayment(requestId, { merchantRef: null }))).toBe(SQLSTATE.check);
    const ref = merchantRef();
    await newPayment(requestId, { merchantRef: ref });
    expect(await sqlState(async () => newPayment(await newRequest(), { merchantRef: ref }))).toBe(SQLSTATE.unique);
    expect(await sqlState(async () => newPayment(await newRequest({ t: B }), { t: B, merchantRef: ref }))).toBe(SQLSTATE.unique); // único em todas as organizações
  });

  it("o identificador, o pedido, o montante, a moeda e o cliente não mudam depois", async () => {
    const requestId = await newRequest();
    const other = await newRequest();
    const paymentId = await newPayment(requestId);
    for (const set of [`"merchantRef" = 'VD9999999999999'`, `"merchantRef" = NULL`, `"paymentRequestId" = NULL`, `"amountMinor" = 1`, `"currency" = 'USD'`, `"clientId" = NULL`]) {
      expect(await sqlState(async () => setPayment(paymentId, set)), set).toBe(SQLSTATE.check);
    }
    expect(await sqlState(async () => asSystem(A, () => app.query(`UPDATE "Payment" SET "paymentRequestId" = $2 WHERE id = $1`, [paymentId, other])))).toBe(SQLSTATE.check);
    // Um pagamento antigo, sem pedido, não ganha pedido nem identificador depois.
    expect(await sqlState(async () => asSystem(A, () => app.query(`UPDATE "Payment" SET "paymentRequestId" = $2 WHERE id = $1`, [A.paymentId, other])))).toBe(SQLSTATE.check);
  });

  it("um pagamento não se liga a um pedido de outra organização", async () => {
    const requestOfB = await newRequest({ t: B });
    expect(await sqlState(async () => newPayment(requestOfB))).toBe(SQLSTATE.foreignKey);
  });
});

describe("movimentos do pedido no livro-razão", () => {
  it("o débito herda o projecto do pedido e o saldo do projecto passa a ser a dívida", async () => {
    const projectId = await newProject();
    const requestId = await newRequest({ projectId });
    expect(await projectBalance(projectId)).toEqual({});
    const entryId = await debit(requestId);
    expect(await entry(entryId)).toEqual({ projectId, paymentRequestId: requestId });
    expect(await projectBalance(projectId)).toEqual({ AOA: "2500000" });
  });

  it("um só débito por pedido, com o montante e a moeda do pedido", async () => {
    const requestId = await newRequest({ projectId: await newProject() });
    expect(await sqlState(async () => debit(requestId, { amountMinor: "2400000" }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => debit(requestId, { currency: "USD" }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => debit(requestId, { projectId: await newProject() }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => ledger({ entryType: "PAYMENT_REQUESTED", direction: "CREDIT", paymentRequestId: requestId }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => ledger({ entryType: "PAYMENT_REQUESTED", direction: "DEBIT" }))).toBe(SQLSTATE.check);
    await debit(requestId);
    expect(await sqlState(async () => debit(requestId))).toBe(SQLSTATE.unique);
  });

  it("o crédito do pagamento herda o pedido e o projecto, salda a dívida e não se repete", async () => {
    const projectId = await newProject();
    const requestId = await newRequest({ projectId });
    await debit(requestId);
    const paymentId = await newPayment(requestId);
    await capture(paymentId);
    expect(await sqlState(async () => credit(paymentId, { amountMinor: "2400000" }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => credit(paymentId, { paymentRequestId: await newRequest() }))).toBe(SQLSTATE.check);
    const entryId = await credit(paymentId);
    expect(await entry(entryId)).toEqual({ projectId, paymentRequestId: requestId });
    expect(await projectBalance(projectId)).toEqual({ AOA: "0" });
    // Um aviso repetido do gateway não lança o crédito outra vez.
    expect(await sqlState(async () => credit(paymentId))).toBe(SQLSTATE.unique);
    expect(await projectBalance(projectId)).toEqual({ AOA: "0" });
  });

  it("cancelar estorna o débito: mesmo pedido e projecto, sentido oposto, uma vez", async () => {
    const projectId = await newProject();
    const requestId = await newRequest({ projectId });
    const debitId = await debit(requestId);
    const reversalId = await ledger({ entryType: "ADJUSTMENT", direction: "CREDIT", reversalOfId: debitId });
    expect(await entry(reversalId)).toEqual({ projectId, paymentRequestId: requestId });
    expect(await projectBalance(projectId)).toEqual({ AOA: "0" });
    expect(await sqlState(async () => ledger({ entryType: "ADJUSTMENT", direction: "CREDIT", reversalOfId: debitId }))).toBe(SQLSTATE.unique);
    expect(await sqlState(async () => ledger({ entryType: "ADJUSTMENT", direction: "DEBIT", reversalOfId: reversalId }))).toBe(SQLSTATE.check);
  });

  it("um estorno com outro pedido ou outro montante é recusado", async () => {
    const requestId = await newRequest({ projectId: await newProject() });
    const debitId = await debit(requestId);
    expect(await sqlState(async () => ledger({ entryType: "ADJUSTMENT", direction: "CREDIT", reversalOfId: debitId, paymentRequestId: await newRequest() }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => ledger({ entryType: "ADJUSTMENT", direction: "CREDIT", reversalOfId: debitId, amountMinor: "100" }))).toBe(SQLSTATE.check);
    expect(await sqlState(async () => ledger({ entryType: "ADJUSTMENT", direction: "DEBIT", reversalOfId: debitId }))).toBe(SQLSTATE.check);
  });

  it("um pedido sem projecto não entra no saldo de nenhum projecto", async () => {
    const requestId = await newRequest({ projectId: null });
    const entryId = await debit(requestId);
    expect(await entry(entryId)).toEqual({ projectId: null, paymentRequestId: requestId });
    expect(await sqlState(async () => debit(await newRequest({ projectId: null }), { projectId: A.projectId }))).toBe(SQLSTATE.check);
  });

  it("os movimentos do livro-razão continuam só de acrescentar", async () => {
    const entryId = await debit(await newRequest());
    expect(await sqlState(async () => asSystem(A, () => app.query(`UPDATE "LedgerEntry" SET "amountMinor" = 1 WHERE id = $1`, [entryId])))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(async () => asSystem(A, () => app.query(`DELETE FROM "LedgerEntry" WHERE id = $1`, [entryId])))).toBe(SQLSTATE.insufficientPrivilege);
  });
});

// ── Cash e TPA (ADR-049, migração 032) ──────────────────────────────────────────────────────────

interface ManualOptions {
  t?: Tenant; userId?: string | null; confirmedById?: string | null; provider?: string; method?: string; status?: string; providerRef?: string | null;
  feeMinor?: string; netMinor?: string; merchantRef?: string | null; expiresAt?: string;
}

/** Um pagamento em cash (por defeito) ou TPA, inserido por quem está na sessão, como faz o store. */
async function manualPayment(requestId: string | null, o: ManualOptions = {}): Promise<string> {
  const t = o.t ?? A;
  const userId = o.userId === undefined ? t.ownerUserId : o.userId;
  const provider = o.provider ?? "CASH";
  const paymentId = id();
  await inTenant(app, t.orgId, userId, () => insert(app, "Payment", {
    id: paymentId, organizationId: t.orgId, clientId: t.clientId, provider, method: o.method ?? (provider === "POS_TERMINAL" ? "CARD_LOCAL" : "CASH"),
    amountMinor: "2500000", netMinor: o.netMinor ?? "2500000", feeMinor: o.feeMinor ?? "0", currency: "AOA", status: o.status ?? "CAPTURED",
    providerRef: o.providerRef === undefined ? (provider === "POS_TERMINAL" ? `TPA-${++seq}` : null) : o.providerRef,
    merchantRef: o.merchantRef === undefined ? merchantRef() : o.merchantRef, confirmedById: o.confirmedById === undefined ? userId : o.confirmedById,
    paymentRequestId: requestId, updatedAt: now(), ...(o.expiresAt ? { expiresAt: o.expiresAt } : {}),
  }));
  return paymentId;
}

/** O código e a regra que recusaram, para saber que foi esta regra e não outra. */
async function refusal(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "OK";
  } catch (error) {
    const e = error as { code?: string; constraint?: string };
    return `${e.code ?? "?"}:${e.constraint ?? ""}`;
  }
}

const MANUAL_ACTOR = `${SQLSTATE.insufficientPrivilege}:payment_request_manual_actor`;
const MANUAL_SHAPE = `${SQLSTATE.check}:payment_request_manual_shape`;
const METHOD = `${SQLSTATE.check}:payment_request_method`;
const METHOD_IMMUTABLE = `${SQLSTATE.check}:payment_request_method_immutable`;

describe("cash e TPA num pedido (ADR-049)", () => {
  it("estrutura: o valor novo, a coluna e o guarda", async () => {
    const values = (await owner.query<{ v: string }>(`SELECT e.enumlabel AS v FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'PaymentProvider'`)).rows.map((r) => r.v);
    expect(values).toContain("POS_TERMINAL");
    const column = await owner.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'Payment' AND column_name = 'confirmedById'`);
    expect(column.rowCount).toBe(1);
  });

  it("cash pelo titular: entra confirmado, a base escreve a hora, e o pedido pode ficar pago", async () => {
    const requestId = await newRequest();
    await debit(requestId);
    const paymentId = await manualPayment(requestId);
    const row = (await owner.query(`SELECT status, "capturedAt", "confirmedById", "providerRef" FROM "Payment" WHERE id = $1`, [paymentId])).rows[0];
    expect(row).toMatchObject({ status: "CAPTURED", confirmedById: A.ownerUserId, providerRef: null });
    expect(row.capturedAt).toBeInstanceOf(Date);
    await credit(paymentId);
    await setRequest(requestId, `"status" = 'PAID'`);
    expect((await request(requestId)).status).toBe("PAID");
  });

  it("TPA pelo Financeiro, com talão; ao lado de uma referência ainda pendente", async () => {
    const finance = await newMember(A, "FINANCE_MANAGER");
    const requestId = await newRequest();
    await newPayment(requestId);
    expect(await refusal(() => manualPayment(requestId, { userId: finance, provider: "POS_TERMINAL", providerRef: "000451/26" }))).toBe("OK");
  });

  it("só quem tem payment:override, em nome de quem está na sessão", async () => {
    const requestId = await newRequest();
    const admin = await newMember(A, "ADMIN", ["payment:request", "payment:read"]);
    const producer = await newMember(A, "PRODUCER");
    const finance = await newMember(A, "FINANCE_MANAGER");
    expect(await refusal(() => manualPayment(requestId, { userId: admin }))).toBe(MANUAL_ACTOR);
    expect(await refusal(() => manualPayment(requestId, { userId: producer }))).toBe(MANUAL_ACTOR);
    expect(await refusal(() => manualPayment(requestId, { userId: finance, confirmedById: A.ownerUserId }))).toBe(MANUAL_ACTOR);
    expect(await refusal(() => manualPayment(requestId, { confirmedById: null }))).toBe(MANUAL_ACTOR);
    expect(await sqlState(() => manualPayment(requestId, { userId: null, confirmedById: null }))).toBe(SQLSTATE.insufficientPrivilege);
    const granted = await newMember(A, "ADMIN", ["payment:override"]);
    expect(await refusal(() => manualPayment(requestId, { userId: granted }))).toBe("OK");
  });

  it("entram confirmados, com identificador, sem comissão, com o método e o talão certos", async () => {
    const requestId = await newRequest();
    for (const bad of [
      { status: "PENDING" }, { status: "INITIATED" }, { merchantRef: null }, { feeMinor: "100", netMinor: "2499900" }, { netMinor: "1" },
      { expiresAt: now() }, { method: "CARD_LOCAL" }, { providerRef: "123456" },
      { provider: "POS_TERMINAL", providerRef: null }, { provider: "POS_TERMINAL", providerRef: "ab12" }, { provider: "POS_TERMINAL", providerRef: "12" },
      { provider: "POS_TERMINAL", providerRef: "1".repeat(31) }, { provider: "POS_TERMINAL", method: "CASH" },
    ] satisfies ManualOptions[]) {
      expect(await refusal(() => manualPayment(requestId, bad)), JSON.stringify(bad)).toBe(MANUAL_SHAPE);
    }
    expect(await refusal(() => manualPayment(requestId, { provider: "POS_TERMINAL", providerRef: "AB12-3/9" }))).toBe("OK");
  });

  it("um pedido paga-se por referência, cash ou TPA; a referência nasce iniciada e sem quem confirmou", async () => {
    const requestId = await newRequest();
    for (const provider of ["STRIPE", "EMIS", "BANK_TRANSFER", "INTERNAL_CREDIT"]) {
      expect(await refusal(() => manualPayment(requestId, { provider, method: "CARD_INTERNATIONAL" })), provider).toBe(METHOD);
    }
    const reference = (o: Record<string, string | null>) => asSystem(A, () => insert(app, "Payment", {
      id: id(), organizationId: A.orgId, clientId: A.clientId, provider: "APPYPAY", method: "MULTICAIXA_REFERENCE", amountMinor: "2500000",
      currency: "AOA", merchantRef: merchantRef(), paymentRequestId: requestId, updatedAt: now(), ...o,
    }));
    expect(await refusal(() => reference({ status: "PENDING" }))).toBe(METHOD);
    expect(await refusal(() => reference({ status: "CAPTURED", netMinor: "2500000" }))).toBe(METHOD);
    expect(await refusal(() => reference({ status: "INITIATED", confirmedById: A.ownerUserId }))).toBe(METHOD);
    expect(await refusal(() => reference({ status: "INITIATED", method: "CASH" }))).toBe(METHOD);
    expect(await refusal(() => reference({ status: "INITIATED" }))).toBe("OK");
  });

  it("fora de um pedido nada muda, mas ninguém fica como quem confirmou", async () => {
    expect(await refusal(() => asSystem(A, () => insert(app, "Payment", {
      id: id(), organizationId: A.orgId, provider: "CASH", method: "CASH", amountMinor: "100", netMinor: "100", status: "CAPTURED", capturedAt: now(), updatedAt: now(),
    })))).toBe("OK");
    expect(await refusal(() => manualPayment(null))).toBe(METHOD);
  });

  it("num pedido pago ou cancelado não entra (guarda do pedido)", async () => {
    const cancelled = await newRequest();
    await cancel(cancelled);
    expect(await refusal(() => manualPayment(cancelled))).toBe(`${SQLSTATE.check}:payment_request_link_open`);
  });

  it("depois de criado, a forma, quem confirmou e o talão não mudam", async () => {
    const requestId = await newRequest();
    const tpa = await manualPayment(requestId, { provider: "POS_TERMINAL" });
    const other = await newMember(A, "FINANCE_MANAGER");
    for (const set of [`"providerRef" = 'OUTRO-1'`, `"confirmedById" = '${other}'`, `"provider" = 'CASH', "method" = 'CASH', "providerRef" = NULL`, `"method" = 'CARD_INTERNATIONAL'`]) {
      expect(await refusal(() => setPayment(tpa, set)), set).toBe(METHOD_IMMUTABLE);
    }
    const reference = await newPayment(await newRequest());
    expect(await refusal(() => setPayment(reference, `"confirmedById" = '${other}'`))).toBe(METHOD_IMMUTABLE);
    expect(await refusal(() => setPayment(reference, `"provider" = 'CASH'`))).toBe(METHOD_IMMUTABLE);
    expect(await refusal(() => setPayment(reference, `"providerRef" = 'charge-1'`))).toBe("OK");
  });

  it("o mesmo talão não entra duas vezes", async () => {
    const slip = `DUP-${++seq}`;
    await manualPayment(await newRequest(), { provider: "POS_TERMINAL", providerRef: slip });
    const second = await newRequest();
    expect(await sqlState(() => manualPayment(second, { provider: "POS_TERMINAL", providerRef: slip }))).toBe(SQLSTATE.unique);
  });
});
