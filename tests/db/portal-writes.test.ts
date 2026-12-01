// Escritas da Área do Cliente (ADR-042 Fase 5) no Postgres real com RLS: resposta a propostas (migração 023, uma
// por versão, só da empresa, só a última versão no prazo), PDFs das propostas e facturas só da empresa, registo dos
// downloads e utilizadores da empresa. A empresa A nunca toca na A2 (mesma organização) nem na B.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ClientScope, PortalStore } from "@/application/portal/ports";
import type { RequestContext } from "@/application/identity/ports";
import { connect, id, inTenant, insert, newUser, seedTenant, SQLSTATE, sqlState, type Tenant } from "./helpers";

let owner: pg.Client;
let app: pg.Client;
let store: PortalStore;
let A: Tenant;
let B: Tenant;
let clientA2: string;
let userA: string, userA2: string, userB: string, teamA: string;
let sA: ClientScope, sA2: ClientScope, sB: ClientScope;
let seq = 0;

const iso = (days = 0) => new Date(Date.now() + days * 86_400_000).toISOString();
const REQ: RequestContext = { headers: new Headers(), ip: "198.51.100.8", userAgent: "vitest" };
const scope = (orgId: string, clientId: string, userId: string): ClientScope => ({ organizationId: orgId, clientId, userId });

async function clientUser(t: Tenant, clientId: string, label: string, isPrimary = true): Promise<string> {
  const userId = await newUser(owner, label);
  await insert(owner, "ClientUser", { id: id(), organizationId: t.orgId, clientId, userId, isPrimary });
  return userId;
}

async function proposal(t: Tenant, clientId: string, o: { number?: string; version?: number; status?: string; validDays?: number; pdfKey?: string | null } = {}): Promise<string> {
  const proposalId = id();
  await insert(owner, "Proposal", {
    id: proposalId, organizationId: t.orgId, number: o.number ?? `PR-${++seq}`, version: o.version ?? 1, clientId, title: "Proposta", status: o.status ?? "SENT",
    subtotalMinor: "100", totalMinor: "114", validUntil: iso(o.validDays ?? 10), content: "{}", createdById: t.ownerUserId, sentAt: iso(-1), updatedAt: iso(),
    pdfKey: o.pdfKey ?? null,
  });
  return proposalId;
}

const status = async (proposalId: string) =>
  (await owner.query<{ status: string; respondedAt: Date | null }>(`SELECT status, "respondedAt" FROM "Proposal" WHERE id = $1`, [proposalId])).rows[0]!;

const audits = async (entityId: string) =>
  (await owner.query<{ action: string; actorId: string; after: Record<string, unknown> }>(`SELECT action, "actorId", after FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at`, [entityId])).rows;

/** Resposta inserida directamente pela aplicação (sem a camada de acesso), no contexto do autor. */
const rawResponse = (t: Tenant, clientId: string, proposalId: string, authorId: string, decision = "APPROVED", comment: string | null = null) =>
  inTenant(app, t.orgId, authorId, () => insert(app, "ClientProposalResponse", { id: id(), organizationId: t.orgId, clientId, proposalId, authorId, decision, comment }));

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");
  app = await connect("app");
  const { PrismaPortalStore } = await import("@/infra/portal/store");
  store = new PrismaPortalStore();

  A = await seedTenant(owner, "escritas-a");
  B = await seedTenant(owner, "escritas-b");
  clientA2 = id();
  await insert(owner, "Client", { id: clientA2, organizationId: A.orgId, name: "Empresa A2", email: `a2-${clientA2}@exemplo.ao`, updatedAt: iso() });
  userA = await clientUser(A, A.clientId, "esc-a");
  userA2 = await clientUser(A, clientA2, "esc-a2");
  userB = await clientUser(B, B.clientId, "esc-b");
  teamA = A.ownerUserId;
  sA = scope(A.orgId, A.clientId, userA);
  sA2 = scope(A.orgId, clientA2, userA2);
  sB = scope(B.orgId, B.clientId, userB);
});

afterAll(async () => {
  await owner?.end();
  await app?.end();
});

