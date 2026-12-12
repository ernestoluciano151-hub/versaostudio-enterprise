// Dados da Área do Cliente (ADR-042 Fase 4) no Postgres real com RLS: a camada de acesso nunca mostra nada de
// outra empresa (mesma organização) nem de outra organização; as guardas da migração 022 decidem quem é cliente
// e quem é da equipa; os privilégios impedem apagar e reescrever; as escritas deixam AuditLog na mesma transacção.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ClientScope, PortalStore } from "@/application/portal/ports";
import type { RequestContext } from "@/application/identity/ports";
import { connect, id, inTenant, insert, newUser, seedTenant, SQLSTATE, sqlState, type Tenant } from "./helpers";

let owner: pg.Client;
let app: pg.Client;
let store: PortalStore;
let A: Tenant; // organização 1: empresa A (seedTenant) e empresa A2
let B: Tenant; // organização 2
let clientA2: string;
let userA: string, userA2: string, userB: string, teamA: string;
let projA: string, projA2: string, projCancelled: string, projB: string;

const iso = (days = 0) => new Date(Date.now() + days * 86_400_000).toISOString();
const REQ: RequestContext = { headers: new Headers(), ip: "198.51.100.7", userAgent: "vitest" };
const scope = (orgId: string, clientId: string, userId: string): ClientScope => ({ organizationId: orgId, clientId, userId });
let sA: ClientScope, sA2: ClientScope, sB: ClientScope;
let seq = 0;

async function project(t: Tenant, clientId: string, status = "PRODUCTION"): Promise<string> {
  const projectId = id();
  await insert(owner, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `PD-${++seq}-${projectId.slice(0, 6)}`, name: `Projecto ${seq}`, type: "AUDIOVISUAL_PRODUCTION", status, updatedAt: iso(), balanceMinor: "777", contractValueMinor: "999" });
  return projectId;
}

async function clientUser(t: Tenant, clientId: string, label: string): Promise<string> {
  const userId = await newUser(owner, label);
  await insert(owner, "ClientUser", { id: id(), organizationId: t.orgId, clientId, userId, isPrimary: true });
  return userId;
}

