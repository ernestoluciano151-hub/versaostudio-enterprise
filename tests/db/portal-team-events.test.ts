// Eventos da Área do Cliente para a equipa (ADR-042 §4, Fase 6) no Postgres real com RLS: cada escrita do cliente
// grava um DomainEvent na mesma transacção do AuditLog, com os destinatários resolvidos (gestor de conta e equipa do
// projecto, só membros activos), sem o texto do cliente. Se a acção falha, não há evento; se o evento falha, a acção
// desfaz-se. O download de uma entrega só avisa para ficheiros de entregáveis visíveis da empresa.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ClientScope, PortalStore } from "@/application/portal/ports";
import type { RequestContext } from "@/application/identity/ports";
import { connect, id, inTenant, insert, newUser, seedTenant, type Tenant } from "./helpers";

let owner: pg.Client;
let app: pg.Client;
let store: PortalStore;
let A: Tenant;
let B: Tenant;
let clientA2: string;
let userA: string, userA2: string, manager: string, producer: string, former: string, sales: string;
let sA: ClientScope, sA2: ClientScope;
let seq = 0;

const iso = (days = 0) => new Date(Date.now() + days * 86_400_000).toISOString();
const REQ: RequestContext = { headers: new Headers(), ip: "198.51.100.9", userAgent: "vitest" };

interface EventRow { eventType: string; aggregateType: string; aggregateId: string; organizationId: string; processedAt: Date | null; payload: Record<string, unknown> }
const events = async (aggregateId: string) => (await owner.query<EventRow>(
  `SELECT "eventType", "aggregateType", "aggregateId", "organizationId", "processedAt", payload FROM "DomainEvent" WHERE "aggregateId" = $1 ORDER BY "occurredAt", id`, [aggregateId])).rows;
const auditCount = async (entityId: string) => Number((await owner.query(`SELECT count(*) FROM "AuditLog" WHERE "entityId" = $1`, [entityId])).rows[0].count);
interface NoticeRow { recipientId: string; actorId: string | null; kind: string; title: string; body: string | null; entityType: string | null; readAt: Date | null }
const notices = async (entityId: string) => (await owner.query<NoticeRow>(
  `SELECT "recipientId", "actorId", kind::text AS kind, title, body, "entityType", "readAt" FROM "TeamNotification" WHERE "entityId" = $1 ORDER BY "recipientId"`, [entityId])).rows;
const sorted = (ids: string[]) => [...ids].sort();
const eventsFor = async (clientId: string) => Number((await owner.query(`SELECT count(*) FROM "DomainEvent" WHERE payload->>'clientId' = $1`, [clientId])).rows[0].count);

async function clientUser(t: Tenant, clientId: string, label: string): Promise<string> {
  const userId = await newUser(owner, label);
  await insert(owner, "ClientUser", { id: id(), organizationId: t.orgId, clientId, userId, isPrimary: true });
  return userId;
}

async function member(t: Tenant, role: string, label: string): Promise<string> {
  const userId = await newUser(owner, label);
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, updatedAt: iso() });
  return userId;
}

async function project(t: Tenant, clientId: string, team: string[] = []): Promise<string> {
  const projectId = id();
  await insert(owner, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `EV-${++seq}-${projectId.slice(0, 6)}`, name: "Projecto", type: "AUDIOVISUAL_PRODUCTION", updatedAt: iso() });
  for (const userId of team) await insert(owner, "ProjectAssignment", { id: id(), organizationId: t.orgId, projectId, userId, assignedById: t.ownerUserId });
  return projectId;
}

async function proposal(t: Tenant, clientId: string): Promise<string> {
  const proposalId = id();
  await insert(owner, "Proposal", {
    id: proposalId, organizationId: t.orgId, number: `EV-${++seq}`, version: 1, clientId, title: "Proposta", status: "SENT",
    subtotalMinor: "100", totalMinor: "114", validUntil: iso(10), content: "{}", createdById: t.ownerUserId, sentAt: iso(-1), updatedAt: iso(),
  });
  return proposalId;
}

