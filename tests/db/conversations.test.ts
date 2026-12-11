// Caixa de atendimento da equipa (ADR-048, Etapa 1) no Postgres real com RLS: os casos de uso com a camada de dados
// verdadeira (PrismaConversationStore), a guarda da migração 029 (quem responde, quem marca como lido, quem muda o
// estado de um pedido), a auditoria sem o texto, os avisos panel_change, o IDOR entre organizações e o rollback da 029.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ConversationDeps, TeamActor } from "@/application/conversations/ports";
import type { RequestContext } from "@/application/identity/ports";
import type { ClientScope, PortalStore } from "@/application/portal/ports";
import type { Role } from "@/domain/identity/permissions";
import { SQLSTATE, connect, freshDatabase, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

type UseCases = typeof import("@/application/conversations/inbox");

let owner: pg.Client;
let app: pg.Client;
let uc: UseCases;
let deps: ConversationDeps;
let portal: PortalStore;
let A: Tenant;
let B: Tenant;
let clientA2: string, projA: string, projA2: string;
let userA: string, userA2: string;
let ownerA: TeamActor, admin: TeamActor, manager: TeamActor, sales2: TeamActor, producer: TeamActor, outsider: TeamActor, content: TeamActor, ownerB: TeamActor;
let sA: ClientScope, sA2: ClientScope;
let seq = 0;

const iso = () => new Date().toISOString();
const REQ: RequestContext = { headers: new Headers(), ip: "198.51.100.7", userAgent: "vitest" };
const team = (t: Tenant, userId: string, role: Role): TeamActor => ({ userId, organizationId: t.orgId, role, grants: [] });

async function member(t: Tenant, role: Role, label: string, isActive = true): Promise<string> {
  const userId = await newUser(owner, label);
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, isActive, updatedAt: iso() });
  return userId;
}

async function clientUser(t: Tenant, clientId: string, label: string): Promise<string> {
  const userId = await newUser(owner, label);
  await insert(owner, "ClientUser", { id: id(), organizationId: t.orgId, clientId, userId, isPrimary: true });
  return userId;
}

async function project(t: Tenant, clientId: string, assigned: string[] = []): Promise<string> {
  const projectId = id();
  await insert(owner, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `AT-${++seq}-${projectId.slice(0, 6)}`, name: `Projecto AT ${seq}`, type: "AUDIOVISUAL_PRODUCTION", updatedAt: iso() });
  for (const userId of assigned) await insert(owner, "ProjectAssignment", { id: id(), organizationId: t.orgId, projectId, userId, assignedById: t.ownerUserId });
  return projectId;
}

/** Escrita directa pelo papel da aplicação, com a sessão de `sessionUser`: o que a base aceita a quem passe à frente da aplicação. */
const rawMessage = (t: Tenant, sessionUser: string, authorId: string, clientId: string, projectId: string, body = "directo") =>
  inTenant(app, t.orgId, sessionUser, () => insert(app, "ClientProjectMessage", { id: id(), organizationId: t.orgId, clientId, projectId, authorId, body }));
const rawRead = (t: Tenant, sessionUser: string, messageId: string) =>
  inTenant(app, t.orgId, sessionUser, () => app.query(`UPDATE "ClientProjectMessage" SET "readAt" = now() WHERE id = $1`, [messageId]));
const rawStatus = (t: Tenant, sessionUser: string, requestId: string, status: string) =>
  inTenant(app, t.orgId, sessionUser, () => app.query(`UPDATE "ClientServiceRequest" SET status = $2, "updatedAt" = now() WHERE id = $1`, [requestId, status]));

const message = async (messageId: string) => (await owner.query<{ fromClient: boolean; authorId: string; readAt: Date | null }>(
  `SELECT "fromClient", "authorId", "readAt" FROM "ClientProjectMessage" WHERE id = $1`, [messageId])).rows[0]!;