/** Factura emitida com IVA a 0 (rascunho → linha → número → movimento), como em downloads.test.ts. */
async function issueInvoice(t: Tenant, clientId: string, projectId: string, total: bigint): Promise<string> {
  const invoiceId = id();
  await inTenant(app, t.orgId, t.ownerUserId, async () => {
    await insert(app, "Invoice", { id: invoiceId, organizationId: t.orgId, clientId, projectId, subtotalMinor: total.toString(), taxRate: 0, taxMinor: "0", totalMinor: total.toString(), notes: "interna", updatedAt: iso() });
    await insert(app, "InvoiceLine", { id: id(), organizationId: t.orgId, invoiceId, description: "Serviço", quantity: 1, unitAmountMinor: total.toString(), taxRate: 0, totalMinor: total.toString() });
    await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now(), "dueAt" = now() + interval '10 days', "dueMinor" = "totalMinor" WHERE id = $1`, [invoiceId, `FT PD2026/${String(++seq).padStart(6, "0")}`]);
    await insert(app, "LedgerEntry", { id: id(), organizationId: t.orgId, entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: total.toString(), invoiceId, description: "emitida" });
  });
  return invoiceId;
}

async function file(t: Tenant, clientId: string, projectId: string, o: { deliverableId?: string | null; scan?: "CLEAN" | "PENDING"; deleted?: boolean; name?: string } = {}): Promise<string> {
  const fileId = id();
  await insert(owner, "FileObject", {
    id: fileId, organizationId: t.orgId, projectId, clientId, deliverableId: o.deliverableId ?? null, bucket: "teste", storageKey: `org/${t.orgId}/files/${fileId}`,
    fileName: o.name ?? "Final.zip", mimeType: "application/zip", kind: "ARCHIVE", sizeBytes: "1000", uploadedById: t.ownerUserId,
  });
  await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $2, "checksumSha256" = $3, "completedAt" = now() WHERE id = $1`, [fileId, "0".repeat(32), "0".repeat(64)]);
  if ((o.scan ?? "CLEAN") === "CLEAN") await owner.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN', "scannedAt" = now(), "sha256VerifiedAt" = now() WHERE id = $1`, [fileId]);
  if (o.deleted) await owner.query(`UPDATE "FileObject" SET "deletedAt" = now() WHERE id = $1`, [fileId]);
  return fileId;
}

async function deliverable(t: Tenant, projectId: string, title: string, status = "PUBLISHED"): Promise<string> {
  const deliverableId = id();
  await insert(owner, "Deliverable", { id: deliverableId, organizationId: t.orgId, projectId, title, status, publishedAt: status === "DRAFT" ? null : iso(-1), updatedAt: iso() });
  return deliverableId;
}

/**
 * Publicação já publicada, com métricas e data no passado (o histórico do relatório). A guarda da migração 014 dos
 * painéis (post_guard) só deixa nascer ideias e escreve ela a data de publicação, por isso o histórico entra como
 * fixture: só nesta transacção, com os triggers parados para esta sessão (session_replication_role), sem os desligar
 * na tabela para os outros testes que correm em paralelo.
 */
async function post(t: Tenant, clientId: string, reach: number, days = -2): Promise<void> {
  await owner.query("BEGIN");
  try {
    await owner.query("SET LOCAL session_replication_role = replica");
    await insert(owner, "SocialMediaPost", { id: id(), organizationId: t.orgId, clientId, platform: "INSTAGRAM", caption: "x", status: "PUBLISHED", publishedAt: iso(days), reach, engagements: 10, createdById: t.ownerUserId, updatedAt: iso() });
    await owner.query("COMMIT");
  } catch (error) {
    await owner.query("ROLLBACK");
    throw error;
  }
}

/** Mensagem escrita pela aplicação, no contexto do autor (o caminho real). */
const appMessage = (t: Tenant, clientId: string, projectId: string, authorId: string, body: string, fromClient = false) =>
  inTenant(app, t.orgId, authorId, () => insert(app, "ClientProjectMessage", { id: id(), organizationId: t.orgId, clientId, projectId, authorId, body, fromClient }));

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  // O Prisma lê a configuração inteira do servidor; os testes da camada de acesso não usam Redis nem a sessão.
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");
  app = await connect("app");
  const { PrismaPortalStore } = await import("@/infra/portal/store");
  store = new PrismaPortalStore();

  A = await seedTenant(owner, "portal-a");
  B = await seedTenant(owner, "portal-b");
  clientA2 = id();
  await insert(owner, "Client", { id: clientA2, organizationId: A.orgId, name: "Empresa A2", email: `a2-${clientA2}@exemplo.ao`, updatedAt: iso() });
  userA = await clientUser(A, A.clientId, "cliente-a");
  userA2 = await clientUser(A, clientA2, "cliente-a2");
  userB = await clientUser(B, B.clientId, "cliente-b");
  teamA = A.ownerUserId;
  sA = scope(A.orgId, A.clientId, userA);
  sA2 = scope(A.orgId, clientA2, userA2);
  sB = scope(B.orgId, B.clientId, userB);

  projA = A.projectId;
  projCancelled = await project(A, A.clientId, "CANCELLED");
  projA2 = await project(A, clientA2);
  projB = B.projectId;

  for (const [t, clientId, number] of [[A, A.clientId, "PA"], [A, clientA2, "PA2"], [B, B.clientId, "PB"]] as const) {
    await insert(owner, "Proposal", { id: id(), organizationId: t.orgId, number, clientId, title: `Proposta ${number}`, status: "SENT", subtotalMinor: "100", totalMinor: "100", validUntil: iso(10), content: "{}", createdById: t.ownerUserId, sentAt: iso(-1), updatedAt: iso() });
  }
  await insert(owner, "Proposal", { id: id(), organizationId: A.orgId, number: "PA-DRAFT", clientId: A.clientId, title: "Rascunho", status: "DRAFT", subtotalMinor: "100", totalMinor: "100", validUntil: iso(10), content: "{}", createdById: A.ownerUserId, updatedAt: iso() });

  await issueInvoice(A, A.clientId, projA, 1000n);
  await issueInvoice(A, clientA2, projA2, 2000n);
  await issueInvoice(B, B.clientId, projB, 3000n);
  await inTenant(app, A.orgId, teamA, () => insert(app, "Invoice", { id: id(), organizationId: A.orgId, clientId: A.clientId, projectId: projA, subtotalMinor: "50", taxRate: 0, taxMinor: "0", totalMinor: "50", updatedAt: iso() }));

  const dA = await deliverable(A, projA, "Entrega A");
  await file(A, A.clientId, projA, { deliverableId: dA, name: "A final.zip" });
  await file(A, A.clientId, projA, { deliverableId: dA, name: "A pendente.zip", scan: "PENDING" });
  await file(A, A.clientId, projA, { deliverableId: dA, name: "A apagado.zip", deleted: true });
  await file(A, A.clientId, projA, { name: "BRUTOS internos.zip" });
  await deliverable(A, projA, "Rascunho A", "DRAFT");
  const dA2 = await deliverable(A, projA2, "Entrega A2");
  await file(A, clientA2, projA2, { deliverableId: dA2 });

  await appMessage(A, A.clientId, projA, teamA, "Para A");
  await appMessage(A, clientA2, projA2, teamA, "Para A2");
  await appMessage(B, B.clientId, projB, B.ownerUserId, "Para B");
  await insert(owner, "ClientAccountManager", { id: id(), organizationId: A.orgId, clientId: A.clientId, userId: teamA, updatedAt: iso() });
  await post(A, A.clientId, 100);
  await post(A, clientA2, 9000);
});

