// A conversa de atendimento da empresa e os e-mails de aviso (ADR-048, Etapa 2) no Postgres real com RLS: o pedido sem
// projecto abre a conversa de atendimento (§3.1), quem a lê e quem responde (D2), as guardas da migração 030, a tarefa
// dos e-mails com a camada de dados verdadeira (D3, D4, uma vez por hora, nunca com o texto), o IDOR entre
// organizações e o rollback da 030.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ConversationMailer } from "@/application/conversations/notify";
import type { ConversationDeps, TeamActor } from "@/application/conversations/ports";
import type { RequestContext } from "@/application/identity/ports";
import type { ClientScope, PortalStore } from "@/application/portal/ports";
import type { ConversationEmailContent } from "@/domain/conversations/emails";
import type { Role } from "@/domain/identity/permissions";
import { SQLSTATE, connect, freshDatabase, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

type UseCases = typeof import("@/application/conversations/inbox");
type Notify = typeof import("@/application/conversations/notify");
type NotifyStore = typeof import("@/infra/conversations/notify-store");

let owner: pg.Client;
let app: pg.Client;
let uc: UseCases;
let notify: Notify;
let notifyStore: NotifyStore;
let deps: ConversationDeps;
let portal: PortalStore;
let A: Tenant;
let B: Tenant;
let userA: string, userB: string;
let ownerA: TeamActor, manager: TeamActor, sales2: TeamActor, producer: TeamActor, admin: TeamActor, ownerB: TeamActor;
let sA: ClientScope, sB: ClientScope;
let reqId: string, firstMessage: string, reply: string;
/** Um segundo utilizador da empresa A (criado no teste das guardas): também recebe o e-mail do cliente. */
let colleague: string;

const iso = () => new Date().toISOString();
const REQ: RequestContext = { headers: new Headers(), ip: "198.51.100.8", userAgent: "vitest" };
const team = (t: Tenant, userId: string, role: Role): TeamActor => ({ userId, organizationId: t.orgId, role, grants: [] });
const SECRET = "A senha do armazém é 7731";

async function member(t: Tenant, role: Role, label: string): Promise<string> {
  const userId = await newUser(owner, label);
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, isActive: true, updatedAt: iso() });
  return userId;
}

async function clientUser(t: Tenant, label: string): Promise<string> {
  const userId = await newUser(owner, label);
  await insert(owner, "ClientUser", { id: id(), organizationId: t.orgId, clientId: t.clientId, userId, isPrimary: true });
  return userId;
}

/** Recua a hora de uma mensagem, como se tivesse sido escrita há `minutes` minutos (só o dono do esquema). */
const age = (messageId: string, minutes: number) =>
  owner.query(`UPDATE "ClientProjectMessage" SET "createdAt" = now() - make_interval(mins => $2) WHERE id = $1`, [messageId, minutes]);
/** Recua os e-mails já gravados desta conversa, como se a hora tivesse passado. */
const ageEmails = (minutes: number) =>
  owner.query(`UPDATE "ClientConversationEmail" SET "sentAt" = "sentAt" - make_interval(mins => $2) WHERE "organizationId" = $1`, [A.orgId, minutes]);
const emails = async () => (await owner.query<{ recipientId: string; audience: string; lastMessageId: string; projectId: string | null }>(
  `SELECT "recipientId", audience::text AS audience, "lastMessageId", "projectId" FROM "ClientConversationEmail" WHERE "organizationId" = $1 ORDER BY "sentAt"`, [A.orgId])).rows;

function mailbox() {
  const sent: { to: string; content: ConversationEmailContent }[] = [];
  const mailer: ConversationMailer = { configured: true, send: async (to, content) => { sent.push({ to, content }); } };
  return { sent, mailer };
}