const audits = async (action: string, entityId: string) => (await owner.query<{ actorId: string; before: unknown; after: Record<string, unknown> }>(
  `SELECT "actorId", before, after FROM "AuditLog" WHERE action = $1 AND "entityId" = $2 ORDER BY at`, [action, entityId])).rows;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");
  app = await connect("app");
  uc = await import("@/application/conversations/inbox");
  const { PrismaConversationStore } = await import("@/infra/conversations/store");
  const { PrismaPortalStore } = await import("@/infra/portal/store");
  deps = { store: new PrismaConversationStore() };
  portal = new PrismaPortalStore();

  A = await seedTenant(owner, "atendimento-a");
  B = await seedTenant(owner, "atendimento-b");
  // A empresa A tem gestor de conta (o comercial «manager»); a A2 não tem, e conta todo o Financeiro e comercial.
  clientA2 = id();
  await insert(owner, "Client", { id: clientA2, organizationId: A.orgId, name: "Empresa A2", email: `a2-${clientA2}@exemplo.ao`, updatedAt: iso() });
  const ids = {
    admin: await member(A, "ADMIN", "at-admin"),
    manager: await member(A, "FINANCE_MANAGER", "at-gestor"),
    sales2: await member(A, "FINANCE_MANAGER", "at-comercial"),
    producer: await member(A, "PRODUCER", "at-produtora"),
    outsider: await member(A, "PRODUCER", "at-de-fora"),
    content: await member(A, "CONTENT_MANAGER", "at-conteudo"),
    former: await member(A, "PRODUCER", "at-antiga", false),
  };
  await insert(owner, "ClientAccountManager", { id: id(), organizationId: A.orgId, clientId: A.clientId, userId: ids.manager, assignedById: A.ownerUserId, updatedAt: iso() });
  projA = await project(A, A.clientId, [ids.producer, ids.former]);
  projA2 = await project(A, clientA2);
  userA = await clientUser(A, A.clientId, "at-cliente-a");
  userA2 = await clientUser(A, clientA2, "at-cliente-a2");
  ownerA = team(A, A.ownerUserId, "OWNER");
  admin = team(A, ids.admin, "ADMIN");
  manager = team(A, ids.manager, "FINANCE_MANAGER");
  sales2 = team(A, ids.sales2, "FINANCE_MANAGER");
  producer = team(A, ids.producer, "PRODUCER");
  outsider = team(A, ids.outsider, "PRODUCER");
  content = team(A, ids.content, "CONTENT_MANAGER");
  ownerB = team(B, B.ownerUserId, "OWNER");
  sA = { organizationId: A.orgId, clientId: A.clientId, userId: userA };
  sA2 = { organizationId: A.orgId, clientId: clientA2, userId: userA2 };
});

afterAll(async () => {
  await owner?.end();
  await app?.end();
});

