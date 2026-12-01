// Casos de uso da Área do Cliente (ADR-036 Fases 4 a 6) de ponta a ponta no Postgres real com RLS: permissão
// (requirePermission), validação, camada de acesso e DTO de saída. Os testes das portas com dados falsos estão em
// tests/application; aqui confirma-se que a composição real (PrismaPortalStore) dá o mesmo resultado e que a
// empresa A nunca vê nem escreve no que é da A2 (mesma organização) nem da B.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ClientActor } from "@/application/client-auth/resolve-client";
import type { RequestContext } from "@/application/identity/ports";
import type { PortalDeps, StoredDocument } from "@/application/portal/ports";
import { connect, id, inTenant, insert, newUser, seedTenant, type Tenant } from "./helpers";

type Read = typeof import("@/application/portal/read-portal");
type Write = typeof import("@/application/portal/write-portal");

let owner: pg.Client;
let app: pg.Client;
let read: Read;
let write: Write;
let deps: PortalDeps;
let noStorage: PortalDeps;
let A: Tenant;
let B: Tenant;
let clientA2: string;
let actorA: ClientActor, actorA2: ClientActor, actorB: ClientActor;
let projA: string, projA2: string, projB: string;
let proposalA: string, proposalA2: string, invoiceA: string;
let seq = 0;
const presigned: StoredDocument[] = [];

const NOW = new Date();
const iso = (days = 0) => new Date(NOW.getTime() + days * 86_400_000).toISOString();
const REQ: RequestContext = { headers: new Headers(), ip: "198.51.100.9", userAgent: "vitest" };
const actor = (t: Tenant, clientId: string, userId: string): ClientActor => ({ userId, organizationId: t.orgId, role: "CLIENT", clientId, grants: [] });

async function clientUser(t: Tenant, clientId: string, label: string): Promise<string> {
  const userId = await newUser(owner, label);
  await insert(owner, "ClientUser", { id: id(), organizationId: t.orgId, clientId, userId, isPrimary: true });
  return userId;
}

async function project(t: Tenant, clientId: string, status = "CLIENT_REVIEW"): Promise<string> {
  const projectId = id();
  await insert(owner, "Project", {
    id: projectId, organizationId: t.orgId, clientId, code: `UC-${++seq}-${projectId.slice(0, 6)}`, name: `Projecto UC ${seq}`, type: "AUDIOVISUAL_PRODUCTION",
    status, targetDate: iso(20), updatedAt: iso(),
  });
  return projectId;
}

async function proposal(t: Tenant, clientId: string, pdfKey: string | null = null): Promise<string> {
  const proposalId = id();
  await insert(owner, "Proposal", {
    id: proposalId, organizationId: t.orgId, number: `UC-${++seq}`, version: 1, clientId, title: "Proposta", status: "SENT",
    subtotalMinor: "100", totalMinor: "114", validUntil: iso(10), content: "{}", createdById: t.ownerUserId, sentAt: iso(-1), updatedAt: iso(), pdfKey,
  });
  return proposalId;
}