/** Um ficheiro num entregável (ou fora de um), de um projecto. */
async function deliveredFile(t: Tenant, clientId: string, projectId: string, deliverable: "PUBLISHED" | "DRAFT" | null): Promise<string> {
  let deliverableId: string | null = null;
  if (deliverable) {
    deliverableId = id();
    await insert(owner, "Deliverable", { id: deliverableId, organizationId: t.orgId, projectId, title: "Entrega", status: deliverable, publishedAt: deliverable === "PUBLISHED" ? iso() : null, updatedAt: iso() });
  }
  const fileId = id();
  await insert(owner, "FileObject", {
    id: fileId, organizationId: t.orgId, projectId, clientId, deliverableId, bucket: "b", storageKey: `org/${t.orgId}/files/${fileId}`,
    fileName: "Final.mp4", mimeType: "video/mp4", kind: "VIDEO", sizeBytes: "100", uploadedById: t.ownerUserId,
  });
  return fileId;
}

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");
  app = await connect("app");
  const { PrismaPortalStore } = await import("@/infra/portal/store");
  store = new PrismaPortalStore();

  A = await seedTenant(owner, "eventos-a");
  B = await seedTenant(owner, "eventos-b");
  clientA2 = id();
  await insert(owner, "Client", { id: clientA2, organizationId: A.orgId, name: "Empresa A2", email: `a2-${clientA2}@exemplo.ao`, updatedAt: iso() });
  userA = await clientUser(A, A.clientId, "ev-a");
  userA2 = await clientUser(A, clientA2, "ev-a2");
  manager = await member(A, "FINANCE_MANAGER", "ev-comercial");
  producer = await member(A, "PRODUCER", "ev-produtor");
  former = await member(A, "PRODUCER", "ev-antigo");
  sales = await member(A, "FINANCE_MANAGER", "ev-financeiro");
  await insert(owner, "ClientAccountManager", { id: id(), organizationId: A.orgId, clientId: A.clientId, userId: manager, assignedById: A.ownerUserId, updatedAt: iso() });
  sA = { organizationId: A.orgId, clientId: A.clientId, userId: userA };
  sA2 = { organizationId: A.orgId, clientId: clientA2, userId: userA2 };
});

afterAll(async () => {
  await owner?.end();
  await app?.end();
});

describe("um evento por acção do cliente, com o AuditLog", () => {
  it("novo pedido: request.created, com o gestor de conta e sem a descrição", async () => {
    const created = await store.createServiceRequest(sA, { serviceKey: "drone", description: "Imagens aéreas da nova sede em Talatona.", desiredBy: null, projectId: null }, REQ);
    const ev = await events(created!.id);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ eventType: "portal.request.created", aggregateType: "ClientServiceRequest", organizationId: A.orgId, processedAt: null });
    expect(ev[0]!.payload).toEqual({
      type: "request.created", clientId: A.clientId, actorId: userA, projectId: null,
      recipients: ["ACCOUNT_MANAGER", "PRODUCER", "OWNER"], accountManagerUserId: manager, projectTeamUserIds: [], subject: { serviceKey: "drone" },
    });
    expect(JSON.stringify(ev[0]!.payload)).not.toContain("Talatona");
    expect(await auditCount(created!.id)).toBe(1);
  });

  it("nova mensagem: message.created, com a equipa activa do projecto e sem o texto", async () => {
    const p = await project(A, A.clientId, [producer, former]);
    await owner.query(`UPDATE "Membership" SET "isActive" = false WHERE "organizationId" = $1 AND "userId" = $2`, [A.orgId, former]);
    const created = await store.postProjectMessage(sA, p, "Podemos antecipar a filmagem para quinta?", REQ);
    const ev = await events(created!.id);
    expect(ev.map((e) => e.eventType)).toEqual(["portal.message.created"]);
    expect(ev[0]!.payload).toMatchObject({ projectId: p, accountManagerUserId: manager, projectTeamUserIds: [producer], subject: {} });
    expect(JSON.stringify(ev[0]!.payload)).not.toContain("quinta");
    expect(await auditCount(created!.id)).toBe(1);
  });

  it("aprovar e pedir alterações: approval.*, com número e versão, sem o comentário", async () => {
    const approved = await proposal(A, A.clientId);
    const changes = await proposal(A, A.clientId);
    expect(await store.respondToProposal(sA, approved, { decision: "approve", comment: null }, REQ)).toBe("ok");
    expect(await store.respondToProposal(sA, changes, { decision: "changes", comment: "Reduzir para dois dias de filmagem." }, REQ)).toBe("ok");
    const [ok] = await events(approved);
    const [ch] = await events(changes);
    expect(ok).toMatchObject({ eventType: "portal.approval.approved", aggregateType: "Proposal" });
    expect(ok!.payload.subject).toMatchObject({ version: 1, hasComment: false });
    expect(ch).toMatchObject({ eventType: "portal.approval.changes_requested" });
    expect(ch!.payload.subject).toMatchObject({ hasComment: true });
    expect(JSON.stringify(ch!.payload)).not.toContain("dois dias");
    expect(await auditCount(approved)).toBe(1);
    expect(await auditCount(changes)).toBe(1);
  });

  it("empresa sem gestor: o evento fica na mesma, para o Titular", async () => {
    const created = await store.createServiceRequest(sA2, { serviceKey: "fotografia", description: "Fotografias da equipa para o site institucional.", desiredBy: null, projectId: null }, REQ);
    const [ev] = await events(created!.id);
    expect(ev!.payload).toMatchObject({ clientId: clientA2, accountManagerUserId: null, recipients: ["ACCOUNT_MANAGER", "PRODUCER", "OWNER"] });
  });
});