afterAll(async () => {
  await owner?.end();
  await app?.end();
});

describe("a empresa A só vê o que é seu", () => {
  it("projectos (sem o cancelado), propostas (sem rascunhos) e facturas (sem rascunhos)", async () => {
    expect((await store.projects(sA)).map((p) => p.id)).toEqual([projA]);
    expect((await store.proposals(sA)).map((p) => p.number)).toEqual(["PA"]);
    const invoices = await store.invoices(sA, new Date());
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ totalMinor: 1000n, dueMinor: 1000n, status: "ISSUED", hasPdf: false });
    expect(invoices[0]).not.toHaveProperty("notes");
  });

  it("entregáveis: só os publicados e só os ficheiros concluídos, verificados e activos desse entregável", async () => {
    const list = await store.deliverables(sA, new Date());
    expect(list.map((d) => d.title)).toEqual(["Entrega A"]);
    expect(list[0]!.files.map((f) => f.name)).toEqual(["A final.zip"]);
    expect(list[0]!.files[0]).not.toHaveProperty("storageKey");
  });

  it("entregável protegido (ADR-046 D10): «por pagar» com a factura em dívida; libertado ou sem protecção, não", async () => {
    const [d] = await store.deliverables(sA, new Date());
    // A «Entrega A» é protegida (o padrão) e o projecto tem a factura de 1000 emitida e por pagar.
    expect(d).toMatchObject({ title: "Entrega A", awaitingPayment: true });
    expect(d).not.toHaveProperty("balances");
    try {
      await owner.query(`UPDATE "Deliverable" SET "releasedAt" = now(), "releasedById" = $2, "releaseReason" = 'Projecto sem custo' WHERE id = $1`, [d!.id, A.ownerUserId]);
      expect((await store.deliverables(sA, new Date()))[0]).toMatchObject({ awaitingPayment: false });
      await owner.query(`UPDATE "Deliverable" SET "releasedAt" = NULL, "releasedById" = NULL, "releaseReason" = NULL, "isProtected" = false WHERE id = $1`, [d!.id]);
      expect((await store.deliverables(sA, new Date()))[0]).toMatchObject({ awaitingPayment: false });
    } finally {
      await owner.query(`UPDATE "Deliverable" SET "releasedAt" = NULL, "releasedById" = NULL, "releaseReason" = NULL, "isProtected" = true WHERE id = $1`, [d!.id]);
    }
  });

  it("mensagens, gestor e redes", async () => {
    expect((await store.threads(sA)).map((t) => [t.projectId, t.unread])).toEqual([[projA, 1]]);
    expect(await store.unreadMessages(sA)).toBe(1);
    expect((await store.projectMessages(sA, projA))?.map((m) => m.body)).toEqual(["Para A"]);
    expect(await store.accountManager(sA)).toEqual({ name: expect.stringMatching(/^Pessoa owner-portal-a/) });
    expect(await store.accountManager(sA2)).toBeNull();
    const range = { start: new Date(Date.now() - 30 * 86_400_000), end: new Date() };
    expect((await store.socialPosts(sA, range)).map((p) => p.reach)).toEqual([100]);
    expect(await store.hasSocialManagement(sB)).toBe(false);
  });

  it("um id de outra empresa (mesma organização) ou cancelado dá null e não escreve nada", async () => {
    expect(await store.project(sA, projA2)).toBeNull();
    expect(await store.project(sA, projCancelled)).toBeNull();
    expect(await store.projectMessages(sA, projA2)).toBeNull();
    expect(await store.markProjectMessagesRead(sA, projA2)).toBeNull();
    expect(await store.postProjectMessage(sA, projA2, "intruso", REQ)).toBeNull();
    expect(await store.createServiceRequest(sA, { serviceKey: "drone", description: "Pedido num projecto que não é meu.", desiredBy: null, projectId: projA2 }, REQ)).toBeNull();
    const leaked = await owner.query(`SELECT count(*)::int AS n FROM "ClientProjectMessage" WHERE body = 'intruso'`);
    expect(leaked.rows[0].n).toBe(0);
    expect((await store.projectMessages(sA2, projA2))?.map((m) => m.body)).toEqual(["Para A2"]);
  });

  it("outra organização: mesmo com o id certo, nada", async () => {
    const forged = scope(B.orgId, A.clientId, userB);
    expect(await store.projects(forged)).toEqual([]);
    expect(await store.project(scope(B.orgId, B.clientId, userB), projA)).toBeNull();
    expect(await store.invoices(forged, new Date())).toEqual([]);
    expect((await store.projects(sB)).map((p) => p.id)).toEqual([projB]);
  });
});