describe("resposta a propostas", () => {
  it("aprovar: a proposta passa a ACCEPTED na mesma transacção, com AuditLog; a segunda resposta fecha", async () => {
    const p = await proposal(A, A.clientId);
    expect(await store.respondToProposal(sA, p, { decision: "approve", comment: null }, REQ)).toBe("ok");
    const s = await status(p);
    expect(s.status).toBe("ACCEPTED");
    expect(s.respondedAt).not.toBeNull();
    const log = await audits(p);
    expect(log.map((l) => [l.action, l.actorId])).toEqual([["portal.proposal_approved", userA]]);
    expect(log[0]!.after).toMatchObject({ clientId: A.clientId, status: "ACCEPTED", commentLength: 0 });
    expect(await store.respondToProposal(sA, p, { decision: "changes", comment: "Afinal, mudar a data." }, REQ)).toBe("closed");
    const [listed] = (await store.proposals(sA)).filter((x) => x.id === p);
    expect(listed?.status).toBe("ACCEPTED");
    expect(listed?.response?.decision).toBe("APPROVED");
  });

  it("pedir alterações: fica o comentário, a proposta mantém o estado e marca a resposta", async () => {
    const p = await proposal(A, A.clientId);
    expect(await store.respondToProposal(sA, p, { decision: "changes", comment: "Reduzir para dois dias de filmagem." }, REQ)).toBe("ok");
    const s = await status(p);
    expect(s.status).toBe("SENT");
    expect(s.respondedAt).not.toBeNull();
    const [listed] = (await store.proposals(sA)).filter((x) => x.id === p);
    expect(listed?.response).toMatchObject({ decision: "CHANGES_REQUESTED", comment: "Reduzir para dois dias de filmagem." });
    // A auditoria regista o tamanho, não o texto.
    expect(JSON.stringify((await audits(p))[0]!.after)).not.toContain("dois dias");
  });

  it("outra empresa (mesma organização ou outra) não responde: 404 e nada muda", async () => {
    const pA2 = await proposal(A, clientA2);
    const pB = await proposal(B, B.clientId);
    expect(await store.respondToProposal(sA, pA2, { decision: "approve", comment: null }, REQ)).toBe("not_found");
    expect(await store.respondToProposal(sA, pB, { decision: "approve", comment: null }, REQ)).toBe("not_found");
    expect(await store.respondToProposal(sB, pA2, { decision: "approve", comment: null }, REQ)).toBe("not_found");
    expect((await status(pA2)).status).toBe("SENT");
    expect((await status(pB)).status).toBe("SENT");
    expect(await store.respondToProposal(sA2, pA2, { decision: "approve", comment: null }, REQ)).toBe("ok");
  });

  it("versão substituída, fora do prazo, rascunho ou já decidida: fechada ou 404", async () => {
    const old = await proposal(A, A.clientId, { number: "PR-V", version: 1 });
    await proposal(A, A.clientId, { number: "PR-V", version: 2 });
    expect(await store.respondToProposal(sA, old, { decision: "approve", comment: null }, REQ)).toBe("closed");
    const expired = await proposal(A, A.clientId, { validDays: -1 });
    expect(await store.respondToProposal(sA, expired, { decision: "approve", comment: null }, REQ)).toBe("closed");
    const draft = await proposal(A, A.clientId, { status: "DRAFT" });
    expect(await store.respondToProposal(sA, draft, { decision: "approve", comment: null }, REQ)).toBe("not_found");
    const rejected = await proposal(A, A.clientId, { status: "REJECTED" });
    expect(await store.respondToProposal(sA, rejected, { decision: "approve", comment: null }, REQ)).toBe("closed");
    // Uma versão nova ainda em rascunho não fecha a anterior.
    const current = await proposal(A, A.clientId, { number: "PR-W", version: 1 });
    await proposal(A, A.clientId, { number: "PR-W", version: 2, status: "DRAFT" });
    expect(await store.respondToProposal(sA, current, { decision: "approve", comment: null }, REQ)).toBe("ok");
  });

  it("duas respostas ao mesmo tempo: só uma fica", async () => {
    const p = await proposal(A, A.clientId);
    const results = await Promise.all([
      store.respondToProposal(sA, p, { decision: "approve", comment: null }, REQ),
      store.respondToProposal(sA, p, { decision: "changes", comment: "Outra coisa qualquer." }, REQ),
      store.respondToProposal(sA, p, { decision: "approve", comment: null }, REQ),
    ]);
    expect(results.filter((r) => r === "ok")).toHaveLength(1);
    expect(results.filter((r) => r === "closed")).toHaveLength(2);
    expect(Number((await owner.query(`SELECT count(*) FROM "ClientProposalResponse" WHERE "proposalId" = $1`, [p])).rows[0].count)).toBe(1);
  });

  // ADR-042 Fase 7: o CI apanhou o caso intermitente acima a rebentar. Se a outra resposta ainda não confirmou, esta
  // passa as verificações, espera no índice único e recebe 23505; o adaptador do Prisma põe o SQLSTATE em
  // `originalCode` (não em `code`) e a resposta tem de ser «fechada», não um erro.
  it("outra resposta ainda por confirmar: esta espera no índice único e fica «fechada», sem erro", async () => {
    const p = await proposal(A, A.clientId);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let inserted!: () => void;
    const ready = new Promise<void>((resolve) => { inserted = resolve; });
    const first = inTenant(app, A.orgId, userA, async () => {
      await insert(app, "ClientProposalResponse", { id: id(), organizationId: A.orgId, clientId: A.clientId, proposalId: p, authorId: userA, decision: "CHANGES_REQUESTED", comment: "Primeiro." });
      inserted();
      await gate;
    });
    await ready;
    const second = store.respondToProposal(sA, p, { decision: "approve", comment: null }, REQ);
    // Só se liberta a primeira quando a segunda já está bloqueada à espera dela.
    for (let i = 0; i < 100; i++) {
      const waiting = await owner.query(`SELECT count(*) AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%ClientProposalResponse%'`);
      if (Number(waiting.rows[0].n) > 0) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    release();
    await first;
    expect(await second).toBe("closed");
    expect(Number((await owner.query(`SELECT count(*) FROM "ClientProposalResponse" WHERE "proposalId" = $1`, [p])).rows[0].count)).toBe(1);
  });
});

describe("guardas e privilégios da migração 023", () => {
  it("só um utilizador da empresa da proposta responde; a equipa e outra empresa são recusadas", async () => {
    const p = await proposal(A, A.clientId);
    expect(await sqlState(() => rawResponse(A, A.clientId, p, teamA))).toBe(SQLSTATE.check);
    expect(await sqlState(() => rawResponse(A, A.clientId, p, userA2))).toBe(SQLSTATE.check);
    expect(await sqlState(() => rawResponse(A, clientA2, p, userA2))).toBe(SQLSTATE.check);
    expect(await sqlState(() => rawResponse(A, A.clientId, p, userA, "CHANGES_REQUESTED", null))).toBe(SQLSTATE.check);
    expect(await sqlState(() => rawResponse(A, A.clientId, p, userA, "CHANGES_REQUESTED", "   "))).toBe(SQLSTATE.check);
    expect(await sqlState(() => rawResponse(A, A.clientId, p, userA))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => rawResponse(A, A.clientId, p, userA))).toBe(SQLSTATE.check);
  });

  it("a resposta não muda nem se apaga; outra organização não a vê", async () => {
    const p = await proposal(A, A.clientId);
    await rawResponse(A, A.clientId, p, userA, "CHANGES_REQUESTED", "Mudar o título.");
    expect(await sqlState(() => inTenant(app, A.orgId, userA, () => app.query(`UPDATE "ClientProposalResponse" SET comment = 'outro' WHERE "proposalId" = $1`, [p])))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => inTenant(app, A.orgId, userA, () => app.query(`DELETE FROM "ClientProposalResponse" WHERE "proposalId" = $1`, [p])))).toBe(SQLSTATE.insufficientPrivilege);
    const seen = await inTenant(app, B.orgId, userB, () => app.query(`SELECT 1 FROM "ClientProposalResponse" WHERE "proposalId" = $1`, [p]));
    expect(seen.rowCount).toBe(0);
  });
});