describe("a caixa de cada um (ADR-048 §3.2)", () => {
  let msgA: string;

  it("o cliente escreve nos dois projectos; cada pessoa vê só as conversas que lhe cabem", async () => {
    msgA = (await portal.postProjectMessage(sA, projA, "Bom dia, quando fica pronta a primeira versão?", REQ))!.id;
    await portal.postProjectMessage(sA2, projA2, "Precisamos de mudar a data da sessão.", REQ);
    const seen = async (a: TeamActor) => { const r = await uc.listInbox(deps, a); return r.ok ? r.items.map((i) => [i.key.kind === "project" ? i.key.projectId : `c:${i.key.clientId}`, i.unread, i.canReply]) : r.code; };
    expect(await seen(ownerA)).toEqual(expect.arrayContaining([[projA, 1, true], [projA2, 1, true]]));
    expect(await seen(admin)).toEqual(expect.arrayContaining([[projA, 1, false], [projA2, 1, false]]));
    expect(await seen(manager)).toEqual(expect.arrayContaining([[projA, 1, true], [projA2, 1, true]]));
    expect(await seen(sales2)).toEqual([[projA2, 1, true]]);
    expect(await seen(producer)).toEqual([[projA, 1, true]]);
    expect(await seen(outsider)).toEqual([]);
    expect(await seen(content)).toEqual([]);
    expect(await uc.countUnreadConversations(deps, producer)).toBe(1);
    expect(await uc.countUnreadConversations(deps, admin)).toBe(0);
  });

  it("o administrador abre a conversa e lê, mas não marca nada como lido", async () => {
    const r = await uc.openConversation(deps, admin, `p:${projA}`, REQ);
    expect(r.ok && r.view.access).toEqual({ read: true, reply: false, review: true });
    expect(r.ok && r.view.messages.map((m) => m.body)).toEqual(["Bom dia, quando fica pronta a primeira versão?"]);
    expect((await message(msgA)).readAt).toBeNull();
  });

  it("a produtora do projecto abre: as mensagens do cliente ficam lidas, com AuditLog; o cliente vê a hora da leitura", async () => {
    const r = await uc.openConversation(deps, producer, `p:${projA}`, REQ);
    expect(r.ok && r.view.markedRead).toBe(1);
    expect((await message(msgA)).readAt).not.toBeNull();
    expect(await audits("conversation.messages_read", projA)).toEqual([{ actorId: producer.userId, before: null, after: { clientId: A.clientId, projectId: projA, count: 1 } }]);
    // Abrir outra vez não escreve mais nada.
    expect((await uc.openConversation(deps, producer, `p:${projA}`, REQ)).ok).toBe(true);
    expect(await audits("conversation.messages_read", projA)).toHaveLength(1);
    expect(await uc.countUnreadConversations(deps, producer)).toBe(0);
    const forClient = await portal.projectMessages(sA, projA);
    expect(forClient?.find((m) => m.id === msgA)?.readAt).toBeInstanceOf(Date);
  });

  it("o gestor de conta responde: mensagem da equipa em seu nome, AuditLog sem o texto, «Visto» quando o cliente lê", async () => {
    const r = await uc.replyToConversation(deps, manager, `p:${projA}`, "A primeira versão fica pronta na sexta-feira.", REQ);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await message(r.id)).toEqual({ fromClient: false, authorId: manager.userId, readAt: null });
    const logged = await audits("conversation.reply_posted", r.id);
    expect(logged).toEqual([{ actorId: manager.userId, before: null, after: { clientId: A.clientId, projectId: projA, length: 45 } }]);
    expect(JSON.stringify(logged)).not.toContain("sexta");
    await portal.markProjectMessagesRead(sA, projA);
    const view = await uc.openConversation(deps, manager, `p:${projA}`, REQ);
    expect(view.ok && view.view.messages.find((m) => m.id === r.id)?.seenAt).toBeInstanceOf(Date);
  });

  it("o administrador e quem é de fora não respondem pela aplicação", async () => {
    expect(await uc.replyToConversation(deps, admin, `p:${projA}`, "Olá", REQ)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await uc.replyToConversation(deps, outsider, `p:${projA}`, "Olá", REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await uc.replyToConversation(deps, sales2, `p:${projA}`, "Olá", REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await uc.openConversation(deps, content, `p:${projA}`, REQ)).toMatchObject({ ok: false, code: "not_found" });
  });

  it("o aviso de uma mensagem leva à conversa, só para quem a lê", async () => {
    // O aviso da P-26 (gravado com a mensagem) traz o link «Abrir e responder» no painel da pessoa.
    const { PrismaWorkStore } = await import("@/infra/panels/work-store");
    const inbox = await new PrismaWorkStore().listNotifications(producer, 20);
    expect(inbox.items.filter((n) => n.href === `/admin/atendimento/mensagem/${msgA}`)).toHaveLength(1);
    expect(await uc.locateMessage(deps, producer, msgA)).toEqual({ kind: "project", projectId: projA });
    expect(await uc.locateMessage(deps, outsider, msgA)).toBeNull();
  });
});

describe("a base recusa quem passe à frente da aplicação (migração 029)", () => {
  it("só responde quem pode, e em seu nome", async () => {
    expect(await sqlState(() => rawMessage(A, A.ownerUserId, A.ownerUserId, A.clientId, projA))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => rawMessage(A, manager.userId, manager.userId, clientA2, projA2))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => rawMessage(A, sales2.userId, sales2.userId, clientA2, projA2))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => rawMessage(A, producer.userId, producer.userId, A.clientId, projA))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => rawMessage(A, admin.userId, admin.userId, A.clientId, projA))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawMessage(A, outsider.userId, outsider.userId, A.clientId, projA))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawMessage(A, sales2.userId, sales2.userId, A.clientId, projA))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawMessage(A, producer.userId, producer.userId, clientA2, projA2))).toBe(SQLSTATE.insufficientPrivilege);
    // Em nome de outro (a sessão é do titular, o autor é a produtora) ou sem sessão: recusado.
    expect(await sqlState(() => rawMessage(A, A.ownerUserId, producer.userId, A.clientId, projA))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => inTenant(app, A.orgId, null, () => insert(app, "ClientProjectMessage", { id: id(), organizationId: A.orgId, clientId: A.clientId, projectId: projA, authorId: A.ownerUserId, body: "x" })))).toBe(SQLSTATE.insufficientPrivilege);
    // O cliente continua como antes.
    expect(await sqlState(() => rawMessage(A, userA, userA, A.clientId, projA, "do cliente"))).toBe(SQLSTATE.ok);
  });

  it("a mensagem do cliente só a marca como lida quem responde; a da equipa, só a empresa", async () => {
    const fromClient = id();
    await inTenant(app, A.orgId, userA, () => insert(app, "ClientProjectMessage", { id: fromClient, organizationId: A.orgId, clientId: A.clientId, projectId: projA, authorId: userA, body: "por ler" }));
    expect(await sqlState(() => rawRead(A, admin.userId, fromClient))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawRead(A, outsider.userId, fromClient))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawRead(A, userA, fromClient))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawRead(A, producer.userId, fromClient))).toBe(SQLSTATE.ok);
    const fromTeam = id();
    await inTenant(app, A.orgId, A.ownerUserId, () => insert(app, "ClientProjectMessage", { id: fromTeam, organizationId: A.orgId, clientId: A.clientId, projectId: projA, authorId: A.ownerUserId, body: "da equipa" }));
    expect(await sqlState(() => rawRead(A, A.ownerUserId, fromTeam))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawRead(A, userA2, fromTeam))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawRead(A, userA, fromTeam))).toBe(SQLSTATE.ok);
  });
});