describe("escritas", () => {
  it("pedido de serviço com AuditLog na mesma transacção", async () => {
    const created = await store.createServiceRequest(sA, { serviceKey: "drone", description: "Imagens aéreas da nova sede em Talatona.", desiredBy: new Date("2026-12-20T00:00:00Z"), projectId: projA }, REQ);
    expect(created).not.toBeNull();
    const audit = await owner.query(`SELECT action, "actorId", ip, after FROM "AuditLog" WHERE "entityId" = $1`, [created!.id]);
    expect(audit.rows).toEqual([{ action: "portal.service_request_created", actorId: userA, ip: "198.51.100.7", after: { clientId: A.clientId, serviceKey: "drone", projectId: projA, desiredBy: "2026-12-20" } }]);
    const list = await store.serviceRequests(sA);
    expect(list.map((r) => [r.id, r.status, r.projectName, r.desiredBy?.toISOString().slice(0, 10)])).toEqual([[created!.id, "RECEIVED", "Projecto portal-a", "2026-12-20"]]);
    expect(await store.serviceRequests(sA2)).toEqual([]);
  });

  it("mensagem do cliente: fromClient pela base, AuditLog sem o texto; marcar como lidas", async () => {
    const created = await store.postProjectMessage(sA, projA, "Obrigado, vamos rever hoje.", REQ);
    const row = await owner.query(`SELECT "fromClient", "authorId" FROM "ClientProjectMessage" WHERE id = $1`, [created!.id]);
    expect(row.rows[0]).toEqual({ fromClient: true, authorId: userA });
    const audit = await owner.query(`SELECT action, after FROM "AuditLog" WHERE "entityId" = $1`, [created!.id]);
    expect(audit.rows).toEqual([{ action: "portal.message_posted", after: { clientId: A.clientId, projectId: projA, length: 27 } }]);
    expect(await store.markProjectMessagesRead(sA, projA)).toBe(1);
    expect(await store.unreadMessages(sA)).toBe(0);
    expect(await store.markProjectMessagesRead(sA, projA)).toBe(0);
    // Fase 6: marcar como lidas é uma escrita em dados do cliente (CLAUDE.md regra 16): AuditLog só quando muda algo.
    const read = await owner.query(`SELECT action, "actorId", after FROM "AuditLog" WHERE action = 'portal.messages_read' AND "entityId" = $1`, [projA]);
    expect(read.rows).toEqual([{ action: "portal.messages_read", actorId: userA, after: { clientId: A.clientId, projectId: projA, count: 1 } }]);
    expect(await store.unreadMessages(sA2)).toBe(1);
  });
});