const run = (mailer: ConversationMailer) => notify.notifyUnreadConversations({
  store: new notifyStore.PrismaConversationEmailStore("https://app.exemplo.test"), mailer, clock: { now: () => new Date() },
});
const emailOf = async (userId: string) => (await owner.query<{ email: string }>(`SELECT email FROM "User" WHERE id = $1`, [userId])).rows[0]!.email;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");
  app = await connect("app");
  uc = await import("@/application/conversations/inbox");
  notify = await import("@/application/conversations/notify");
  notifyStore = await import("@/infra/conversations/notify-store");
  const { PrismaConversationStore } = await import("@/infra/conversations/store");
  const { PrismaPortalStore } = await import("@/infra/portal/store");
  deps = { store: new PrismaConversationStore() };
  portal = new PrismaPortalStore();

  A = await seedTenant(owner, "atendimento-emp-a");
  B = await seedTenant(owner, "atendimento-emp-b");
  const ids = {
    manager: await member(A, "FINANCE_MANAGER", "ae-gestor"),
    sales2: await member(A, "FINANCE_MANAGER", "ae-comercial"),
    producer: await member(A, "PRODUCER", "ae-produtora"),
    admin: await member(A, "ADMIN", "ae-admin"),
  };
  await insert(owner, "ClientAccountManager", { id: id(), organizationId: A.orgId, clientId: A.clientId, userId: ids.manager, assignedById: A.ownerUserId, updatedAt: iso() });
  // A produtora é da equipa do projecto da empresa: responde lá, não na conversa de atendimento.
  await insert(owner, "ProjectAssignment", { id: id(), organizationId: A.orgId, projectId: A.projectId, userId: ids.producer, assignedById: A.ownerUserId });
  userA = await clientUser(A, "ae-cliente-a");
  userB = await clientUser(B, "ae-cliente-b");
  ownerA = team(A, A.ownerUserId, "OWNER");
  manager = team(A, ids.manager, "FINANCE_MANAGER");
  sales2 = team(A, ids.sales2, "FINANCE_MANAGER");
  producer = team(A, ids.producer, "PRODUCER");
  admin = team(A, ids.admin, "ADMIN");
  ownerB = team(B, B.ownerUserId, "OWNER");
  sA = { organizationId: A.orgId, clientId: A.clientId, userId: userA };
  sB = { organizationId: B.orgId, clientId: B.clientId, userId: userB };
});

afterAll(async () => {
  await owner?.end();
  await app?.end();
});