describe("pedidos de serviço", () => {
  let reqA: string, reqA2: string;

  it("o cliente faz os pedidos; cada um vê os que lhe cabem", async () => {
    reqA = (await portal.createServiceRequest(sA, { serviceKey: "producao", description: "Vídeo de apresentação da nova loja no Kilamba.", desiredBy: null, projectId: projA }, REQ))!.id;
    reqA2 = (await portal.createServiceRequest(sA2, { serviceKey: "drone", description: "Imagens aéreas do armazém em Viana, para o catálogo.", desiredBy: null, projectId: null }, REQ))!.id;
    const ids = async (a: TeamActor) => { const r = await uc.listServiceRequests(deps, a, null); return r.ok ? r.items.map((i) => i.id).filter((x) => x === reqA || x === reqA2).sort() : r.code; };
    expect(await ids(ownerA)).toEqual([reqA, reqA2].sort());
    expect(await ids(manager)).toEqual([reqA, reqA2].sort());
    expect(await ids(sales2)).toEqual([reqA2]);
    expect(await ids(producer)).toEqual([reqA]);
    expect(await ids(outsider)).toEqual([]);
    const received = await uc.listServiceRequests(deps, ownerA, "RECEIVED");
    expect(received.ok && received.items.some((i) => i.id === reqA)).toBe(true);
    const inReview = await uc.listServiceRequests(deps, ownerA, "IN_REVIEW");
    expect(inReview.ok && inReview.items.some((i) => i.id === reqA)).toBe(false);
  });

  it("o gestor de conta muda o estado, com AuditLog antes e depois; o mesmo estado não escreve", async () => {
    expect(await uc.changeServiceRequestStatus(deps, manager, reqA, "IN_REVIEW", REQ)).toEqual({ ok: true, changed: true });
    expect((await owner.query(`SELECT status::text AS s FROM "ClientServiceRequest" WHERE id = $1`, [reqA])).rows).toEqual([{ s: "IN_REVIEW" }]);
    expect(await audits("service_request.status_changed", reqA)).toEqual([{ actorId: manager.userId, before: { status: "RECEIVED" }, after: { status: "IN_REVIEW", clientId: A.clientId } }]);
    expect(await uc.changeServiceRequestStatus(deps, manager, reqA, "IN_REVIEW", REQ)).toEqual({ ok: true, changed: false });
    expect(await audits("service_request.status_changed", reqA)).toHaveLength(1);
    // O cliente vê o estado novo.
    expect((await portal.serviceRequests(sA)).find((r) => r.id === reqA)?.status).toBe("IN_REVIEW");
  });

  it("sem gestor de conta, o Financeiro e comercial muda o estado; o outro comercial e a produção não", async () => {
    expect(await uc.changeServiceRequestStatus(deps, sales2, reqA2, "ACCEPTED", REQ)).toEqual({ ok: true, changed: true });
    expect(await uc.changeServiceRequestStatus(deps, sales2, reqA, "ACCEPTED", REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await uc.changeServiceRequestStatus(deps, producer, reqA, "ACCEPTED", REQ)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await uc.changeServiceRequestStatus(deps, admin, reqA, "ACCEPTED", REQ)).toEqual({ ok: true, changed: true });
  });

  it("a base recusa a mudança de estado a quem não a pode fazer", async () => {
    expect(await sqlState(() => rawStatus(A, sales2.userId, reqA, "DECLINED"))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawStatus(A, producer.userId, reqA, "DECLINED"))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawStatus(A, userA, reqA, "DECLINED"))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => inTenant(app, A.orgId, null, () => app.query(`UPDATE "ClientServiceRequest" SET status = 'DECLINED' WHERE id = $1`, [reqA])))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => rawStatus(A, manager.userId, reqA, "DECLINED"))).toBe(SQLSTATE.ok);
    // Mexer só no updatedAt (sem mudar o estado) não é uma mudança de estado.
    expect(await sqlState(() => inTenant(app, A.orgId, producer.userId, () => app.query(`UPDATE "ClientServiceRequest" SET "updatedAt" = now() WHERE id = $1`, [reqA])))).toBe(SQLSTATE.ok);
  });
});