describe("sem acção, sem evento; sem evento, sem acção", () => {
  it("proposta já respondida, projecto de outra empresa: nada no outbox", async () => {
    const p = await proposal(A, A.clientId);
    await store.respondToProposal(sA, p, { decision: "approve", comment: null }, REQ);
    expect(await store.respondToProposal(sA, p, { decision: "approve", comment: null }, REQ)).toBe("closed");
    expect(await events(p)).toHaveLength(1);
    const before = await eventsFor(A.clientId);
    const foreign = await project(A, clientA2);
    expect(await store.postProjectMessage(sA, foreign, "Olá", REQ)).toBeNull();
    expect(await eventsFor(A.clientId)).toBe(before);
  });

  it("duas respostas ao mesmo tempo: um só evento", async () => {
    const p = await proposal(A, A.clientId);
    const results = await Promise.all([
      store.respondToProposal(sA, p, { decision: "approve", comment: null }, REQ),
      store.respondToProposal(sA, p, { decision: "approve", comment: null }, REQ),
    ]);
    expect(results.sort()).toEqual(["closed", "ok"]);
    expect(await events(p)).toHaveLength(1);
  });

  it("se o evento não se grava, a mensagem e o AuditLog também não (mesma transacção)", async () => {
    // Uma guarda de teste que recusa os eventos desta empresa (só nesta base descartável).
    const fn = `ev_block_${randomBytes(4).toString("hex")}`;
    await owner.query(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.payload->>'clientId' = '${clientA2}' THEN RAISE EXCEPTION 'evento recusado no teste'; END IF; RETURN NEW; END $$`);
    await owner.query(`CREATE TRIGGER ${fn} BEFORE INSERT ON "DomainEvent" FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
    try {
      const p = await project(A, clientA2);
      await expect(store.postProjectMessage(sA2, p, "Esta mensagem não pode ficar.", REQ)).rejects.toThrow();
      const left = await owner.query(`SELECT id FROM "ClientProjectMessage" WHERE "projectId" = $1`, [p]);
      expect(left.rowCount).toBe(0);
      expect(Number((await owner.query(`SELECT count(*) FROM "AuditLog" WHERE action = 'portal.message_posted' AND after->>'projectId' = $1`, [p])).rows[0].count)).toBe(0);
    } finally {
      await owner.query(`DROP TRIGGER ${fn} ON "DomainEvent"`);
      await owner.query(`DROP FUNCTION ${fn}()`);
    }
  });
});

describe("download de uma entrega", () => {
  it("ficheiro de um entregável publicado da empresa: deliverable.downloaded com a equipa do projecto", async () => {
    const p = await project(A, A.clientId, [producer]);
    const f = await deliveredFile(A, A.clientId, p, "PUBLISHED");
    expect(await store.recordDeliverableDownload(sA, f)).toBe(true);
    const [ev] = await events(f);
    expect(ev).toMatchObject({ eventType: "portal.deliverable.downloaded", aggregateType: "FileObject", organizationId: A.orgId });
    expect(ev!.payload).toMatchObject({ projectId: p, accountManagerUserId: manager, projectTeamUserIds: [producer] });
    expect(ev!.payload.subject).toHaveProperty("deliverableId");
    expect(JSON.stringify(ev!.payload)).not.toContain("Final.mp4");
  });

  it("fora de um entregável, entregável em rascunho, outra empresa ou outra organização: sem evento", async () => {
    const p = await project(A, A.clientId);
    const loose = await deliveredFile(A, A.clientId, p, null);
    const draft = await deliveredFile(A, A.clientId, p, "DRAFT");
    const pA2 = await project(A, clientA2);
    const ofA2 = await deliveredFile(A, clientA2, pA2, "PUBLISHED");
    for (const f of [loose, draft, ofA2]) {
      expect(await store.recordDeliverableDownload(sA, f), f).toBe(false);
      expect(await events(f)).toHaveLength(0);
    }
    const userB = await clientUser(B, B.clientId, "ev-b");
    const pA = await project(A, A.clientId);
    const ofA = await deliveredFile(A, A.clientId, pA, "PUBLISHED");
    expect(await store.recordDeliverableDownload({ organizationId: B.orgId, clientId: B.clientId, userId: userB }, ofA)).toBe(false);
    expect(await events(ofA)).toHaveLength(0);
  });
});

describe("isolamento do outbox", () => {
  it("outra organização não vê os eventos (RLS)", async () => {
    const created = await store.createServiceRequest(sA, { serviceKey: "drone", description: "Mais imagens aéreas para o relatório.", desiredBy: null, projectId: null }, REQ);
    const userB = await clientUser(B, B.clientId, "ev-b2");
    const seen = await inTenant(app, B.orgId, userB, () => app.query(`SELECT 1 FROM "DomainEvent" WHERE "aggregateId" = $1`, [created!.id]));
    expect(seen.rowCount).toBe(0);
    const own = await inTenant(app, A.orgId, userA, () => app.query(`SELECT 1 FROM "DomainEvent" WHERE "aggregateId" = $1`, [created!.id]));
    expect(own.rowCount).toBe(1);
  });
});

// Migração 028 (07/12): em produção, um pedido feito na Área do Cliente não chegou ao comercial nem à produção, porque
// só ficava no outbox. Agora cada acção avisa as pessoas da equipa (TeamNotification), na mesma transacção.
describe("aviso à equipa (TeamNotification)", () => {
  it("novo pedido: o gestor de conta e o titular recebem, com o serviço, a empresa e a descrição", async () => {
    const created = await store.createServiceRequest(sA, { serviceKey: "drone", description: "Imagens aéreas do armazém no Lobito.", desiredBy: new Date("2026-12-20T00:00:00Z"), projectId: null }, REQ);
    const rows = await notices(created!.id);
    expect(rows.map((r) => r.recipientId)).toEqual(sorted([manager, A.ownerUserId]));
    for (const r of rows) {
      expect(r).toMatchObject({ actorId: userA, kind: "CLIENT_REQUEST", entityType: "ClientServiceRequest", readAt: null });
      expect(r.title).toBe("Novo pedido: Imagens Aéreas com Drone · Cliente eventos-a");
      expect(r.body).toContain("Para 20/12/2026.");
      expect(r.body).toContain("Lobito");
    }
  });

  it("empresa sem gestor de conta: todo o Financeiro e comercial e o titular", async () => {
    const created = await store.createServiceRequest(sA2, { serviceKey: "fotografia", description: "Retratos da direcção para o relatório anual.", desiredBy: null, projectId: null }, REQ);
    expect((await notices(created!.id)).map((r) => r.recipientId)).toEqual(sorted([sales, manager, A.ownerUserId]));
  });

  it("mensagem num projecto: a equipa activa do projecto também, quem saiu não", async () => {
    const p = await project(A, A.clientId, [producer, former]);
    await owner.query(`UPDATE "Membership" SET "isActive" = false WHERE "organizationId" = $1 AND "userId" = $2`, [A.orgId, former]);
    const created = await store.postProjectMessage(sA, p, "A filmagem pode passar para sexta de manhã?", REQ);
    const rows = await notices(created!.id);
    expect(rows.map((r) => r.recipientId)).toEqual(sorted([manager, producer, A.ownerUserId]));
    expect(rows[0]).toMatchObject({ kind: "CLIENT_MESSAGE", entityType: "ClientProjectMessage" });
    expect(rows[0]!.title).toMatch(/^Mensagem de Cliente eventos-a · EV-/);
    expect(rows[0]!.body).toContain("sexta de manhã");
  });

  it("resposta a uma proposta: aviso com o comentário", async () => {
    const p = await proposal(A, A.clientId);
    expect(await store.respondToProposal(sA, p, { decision: "changes", comment: "Juntar uma versão vertical para o Instagram." }, REQ)).toBe("ok");
    const rows = await notices(p);
    expect(rows.map((r) => r.recipientId)).toEqual(sorted([manager, A.ownerUserId]));
    expect(rows[0]).toMatchObject({ kind: "CLIENT_APPROVAL", entityType: "Proposal" });
    expect(rows[0]!.title).toMatch(/^Alterações pedidas: proposta EV-\d+ \(versão 1\) · Cliente eventos-a$/);
    expect(rows[0]!.body).toContain("versão vertical");
  });

  it("o download de uma entrega não avisa ninguém", async () => {
    const p = await project(A, A.clientId, [producer]);
    const f = await deliveredFile(A, A.clientId, p, "PUBLISHED");
    expect(await store.recordDeliverableDownload(sA, f)).toBe(true);
    expect(await notices(f)).toEqual([]);
  });

  it("só o destinatário lê o aviso (RLS)", async () => {
    const created = await store.createServiceRequest(sA, { serviceKey: "podcast", description: "Gravar quatro episódios em Janeiro.", desiredBy: null, projectId: null }, REQ);
    const seen = (userId: string) => inTenant(app, A.orgId, userId, async () =>
      Number((await app.query(`SELECT count(*) FROM "TeamNotification" WHERE "entityId" = $1`, [created!.id])).rows[0].count));
    expect(await seen(manager)).toBe(1);
    expect(await seen(producer)).toBe(0);
    expect(await seen(userA)).toBe(0);
  });
});

describe("guarda da notificação: os avisos do cliente", () => {
  const insertNotice = (as: string, values: { recipientId: string; actorId: string | null; kind: string }) =>
    inTenant(app, A.orgId, as, () => app.query(
      `INSERT INTO "TeamNotification" (id, "organizationId", "recipientId", "actorId", kind, title) VALUES ($1, $2, $3, $4, $5::"TeamNotificationKind", 'Teste')`,
      [id(), A.orgId, values.recipientId, values.actorId, values.kind]));

  it("o cliente escreve um aviso do cliente, em seu nome, a um membro activo", async () => {
    await expect(insertNotice(userA, { recipientId: manager, actorId: userA, kind: "CLIENT_MESSAGE" })).resolves.toBeDefined();
  });

  it("o cliente não escreve outros tipos, nem em nome de outro, nem para quem não é da equipa", async () => {
    await expect(insertNotice(userA, { recipientId: manager, actorId: userA, kind: "SYSTEM" })).rejects.toThrow(/autor/);
    await expect(insertNotice(userA, { recipientId: manager, actorId: manager, kind: "CLIENT_REQUEST" })).rejects.toThrow(/aviso do cliente/);
    await expect(insertNotice(userA, { recipientId: manager, actorId: null, kind: "CLIENT_REQUEST" })).rejects.toThrow(/aviso do cliente/);
    await expect(insertNotice(userA, { recipientId: userA2, actorId: userA, kind: "CLIENT_REQUEST" })).rejects.toThrow(/destinatário/);
  });

  it("os tipos do cliente não são da equipa nem do sistema", async () => {
    await expect(insertNotice(producer, { recipientId: manager, actorId: producer, kind: "CLIENT_REQUEST" })).rejects.toThrow(/aviso do cliente/);
    await expect(inTenant(app, A.orgId, null, () => app.query(
      `INSERT INTO "TeamNotification" (id, "organizationId", "recipientId", "actorId", kind, title) VALUES ($1, $2, $3, NULL, 'CLIENT_REQUEST', 'Teste')`,
      [id(), A.orgId, manager]))).rejects.toThrow(/aviso do cliente/);
  });

  it("quem saiu da equipa e é também utilizador de um cliente não escreve avisos do cliente", async () => {
    await insert(owner, "ClientUser", { id: id(), organizationId: A.orgId, clientId: clientA2, userId: former, isPrimary: false });
    await expect(insertNotice(former, { recipientId: manager, actorId: former, kind: "CLIENT_MESSAGE" })).rejects.toThrow(/aviso do cliente/);
  });
});