describe("o pedido sem projecto abre a conversa de atendimento (§3.1, D2)", () => {
  it("o pedido entra como primeira mensagem do cliente, ligada ao pedido, sem projecto", async () => {
    reqId = (await portal.createServiceRequest(sA, { serviceKey: "drone", description: `Imagens aéreas do armazém em Viana. ${SECRET}`, desiredBy: new Date("2027-02-01T00:00:00Z"), projectId: null }, REQ))!.id;
    const rows = (await owner.query<{ id: string; projectId: string | null; fromClient: boolean; authorId: string; body: string }>(
      `SELECT id, "projectId", "fromClient", "authorId", body FROM "ClientProjectMessage" WHERE "requestId" = $1`, [reqId])).rows;
    expect(rows).toHaveLength(1);
    firstMessage = rows[0]!.id;
    expect(rows[0]).toMatchObject({ projectId: null, fromClient: true, authorId: userA });
    expect(rows[0]!.body).toMatch(/^Pedido de serviço: .+\nPara: 01\/02\/2027\n\nImagens aéreas/);
    // A mensagem fica auditada, sem o texto.
    const audit = (await owner.query<{ after: Record<string, unknown> }>(`SELECT after FROM "AuditLog" WHERE action = 'portal.message_posted' AND "entityId" = $1`, [firstMessage])).rows;
    expect(audit).toEqual([{ after: { clientId: A.clientId, projectId: null, requestId: reqId } }]);
    expect(JSON.stringify(audit)).not.toContain(SECRET);
  });

  it("um pedido de um projecto entra na conversa desse projecto", async () => {
    const r = (await portal.createServiceRequest(sA, { serviceKey: "producao", description: "Mais um vídeo curto para o mesmo projecto.", desiredBy: null, projectId: A.projectId }, REQ))!.id;
    expect((await owner.query(`SELECT "projectId" FROM "ClientProjectMessage" WHERE "requestId" = $1`, [r])).rows).toEqual([{ projectId: A.projectId }]);
  });

  it("o cliente vê a conversa de atendimento à parte das dos projectos", async () => {
    const threads = await portal.threads(sA);
    expect(threads.find((t) => t.projectId === null)).toMatchObject({ projectName: null, unread: 0 });
    expect(threads.some((t) => t.projectId === A.projectId)).toBe(true);
    const messages = await portal.projectMessages(sA, null);
    expect(messages?.map((m) => [m.id, m.requestId])).toEqual([[firstMessage, reqId]]);
  });

  it("na caixa da equipa: o gestor de conta e o titular vêem-na; a produtora e o outro comercial não", async () => {
    const service = { kind: "service", clientId: A.clientId };
    const has = async (a: TeamActor) => { const r = await uc.listInbox(deps, a); return r.ok && r.items.some((i) => JSON.stringify(i.key) === JSON.stringify(service)); };
    expect(await has(manager)).toBe(true);
    expect(await has(ownerA)).toBe(true);
    expect(await has(producer)).toBe(false);
    expect(await has(sales2)).toBe(false);
    const item = (await uc.openServiceRequest(deps, manager, reqId));
    expect(item.ok && item.item.conversation).toEqual(service);
    expect(await uc.locateMessage(deps, manager, firstMessage)).toEqual(service);
  });

  it("o gestor de conta abre, marca como lida e responde; o cliente vê a resposta e o «Visto»", async () => {
    const opened = await uc.openConversation(deps, manager, `c:${A.clientId}`, REQ);
    expect(opened.ok && opened.view.markedRead).toBe(1);
    expect(opened.ok && opened.view.requests.map((q) => q.id)).toEqual([reqId]);
    const r = await uc.replyToConversation(deps, manager, `c:${A.clientId}`, "Bom dia. Recebemos o pedido e ligamos hoje.", REQ);
    expect(r.ok).toBe(true);
    reply = r.ok ? r.id : "";
    expect((await owner.query(`SELECT "projectId", "fromClient" FROM "ClientProjectMessage" WHERE id = $1`, [reply])).rows).toEqual([{ projectId: null, fromClient: false }]);
    const forClient = await portal.projectMessages(sA, null);
    expect(forClient?.find((m) => m.id === firstMessage)?.readAt).not.toBeNull();
    expect(await portal.unreadMessages(sA)).toBe(1);
  });

  it("o administrador lê sem responder; a produtora não abre a conversa de atendimento", async () => {
    const r = await uc.openConversation(deps, admin, `c:${A.clientId}`, REQ);
    expect(r.ok && r.view.access).toMatchObject({ read: true, reply: false });
    expect(await uc.openConversation(deps, producer, `c:${A.clientId}`, REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await uc.replyToConversation(deps, producer, `c:${A.clientId}`, "Olá", REQ)).toMatchObject({ ok: false, code: "not_found" });
  });

  it("o cliente responde e marca como lida a resposta, com AuditLog na empresa", async () => {
    expect(await portal.postProjectMessage(sA, null, "Obrigado, fico à espera.", REQ)).toMatchObject({ id: expect.any(String) });
    expect(await portal.markProjectMessagesRead(sA, null)).toBe(1);
    expect(await portal.unreadMessages(sA)).toBe(0);
    const audit = (await owner.query(`SELECT "entityType", "entityId" FROM "AuditLog" WHERE action = 'portal.messages_read' AND "actorId" = $1 ORDER BY at DESC LIMIT 1`, [userA])).rows;
    expect(audit).toEqual([{ entityType: "Client", entityId: A.clientId }]);
  });
});

describe("a base recusa quem passe à frente da aplicação (migração 030)", () => {
  const raw = (t: Tenant, sessionUser: string, values: Record<string, unknown>) =>
    inTenant(app, t.orgId, sessionUser, () => insert(app, "ClientProjectMessage", { id: id(), organizationId: t.orgId, clientId: t.clientId, body: "directo", ...values }));

  it("a produtora não escreve na conversa de atendimento; o gestor de conta sim", async () => {
    expect(await sqlState(() => raw(A, producer.userId, { authorId: producer.userId, projectId: null }))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => raw(A, manager.userId, { authorId: manager.userId, projectId: null }))).toBe(SQLSTATE.ok);
  });

  it("a mensagem de um pedido é de quem o fez, na conversa do pedido, uma só vez", async () => {
    const other = (await portal.createServiceRequest(sA, { serviceKey: "fotografia", description: "Fotos da equipa para o site institucional.", desiredBy: null, projectId: null }, REQ))!.id;
    await owner.query(`DELETE FROM "ClientProjectMessage" WHERE "requestId" = $1`, [other]);
    // Da equipa, no projecto errado, ou de outra pessoa: recusado.
    expect(await sqlState(() => raw(A, manager.userId, { authorId: manager.userId, projectId: null, requestId: other }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => raw(A, userA, { authorId: userA, projectId: A.projectId, requestId: other }))).toBe(SQLSTATE.check);
    colleague = await clientUser(A, "ae-colega");
    expect(await sqlState(() => raw(A, colleague, { authorId: colleague, projectId: null, requestId: other }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => raw(A, userA, { authorId: userA, projectId: null, requestId: other }))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => raw(A, userA, { authorId: userA, projectId: null, requestId: other }))).toBe(SQLSTATE.unique);
  });

  it("uma mensagem sem projecto exige a empresa da organização", async () => {
    expect(await sqlState(() => inTenant(app, A.orgId, userA, () => insert(app, "ClientProjectMessage", {
      id: id(), organizationId: A.orgId, clientId: B.clientId, projectId: null, authorId: userA, body: "x",
    })))).not.toBe(SQLSTATE.ok);
  });
});

describe("os e-mails de aviso (D3, D4)", () => {
  it("só as organizações com mensagens por ler há mais de 15 minutos aparecem na lista da tarefa", async () => {
    const orgs = async () => (await inTenant(app, A.orgId, null, () => app.query<{ organizationId: string }>(`SELECT "organizationId" FROM app_conversation_email_orgs()`))).rows.map((r) => r.organizationId);
    expect(await orgs()).not.toContain(A.orgId);
    await age(reply, 16);
    // A resposta já foi lida pelo cliente: continua fora.
    expect(await orgs()).not.toContain(A.orgId);
  });

  it("ao cliente, uma resposta por ler há 15 minutos; o e-mail não leva o texto e fica gravado", async () => {
    const r = await uc.replyToConversation(deps, manager, `c:${A.clientId}`, `Segue o orçamento. ${SECRET}`, REQ);
    const answer = r.ok ? r.id : "";
    const early = mailbox();
    expect(await run(early.mailer)).toMatchObject({ sent: 0 });
    await age(answer, 16);
    const box = mailbox();
    // Cada pessoa da empresa recebe o seu; a equipa não (nenhuma mensagem do cliente com 30 minutos).
    expect(await run(box.mailer)).toMatchObject({ sent: 2, failed: 0, refused: 0, errors: 0 });
    expect(box.sent.map((e) => e.to).sort()).toEqual([await emailOf(userA), await emailOf(colleague)].sort());
    expect(box.sent[0]!.content.link).toBe("https://app.exemplo.test/cliente/mensagens/atendimento");
    expect(JSON.stringify(box.sent)).not.toContain(SECRET);
    expect(JSON.stringify(box.sent)).not.toContain("orçamento");
    expect((await emails()).sort((a, b) => a.recipientId.localeCompare(b.recipientId))).toEqual(
      [userA, colleague].sort().map((recipientId) => ({ recipientId, audience: "CLIENT", lastMessageId: answer, projectId: null })));
  });

  it("dentro da hora não sai outro, nem pela mesma mensagem depois da hora", async () => {
    const again = mailbox();
    expect(await run(again.mailer)).toMatchObject({ sent: 0 });
    await ageEmails(61);
    expect(await run(again.mailer)).toMatchObject({ sent: 0 });
    expect(again.sent).toEqual([]);
  });

  it("à equipa, uma mensagem do cliente por ler há 30 minutos vai ao gestor de conta, só a ele", async () => {
    const m = (await portal.postProjectMessage(sA, null, `Pode ligar depois das 15h? ${SECRET}`, REQ))!.id;
    await age(m, 20);
    const early = mailbox();
    await run(early.mailer);
    expect(early.sent.filter((e) => e.content.subject.startsWith("Mensagem por responder"))).toEqual([]);
    await age(m, 31);
    const box = mailbox();
    await run(box.mailer);
    const toTeam = box.sent.filter((e) => e.content.subject.startsWith("Mensagem por responder"));
    expect(toTeam.map((e) => e.to)).toEqual([await emailOf(manager.userId)]);
    expect(toTeam[0]!.content.link).toBe(`https://app.exemplo.test/admin/atendimento/empresa/${A.clientId}`);
    expect(JSON.stringify(toTeam)).not.toContain(SECRET);
  });

  it("a base recusa um segundo e-mail na hora, a mensagem errada e o destinatário de fora", async () => {
    const rows = await emails();
    const toClient = rows.find((r) => r.audience === "CLIENT" && r.recipientId === userA)!;
    const toTeam = rows.find((r) => r.audience === "TEAM")!;
    const write = (values: Record<string, unknown>) => inTenant(app, A.orgId, null, () => insert(app, "ClientConversationEmail", {
      id: id(), organizationId: A.orgId, clientId: A.clientId, projectId: null, ...values,
    }));
    // Mesma pessoa, mesma conversa, dentro da hora (o do lado da equipa foi agora mesmo).
    const newer = (await portal.postProjectMessage(sA, null, "Mais uma.", REQ))!.id;
    expect(await sqlState(() => write({ recipientId: toTeam.recipientId, audience: "TEAM", lastMessageId: newer }))).toBe(SQLSTATE.check);
    // A mensagem do lado errado: ao cliente, uma mensagem do próprio cliente.
    expect(await sqlState(() => write({ recipientId: userA, audience: "CLIENT", lastMessageId: newer }))).toBe(SQLSTATE.check);
    // O destinatário não é da empresa.
    expect(await sqlState(() => write({ recipientId: userB, audience: "CLIENT", lastMessageId: toClient.lastMessageId }))).not.toBe(SQLSTATE.ok);
    // À equipa, alguém que não é membro.
    expect(await sqlState(() => write({ recipientId: userA, audience: "TEAM", lastMessageId: newer }))).toBe(SQLSTATE.check);
  });

  it("o registo só acrescenta e cada organização vê só os seus", async () => {
    expect(await sqlState(() => inTenant(app, A.orgId, null, () => app.query(`UPDATE "ClientConversationEmail" SET "sentAt" = now()`)))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => inTenant(app, A.orgId, null, () => app.query(`DELETE FROM "ClientConversationEmail"`)))).toBe(SQLSTATE.insufficientPrivilege);
    const seen = await inTenant(app, B.orgId, null, () => app.query(`SELECT count(*)::int AS n FROM "ClientConversationEmail"`));
    expect(seen.rows).toEqual([{ n: 0 }]);
  });

  it("sem e-mail configurado, nada se envia nem se grava", async () => {
    const before = (await emails()).length;
    await ageEmails(120);
    // Mais nova que a última avisada à equipa (há 31 minutos), mas já com os 30 minutos.
    const m = (await portal.postProjectMessage(sA, null, "Ainda aí?", REQ))!.id;
    await age(m, 30);
    const s = await run(notifyStore.disabledConversationMailer);
    expect(s.waiting).toBeGreaterThan(0);
    expect(s.sent).toBe(0);
    expect(await emails()).toHaveLength(before);
  });
});