describe("IDOR entre organizações", () => {
  it("o titular de B não lê nem escreve nas conversas e nos pedidos de A", async () => {
    expect(await uc.openConversation(deps, ownerB, `p:${projA}`, REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await uc.replyToConversation(deps, ownerB, `p:${projA}`, "intruso", REQ)).toMatchObject({ ok: false, code: "not_found" });
    const reqA = (await owner.query<{ id: string }>(`SELECT id FROM "ClientServiceRequest" WHERE "organizationId" = $1 LIMIT 1`, [A.orgId])).rows[0]!.id;
    expect(await uc.openServiceRequest(deps, ownerB, reqA)).toMatchObject({ ok: false, code: "not_found" });
    expect(await uc.changeServiceRequestStatus(deps, ownerB, reqA, "ACCEPTED", REQ)).toMatchObject({ ok: false, code: "not_found" });
    const msg = (await owner.query<{ id: string }>(`SELECT id FROM "ClientProjectMessage" WHERE "organizationId" = $1 LIMIT 1`, [A.orgId])).rows[0]!.id;
    expect(await uc.locateMessage(deps, ownerB, msg)).toBeNull();
    const inbox = await uc.listInbox(deps, ownerB);
    expect(inbox.ok && inbox.items.some((i) => i.key.kind === "project" && i.key.projectId === projA)).toBe(false);
    const requests = await uc.listServiceRequests(deps, ownerB, null);
    expect(requests.ok && requests.items.some((i) => i.id === reqA)).toBe(false);
    expect((await owner.query(`SELECT count(*)::int AS n FROM "ClientProjectMessage" WHERE body = 'intruso'`)).rows[0].n).toBe(0);
  });
});

describe("avisos panel_change (ADR-038)", () => {
  it("uma mensagem e uma mudança de estado acordam os painéis da organização, só com o id dela", async () => {
    const listener = await connect("owner");
    const heard: string[] = [];
    listener.on("notification", (m) => { if (m.channel === "panel_change" && m.payload) heard.push(m.payload); });
    await listener.query("LISTEN panel_change");
    try {
      await portal.postProjectMessage(sA, projA, "Mais uma pergunta sobre a entrega.", REQ);
      const end = Date.now() + 4_000;
      while (!heard.includes(A.orgId) && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
      expect(heard).toContain(A.orgId);
      expect(heard.every((p) => p === A.orgId || /^[a-z0-9-]+$/i.test(p))).toBe(true);
      expect(heard.some((p) => p.includes("pergunta"))).toBe(false);
    } finally {
      await listener.end();
    }
  });
});

describe("rollback da base (docs/migrations/029)", () => {
  it("o SQL documentado aplica-se numa base descartável e volta à guarda da 022", async () => {
    const down = /```sql\n([\s\S]*?)```/.exec(readFileSync("docs/migrations/029-conversa-atendimento.md", "utf8"))?.[1] ?? "";
    expect(down).toMatch(/^BEGIN;/);
    const fresh = await freshDatabase();
    const c = new pg.Client({ connectionString: fresh.ownerUrl });
    await c.connect();
    try {
      await c.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('o029', 'T', 't029@exemplo.invalid', now()), ('a029', 'A', 'a029@exemplo.invalid', now())`);
      const org = (await c.query<{ id: string }>(`SELECT app_create_organization('R', 'r029', 'o029') AS id`)).rows[0]!.id;
      await c.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "grantedPermissions", "updatedAt") VALUES ('ma029', $1, 'a029', 'ADMIN', '{conversation:reply,task:assign}', now())`, [org]);
      const count = async (sql: string) => Number((await c.query<{ n: string }>(sql)).rows[0]!.n);
      const triggers = `SELECT count(*) AS n FROM pg_trigger WHERE tgname IN ('ClientProjectMessage_panel_change', 'ClientServiceRequest_panel_change', 'ClientServiceRequest_review_guard')`;
      const functions = `SELECT count(*) AS n FROM pg_proc WHERE proname IN ('conversation_account_manager', 'conversation_can_reply', 'service_request_can_review', 'client_service_request_review_guard')`;
      expect(await count(triggers)).toBe(3);
      expect(await count(functions)).toBe(4);
      await c.query(down);
      expect(await count(triggers)).toBe(0);
      expect(await count(functions)).toBe(0);
      expect(await count(`SELECT count(*) AS n FROM "_prisma_migrations" WHERE migration_name = '20261210090000_conversa_atendimento'`)).toBe(0);
      expect((await c.query(`SELECT prosrc FROM pg_proc WHERE proname = 'client_project_message_guard'`)).rows[0].prosrc).not.toContain("conversation_can_reply");
      // As concessões das permissões novas saem; as outras ficam. O catálogo deixa de as aceitar.
      expect((await c.query(`SELECT "grantedPermissions" AS g FROM "Membership" WHERE id = 'ma029'`)).rows[0].g).toEqual(["task:assign"]);
      expect(await sqlState(() => c.query(`UPDATE "Membership" SET "grantedPermissions" = '{conversation:read}' WHERE id = 'ma029'`))).toBe(SQLSTATE.check);
    } finally {
      await c.end();
      await fresh.drop();
    }
  });
});