describe("guardas da migração 022", () => {
  it("fromClient decide-o a base: equipa → false; cliente → true, mesmo que a aplicação diga o contrário", async () => {
    await appMessage(A, A.clientId, projA, userA, "cliente a dizer que é equipa", false);
    await appMessage(A, A.clientId, projA, teamA, "equipa a dizer que é cliente", true);
    const rows = await owner.query(`SELECT body, "fromClient" FROM "ClientProjectMessage" WHERE body LIKE '%a dizer%' ORDER BY body`);
    expect(rows.rows).toEqual([{ body: "cliente a dizer que é equipa", fromClient: true }, { body: "equipa a dizer que é cliente", fromClient: false }]);
  });

  it("um utilizador de outra empresa não escreve no projecto de A; mensagem nasce por ler e a leitura não muda", async () => {
    expect(await sqlState(() => appMessage(A, A.clientId, projA, userA2, "intrusa"))).toBe(SQLSTATE.check);
    expect(await sqlState(() => inTenant(app, A.orgId, teamA, () => insert(app, "ClientProjectMessage", { id: id(), organizationId: A.orgId, clientId: A.clientId, projectId: projA, authorId: teamA, body: "x", readAt: iso() })))).toBe(SQLSTATE.check);
    // Projecto de A2 com clientId de A: a FK composta recusa.
    expect(await sqlState(() => appMessage(A, A.clientId, projA2, teamA, "projecto errado"))).toBe(SQLSTATE.foreignKey);
    // Uma mensagem lida da organização A: sem o filtro, outro ficheiro de testes a correr em paralelo dava uma de outra
    // organização, que o RLS esconde, e o UPDATE passava sem tocar em nada (ADR-042 Fase 7).
    const msg = (await owner.query(`SELECT id FROM "ClientProjectMessage" WHERE "readAt" IS NOT NULL AND "organizationId" = $1 LIMIT 1`, [A.orgId])).rows[0].id as string;
    expect(await sqlState(() => inTenant(app, A.orgId, teamA, () => app.query(`UPDATE "ClientProjectMessage" SET "readAt" = now() + interval '1 day' WHERE id = $1`, [msg])))).toBe(SQLSTATE.check);
  });

  it("mensagens: a aplicação não reescreve o texto nem apaga", async () => {
    const msg = (await owner.query(`SELECT id FROM "ClientProjectMessage" WHERE "organizationId" = $1 LIMIT 1`, [A.orgId])).rows[0].id as string;
    expect(await sqlState(() => inTenant(app, A.orgId, teamA, () => app.query(`UPDATE "ClientProjectMessage" SET body = 'outro' WHERE id = $1`, [msg])))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => inTenant(app, A.orgId, teamA, () => app.query(`DELETE FROM "ClientProjectMessage" WHERE id = $1`, [msg])))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("pedido: só um utilizador da empresa, nasce recebido; a equipa muda o estado, mais nada; não se apaga", async () => {
    const base = { organizationId: A.orgId, clientId: A.clientId, serviceKey: "podcast", description: "Gravar um episódio piloto do videocast.", updatedAt: iso() };
    expect(await sqlState(() => inTenant(app, A.orgId, teamA, () => insert(app, "ClientServiceRequest", { id: id(), ...base, createdById: teamA })))).toBe(SQLSTATE.check);
    expect(await sqlState(() => inTenant(app, A.orgId, userA2, () => insert(app, "ClientServiceRequest", { id: id(), ...base, createdById: userA2 })))).toBe(SQLSTATE.check);
    expect(await sqlState(() => inTenant(app, A.orgId, userA, () => insert(app, "ClientServiceRequest", { id: id(), ...base, createdById: userA, status: "ACCEPTED" })))).toBe(SQLSTATE.check);
    expect(await sqlState(() => inTenant(app, A.orgId, userA, () => insert(app, "ClientServiceRequest", { id: id(), ...base, serviceKey: "edicao", createdById: userA })))).toBe(SQLSTATE.check);
    expect(await sqlState(() => inTenant(app, A.orgId, userA, () => insert(app, "ClientServiceRequest", { id: id(), ...base, description: "curto", createdById: userA })))).toBe(SQLSTATE.check);
    const reqId = id();
    await inTenant(app, A.orgId, userA, () => insert(app, "ClientServiceRequest", { id: reqId, ...base, createdById: userA }));
    expect(await sqlState(() => inTenant(app, A.orgId, teamA, () => app.query(`UPDATE "ClientServiceRequest" SET status = 'IN_REVIEW', "updatedAt" = now() WHERE id = $1`, [reqId])))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => inTenant(app, A.orgId, teamA, () => app.query(`UPDATE "ClientServiceRequest" SET description = 'Outra descrição qualquer, mais longa.' WHERE id = $1`, [reqId])))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => inTenant(app, A.orgId, teamA, () => app.query(`DELETE FROM "ClientServiceRequest" WHERE id = $1`, [reqId])))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("anexo: só um ficheiro activo do projecto do pedido; a ligação não se apaga", async () => {
    const withProject = id();
    const noProject = id();
    const base = { organizationId: A.orgId, clientId: A.clientId, serviceKey: "producao", description: "Mais um vídeo para a campanha de Dezembro.", createdById: userA, updatedAt: iso() };
    await inTenant(app, A.orgId, userA, async () => {
      await insert(app, "ClientServiceRequest", { id: withProject, ...base, projectId: projA });
      await insert(app, "ClientServiceRequest", { id: noProject, ...base });
    });
    const ownFile = await file(A, A.clientId, projA, { name: "briefing.pdf" });
    const otherProjectA = await project(A, A.clientId);
    const otherFile = await file(A, A.clientId, otherProjectA, { name: "outro.pdf" });
    const deleted = await file(A, A.clientId, projA, { name: "apagado.pdf", deleted: true });
    const attach = (requestId: string, fileId: string) => inTenant(app, A.orgId, userA, () => insert(app, "ClientServiceRequestFile", { organizationId: A.orgId, requestId, fileId }));
    expect(await sqlState(() => attach(noProject, ownFile))).toBe(SQLSTATE.check);
    expect(await sqlState(() => attach(withProject, otherFile))).toBe(SQLSTATE.check);
    expect(await sqlState(() => attach(withProject, deleted))).toBe(SQLSTATE.check);
    expect(await sqlState(() => attach(withProject, ownFile))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => inTenant(app, A.orgId, userA, () => app.query(`DELETE FROM "ClientServiceRequestFile" WHERE "fileId" = $1`, [ownFile])))).toBe(SQLSTATE.insufficientPrivilege);
    expect((await store.serviceRequests(sA)).find((r) => r.id === withProject)?.attachmentCount).toBe(1);
  });

  it("gestor de conta: só um membro activo da equipa", async () => {
    expect(await sqlState(() => inTenant(app, A.orgId, teamA, () => insert(app, "ClientAccountManager", { id: id(), organizationId: A.orgId, clientId: clientA2, userId: userA2, updatedAt: iso() })))).toBe(SQLSTATE.check);
    expect(await sqlState(() => inTenant(app, A.orgId, teamA, () => insert(app, "ClientAccountManager", { id: id(), organizationId: A.orgId, clientId: clientA2, userId: teamA, updatedAt: iso() })))).toBe(SQLSTATE.ok);
    expect((await store.accountManager(sA2))?.name).toMatch(/^Pessoa owner-portal-a/);
    // Quem sai da equipa deixa de aparecer como gestor.
    const other = await newUser(owner, "ex-membro");
    await insert(owner, "Membership", { id: id(), organizationId: B.orgId, userId: other, role: "FINANCE_MANAGER", updatedAt: iso() });
    await insert(owner, "ClientAccountManager", { id: id(), organizationId: B.orgId, clientId: B.clientId, userId: other, updatedAt: iso() });
    expect((await store.accountManager(sB))?.name).toMatch(/^Pessoa ex-membro/);
    await owner.query(`UPDATE "Membership" SET "isActive" = false WHERE "userId" = $1`, [other]);
    expect(await store.accountManager(sB)).toBeNull();
  });
});

describe("RLS nas tabelas novas", () => {
  it("no contexto da organização B não aparece nada de A", async () => {
    const counts = await inTenant(app, B.orgId, B.ownerUserId, async () => {
      const r = await app.query(`SELECT
        (SELECT count(*) FROM "ClientServiceRequest" WHERE "organizationId" = $1)::int AS requests,
        (SELECT count(*) FROM "ClientServiceRequestFile" WHERE "organizationId" = $1)::int AS files,
        (SELECT count(*) FROM "ClientProjectMessage" WHERE "organizationId" = $1)::int AS messages,
        (SELECT count(*) FROM "ClientAccountManager" WHERE "organizationId" = $1)::int AS managers`, [A.orgId]);
      return r.rows[0];
    });
    expect(counts).toEqual({ requests: 0, files: 0, messages: 0, managers: 0 });
    const inA = (await owner.query(`SELECT count(*)::int AS n FROM "ClientProjectMessage" WHERE "organizationId" = $1`, [A.orgId])).rows[0].n;
    expect(inA).toBeGreaterThan(0);
  });

  it("a aplicação não escreve numa organização que não é a do contexto", async () => {
    expect(await sqlState(() => inTenant(app, B.orgId, B.ownerUserId, () => insert(app, "ClientProjectMessage", { id: id(), organizationId: A.orgId, clientId: A.clientId, projectId: projA, authorId: teamA, body: "x" })))).toBe(SQLSTATE.rls);
  });
});