/** Factura emitida com IVA a 0 (rascunho → linha → número → movimento), como em portal-data.test.ts. */
async function issueInvoice(t: Tenant, clientId: string, projectId: string, total: bigint, pdfKey: string | null = null): Promise<string> {
  const invoiceId = id();
  await inTenant(app, t.orgId, t.ownerUserId, async () => {
    await insert(app, "Invoice", { id: invoiceId, organizationId: t.orgId, clientId, projectId, subtotalMinor: total.toString(), taxRate: 0, taxMinor: "0", totalMinor: total.toString(), updatedAt: iso() });
    await insert(app, "InvoiceLine", { id: id(), organizationId: t.orgId, invoiceId, description: "Serviço", quantity: 1, unitAmountMinor: total.toString(), taxRate: 0, totalMinor: total.toString() });
    await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now(), "dueAt" = now() + interval '10 days', "dueMinor" = "totalMinor", "pdfKey" = $3 WHERE id = $1`, [invoiceId, `FT UC2026/${String(++seq).padStart(6, "0")}`, pdfKey]);
    await insert(app, "LedgerEntry", { id: id(), organizationId: t.orgId, entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: total.toString(), invoiceId, description: "emitida" });
  });
  return invoiceId;
}

/** Mensagem da equipa, escrita pela aplicação no contexto do autor (o caminho real). */
const teamMessage = (t: Tenant, clientId: string, projectId: string, body: string) =>
  inTenant(app, t.orgId, t.ownerUserId, () => insert(app, "ClientProjectMessage", { id: id(), organizationId: t.orgId, clientId, projectId, authorId: t.ownerUserId, body, fromClient: false }));

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");
  app = await connect("app");
  read = await import("@/application/portal/read-portal");
  write = await import("@/application/portal/write-portal");
  const { PrismaPortalStore } = await import("@/infra/portal/store");
  const { ExampleClientReviewSource } = await import("@/infra/portal/review-examples");
  const store = new PrismaPortalStore();
  const reviews = new ExampleClientReviewSource(true, () => NOW);
  deps = { store, reviews, documents: { presign: async (doc) => { presigned.push(doc); return `https://r2.invalid/${encodeURIComponent(doc.key)}`; } } };
  noStorage = { store, reviews, documents: null };

  A = await seedTenant(owner, "casos-a");
  B = await seedTenant(owner, "casos-b");
  clientA2 = id();
  await insert(owner, "Client", { id: clientA2, organizationId: A.orgId, name: "Empresa A2", email: `a2-${clientA2}@exemplo.ao`, updatedAt: iso() });
  actorA = actor(A, A.clientId, await clientUser(A, A.clientId, "casos-a"));
  actorA2 = actor(A, clientA2, await clientUser(A, clientA2, "casos-a2"));
  actorB = actor(B, B.clientId, await clientUser(B, B.clientId, "casos-b"));

  projA = await project(A, A.clientId);
  projA2 = await project(A, clientA2);
  projB = await project(B, B.clientId);
  proposalA = await proposal(A, A.clientId, `org/${A.orgId}/files/${id()}`);
  proposalA2 = await proposal(A, clientA2, `org/${A.orgId}/files/${id()}`);
  await proposal(B, B.clientId);
  invoiceA = await issueInvoice(A, A.clientId, projA, 5_000n, `org/${A.orgId}/files/${id()}`);
  await issueInvoice(A, clientA2, projA2, 7_000n);
  await teamMessage(A, A.clientId, projA, "A montagem está pronta para ver.");
  await teamMessage(A, clientA2, projA2, "Mensagem só para a A2.");
});

afterAll(async () => {
  await owner?.end();
  await app?.end();
});

describe("leituras pelos casos de uso", () => {
  it("projectos, propostas e facturas: só da empresa, já no formato do ecrã", async () => {
    const projects = await read.listPortalProjects(deps, actorA);
    expect(projects.map((p) => p.id)).toContain(projA);
    expect(projects.map((p) => p.id)).not.toContain(projA2);
    expect((await read.getPortalProject(deps, actorA, projA))?.id).toBe(projA);
    expect(await read.getPortalProject(deps, actorA, projA2)).toBeNull();
    expect(await read.getPortalProject(deps, actorB, projA)).toBeNull();

    const proposals = await read.listPortalProposals(deps, actorA, NOW);
    expect(proposals.map((p) => p.id)).toEqual([proposalA]);
    expect(proposals[0]).toMatchObject({ state: "pendente", hasPdf: true });

    const invoices = await read.listPortalInvoices(deps, actorA, NOW);
    expect(invoices.map((i) => i.id)).toEqual([invoiceA]);
    expect(invoices[0]).toMatchObject({ totalMinor: 5_000n, currency: "AOA" });
    expect((await read.listPortalInvoices(deps, actorA2, NOW)).map((i) => i.totalMinor)).toEqual([7_000n]);
  });

  it("entregáveis, pedidos, conversas e versões para rever: nada de outra empresa", async () => {
    expect(await read.listPortalDeliverables(deps, actorA, NOW)).toEqual([]);
    expect(await read.listPortalRequests(deps, actorA)).toEqual([]);

    const threads = await read.listPortalThreads(deps, actorA);
    expect(threads.map((t) => [t.projectId, t.unread])).toEqual([[projA, 1]]);
    const messages = await read.getPortalMessages(deps, actorA, projA);
    expect(messages?.map((m) => m.body)).toEqual(["A montagem está pronta para ver."]);
    expect(await read.getPortalMessages(deps, actorA, projA2)).toBeNull();

    // As versões de exemplo nascem só dos projectos activos da própria empresa.
    const reviews = await read.listPendingReviews(deps, actorA);
    expect(reviews.length).toBeGreaterThan(0);
    expect(reviews.every((r) => r.projectId === projA)).toBe(true);
  });

  it("o resumo do Início junta tudo da empresa; sem gestão de redes não há relatório", async () => {
    const overview = await read.getPortalOverview(deps, actorA, NOW);
    expect(overview.activeProjects).toBe(2); // o projecto do seedTenant e o projA, ambos por entregar
    expect(overview.pendingApprovals).toBeGreaterThanOrEqual(1);
    expect(overview.openInvoices).toEqual({ count: 1, totals: [{ currency: "AOA", amountMinor: 5_000n }] });
    expect(overview.unreadMessages).toBe(1);
    expect(overview.nextDelivery?.projectId).toBe(projA);
    expect(overview.accountManager).toBeNull();

    expect(await read.hasPortalReports(deps, actorA)).toBe(false);
    expect(await read.getPortalMonthlyReport(deps, actorA, NOW)).toBeNull();
  });
});

describe("escritas pelos casos de uso", () => {
  it("novo pedido: validado, gravado na empresa e recusado para o projecto de outra", async () => {
    const draft = { serviceKey: "marketing", description: "Precisamos de uma campanha para o lançamento de Março.", desiredBy: null, projectId: projA };
    const ok = await write.submitServiceRequest(deps, actorA, draft, NOW, REQ);
    expect(ok.ok).toBe(true);
    expect((await read.listPortalRequests(deps, actorA)).map((r) => [r.projectId, r.status])).toEqual([[projA, "RECEIVED"]]);
    expect(await read.listPortalRequests(deps, actorA2)).toEqual([]);

    const other = await write.submitServiceRequest(deps, actorA, { ...draft, projectId: projA2 }, NOW, REQ);
    expect(other).toMatchObject({ ok: false, code: "invalid_input" });
    const bad = await write.submitServiceRequest(deps, actorA, { ...draft, serviceKey: "nao-existe", description: "curta" }, NOW, REQ);
    expect(bad.ok === false && bad.code === "invalid_input" && Object.keys(bad.fields ?? {}).sort()).toEqual(["description", "serviceKey"]);
  });

  it("mensagem e leitura: só nos projectos da empresa", async () => {
    expect(await write.sendProjectMessage(deps, actorA, projA, "Obrigado, vamos ver hoje.", REQ)).toMatchObject({ ok: true });
    expect(await write.sendProjectMessage(deps, actorA, projA2, "Não devia entrar.", REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await write.sendProjectMessage(deps, actorA, projA, "   ", REQ)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await write.markProjectMessagesRead(deps, actorA, projA)).toEqual({ ok: true, marked: 1 });
    expect(await write.markProjectMessagesRead(deps, actorA, projB)).toMatchObject({ ok: false, code: "not_found" });
    expect((await read.listPortalThreads(deps, actorA)).map((t) => t.unread)).toEqual([0]);
  });

  it("resposta à proposta: comentário obrigatório para pedir alterações; outra empresa dá 404; a segunda fecha", async () => {
    expect(await write.respondToProposal(deps, actorA, proposalA, "changes", "", REQ)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await write.respondToProposal(deps, actorA, proposalA2, "approve", null, REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await write.respondToProposal(deps, actorA, proposalA, "approve", null, REQ)).toEqual({ ok: true });
    expect(await write.respondToProposal(deps, actorA, proposalA, "approve", null, REQ)).toMatchObject({ ok: false, code: "closed" });
    expect((await read.listPortalProposals(deps, actorA, NOW))[0]?.state).toBe("aceite");
  });

  it("versões de exemplo: respondem sem guardar; um id que não é da empresa dá 404", async () => {
    const [review] = await read.listPendingReviews(deps, actorA);
    expect(await write.respondToReview(deps, actorA, review!.id, "approve", null, REQ)).toEqual({ ok: true, saved: false });
    expect(await write.addReviewNote(deps, actorA, review!.id, 1_000, "Trocar a música aqui.", null, REQ)).toEqual({ ok: true, saved: false });
    expect(await write.respondToReview(deps, actorA2, review!.id, "approve", null, REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await write.addReviewNote(deps, actorA2, review!.id, 1_000, "Nota", null, REQ)).toMatchObject({ ok: false, code: "not_found" });
  });

  it("PDF: link temporário e registo para a empresa; outra empresa 404; sem armazenamento, indisponível", async () => {
    const before = presigned.length;
    const link = await write.documentDownloadLink(deps, actorA, "invoice", invoiceA, REQ);
    expect(link.ok && link.url.startsWith("https://r2.invalid/")).toBe(true);
    expect(presigned.slice(before).map((d) => d.fileName)).toEqual([expect.stringMatching(/^FT UC2026-\d{6}\.pdf$/)]);
    const logged = await owner.query(`SELECT action FROM "AuditLog" WHERE "entityId" = $1 AND "actorId" = $2`, [invoiceA, actorA.userId]);
    expect(logged.rows.map((r) => r.action)).toEqual(["portal.document_downloaded"]);

    expect(await write.documentDownloadLink(deps, actorA, "proposal", proposalA2, REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await write.documentDownloadLink(deps, actorA, "proposal", "id inválido!", REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await write.documentDownloadLink(noStorage, actorA, "proposal", proposalA, REQ)).toMatchObject({ ok: false, code: "unavailable" });
  });

  it("aviso de download sem ficheiro da empresa: nada; utilizadores da empresa só os da A", async () => {
    expect(await write.notifyDeliverableDownloaded(deps, actorA, id())).toBe(false);
    expect(await write.notifyDeliverableDownloaded(deps, actorA, "../x")).toBe(false);
    const users = await write.listCompanyUsers(deps, actorA);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ isMe: true });
  });
});