describe("PDFs e registo", () => {
  it("proposta e factura: só as da empresa, visíveis e com PDF", async () => {
    const withPdf = await proposal(A, A.clientId, { pdfKey: `org/${A.orgId}/docs/prop.pdf` });
    const noPdf = await proposal(A, A.clientId);
    const draftPdf = await proposal(A, A.clientId, { status: "DRAFT", pdfKey: "x" });
    const otherPdf = await proposal(A, clientA2, { pdfKey: "y" });
    const doc = await store.document(sA, "proposal", withPdf);
    expect(doc?.key).toBe(`org/${A.orgId}/docs/prop.pdf`);
    expect(doc?.fileName).toMatch(/^Proposta PR-\d+ v1\.pdf$/);
    expect(await store.document(sA, "proposal", noPdf)).toBeNull();
    expect(await store.document(sA, "proposal", draftPdf)).toBeNull();
    expect(await store.document(sA, "proposal", otherPdf)).toBeNull();
    expect(await store.document(sB, "proposal", withPdf)).toBeNull();

    const invoiceId = id();
    await inTenant(app, A.orgId, teamA, async () => {
      await insert(app, "Invoice", { id: invoiceId, organizationId: A.orgId, clientId: A.clientId, projectId: A.projectId, subtotalMinor: "100", taxRate: 0, taxMinor: "0", totalMinor: "100", updatedAt: iso() });
      await insert(app, "InvoiceLine", { id: id(), organizationId: A.orgId, invoiceId, description: "Serviço", quantity: 1, unitAmountMinor: "100", taxRate: 0, totalMinor: "100" });
    });
    await owner.query(`UPDATE "Invoice" SET "pdfKey" = 'rascunho.pdf' WHERE id = $1`, [invoiceId]);
    expect(await store.document(sA, "invoice", invoiceId)).toBeNull(); // rascunho
    await inTenant(app, A.orgId, teamA, async () => {
      await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = 'FT ES2026/000001', "issuedAt" = now(), "dueAt" = now() + interval '5 days', "dueMinor" = "totalMinor" WHERE id = $1`, [invoiceId]);
      await insert(app, "LedgerEntry", { id: id(), organizationId: A.orgId, entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: "100", invoiceId, description: "emitida" });
    });
    expect(await store.document(sA, "invoice", invoiceId)).toEqual({ key: "rascunho.pdf", fileName: "FT ES2026-000001.pdf" });
    expect(await store.document(sA2, "invoice", invoiceId)).toBeNull();
    expect(await store.document(sB, "invoice", invoiceId)).toBeNull();
  });

  it("o download de um PDF fica no AuditLog, sem a chave", async () => {
    const p = await proposal(A, A.clientId, { pdfKey: "org/segredo/prop.pdf" });
    await store.logDocumentDownload(sA, "proposal", p, REQ);
    const log = await audits(p);
    expect(log.map((l) => [l.action, l.actorId])).toEqual([["portal.document_downloaded", userA]]);
    expect(JSON.stringify(log[0]!.after)).not.toContain("segredo");
  });
});

describe("utilizadores da empresa", () => {
  it("só os da empresa, o principal primeiro, sem os apagados", async () => {
    const colleague = await clientUser(A, A.clientId, "esc-a-colega", false);
    const gone = await clientUser(A, A.clientId, "esc-a-saiu", false);
    await owner.query(`UPDATE "User" SET "deletedAt" = now() WHERE id = $1`, [gone]);
    const users = await store.companyUsers(sA);
    expect(users.map((u) => u.userId)).toEqual([userA, colleague]);
    expect(users[0]!.isPrimary).toBe(true);
    expect((await store.companyUsers(sA2)).map((u) => u.userId)).toEqual([userA2]);
    expect((await store.companyUsers(sB)).map((u) => u.userId)).toEqual([userB]);
  });
});