describe("IDOR entre organizações", () => {
  it("a outra organização não abre nem responde na conversa de atendimento da empresa A", async () => {
    expect(await uc.openConversation(deps, ownerB, `c:${A.clientId}`, REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await uc.replyToConversation(deps, ownerB, `c:${A.clientId}`, "Olá", REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await uc.locateMessage(deps, ownerB, firstMessage)).toBeNull();
    // O cliente da B só vê a conversa de atendimento da sua empresa (vazia).
    expect(await portal.projectMessages(sB, null)).toEqual([]);
  });
});

describe("rollback da base (docs/migrations/030)", () => {
  const down = () => /```sql\n([\s\S]*?)```/.exec(readFileSync("docs/migrations/030-conversa-atendimento-empresa.md", "utf8"))?.[1] ?? "";

  async function scratch<T>(work: (c: pg.Client) => Promise<T>): Promise<T> {
    const fresh = await freshDatabase();
    const c = new pg.Client({ connectionString: fresh.ownerUrl });
    await c.connect();
    try {
      return await work(c);
    } finally {
      await c.end();
      await fresh.drop();
    }
  }

  it("o SQL documentado volta à 029 numa base descartável", async () => {
    expect(down()).toMatch(/^BEGIN;/);
    await scratch(async (c) => {
      const count = async (sql: string) => Number((await c.query<{ n: string }>(sql)).rows[0]!.n);
      expect(await count(`SELECT count(*) AS n FROM pg_proc WHERE proname IN ('app_conversation_email_orgs', 'client_conversation_email_guard')`)).toBe(2);
      await c.query(down());
      expect(await count(`SELECT count(*) AS n FROM pg_proc WHERE proname IN ('app_conversation_email_orgs', 'client_conversation_email_guard')`)).toBe(0);
      expect(await count(`SELECT count(*) AS n FROM pg_class WHERE relname = 'ClientConversationEmail'`)).toBe(0);
      expect(await count(`SELECT count(*) AS n FROM information_schema.columns WHERE table_name = 'ClientProjectMessage' AND column_name = 'requestId'`)).toBe(0);
      expect((await c.query(`SELECT is_nullable FROM information_schema.columns WHERE table_name = 'ClientProjectMessage' AND column_name = 'projectId'`)).rows).toEqual([{ is_nullable: "NO" }]);
      expect(await count(`SELECT count(*) AS n FROM "_prisma_migrations" WHERE migration_name = '20261211090000_conversa_atendimento_empresa'`)).toBe(0);
      const guard = (await c.query(`SELECT prosrc FROM pg_proc WHERE proname = 'client_project_message_guard'`)).rows[0].prosrc as string;
      expect(guard).toContain("conversation_can_reply");
      expect(guard).not.toContain("requestId");
    });
  });

  it("com mensagens sem projecto, o rollback recusa e não muda nada", async () => {
    await scratch(async (c) => {
      await c.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('o030', 'T', 't030@exemplo.invalid', now()), ('u030', 'C', 'c030@exemplo.invalid', now())`);
      const org = (await c.query<{ id: string }>(`SELECT app_create_organization('R', 'r030', 'o030') AS id`)).rows[0]!.id;
      await c.query(`INSERT INTO "Client" (id, "organizationId", name, email, "updatedAt") VALUES ('c030', $1, 'Empresa', 'e030@exemplo.invalid', now())`, [org]);
      await c.query(`INSERT INTO "ClientUser" (id, "organizationId", "clientId", "userId", "isPrimary") VALUES ('cu030', $1, 'c030', 'u030', true)`, [org]);
      await c.query(`INSERT INTO "ClientProjectMessage" (id, "organizationId", "clientId", "projectId", "authorId", body) VALUES ('m030', $1, 'c030', NULL, 'u030', 'Olá')`, [org]);
      expect(await sqlState(() => c.query(down()))).not.toBe(SQLSTATE.ok);
      await c.query("ROLLBACK");
      expect((await c.query(`SELECT count(*)::int AS n FROM pg_class WHERE relname = 'ClientConversationEmail'`)).rows).toEqual([{ n: 1 }]);
      expect((await c.query(`SELECT count(*)::int AS n FROM "ClientProjectMessage" WHERE "projectId" IS NULL`)).rows).toEqual([{ n: 1 }]);
    });
  });
});
