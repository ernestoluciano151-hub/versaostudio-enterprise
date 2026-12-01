// ADR-033 contra a base dos testes: pedidos registados no backoffice (D1) e eliminação com autorização prévia
// (D2 a D4). Prova que o OWNER elimina com a autorização registada na mesma transacção, que o ADMIN só pede, e
// que a base recusa o que a aplicação não deve fazer mesmo que o código falhe (triggers da migração
// 20261125090000): eliminar sem autorização, aprovar o próprio pedido, decidir sem ser OWNER, dois pendentes,
// pedido de um registo que não existe, apagar o registo das autorizações.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ApprovalDeps } from "@/application/governance/deletions";
import type { LeadAdminDeps } from "@/application/leads/manage-leads";
import type { Actor } from "@/domain/identity/authorization";
import { SQLSTATE, connect, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

const request = { ip: "10.1.2.3", userAgent: "vitest" };
const now = () => new Date().toISOString();
const openLimiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };
const TEST = { reason: "TEST" } as const;

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let other: Tenant;
let ownerActor: Actor;
let admin: Actor;
let leads: LeadAdminDeps;
let approvals: ApprovalDeps;
let uc: typeof import("@/application/leads/manage-leads");
let gov: typeof import("@/application/governance/deletions");

async function member(role: string, t: Tenant = T): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, updatedAt: now() });
  return { userId, organizationId: t.orgId, role: role as Actor["role"], grants: [] };
}

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `del-${id().slice(0, 6)}`);
  other = await seedTenant(app, `del2-${id().slice(0, 6)}`);
  ownerActor = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  admin = await member("ADMIN");
  uc = await import("@/application/leads/manage-leads");
  gov = await import("@/application/governance/deletions");
  const { PrismaLeadAdminStore } = await import("@/infra/leads/lead-store");
  const { PrismaDeletionStore } = await import("@/infra/governance/deletion-store");
  const clock = { now: () => new Date() };
  leads = { store: new PrismaLeadAdminStore(), deletions: new PrismaDeletionStore(), limiter: openLimiter, clock };
  const lead: ApprovalDeps["executors"]["LEAD"] = async (actor, entityId, approval, rq) => {
    const r = await uc.runLeadDelete(leads, actor, entityId, approval, rq);
    return r.ok ? { ok: true } : { ok: false, message: r.code };
  };
  const unused = async () => ({ ok: false as const, message: "não usado" });
  approvals = { deletions: leads.deletions, limiter: openLimiter, clock, executors: { LEAD: lead, FILE: unused, FILE_PURGE: unused, DELIVERABLE: unused } };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
});

// ── Dados de teste ──────────────────────────────────────────────────────────────────────────────

let seq = 0;
async function newLead(t: Tenant = T, o: { convertedClientId?: string } = {}): Promise<{ id: string; name: string }> {
  const leadId = id();
  const name = `Pessoa Teste ${++seq}`;
  await insert(owner, "Lead", { id: leadId, organizationId: t.orgId, name, phone: "+244 923 000 111", email: `p${seq}@exemplo.ao`, convertedClientId: o.convertedClientId ?? null, updatedAt: now() });
  return { id: leadId, name };
}
const leadExists = async (leadId: string) => (await owner.query(`SELECT 1 FROM "Lead" WHERE id = $1`, [leadId])).rowCount === 1;
const requests = async (entityId: string) => (await owner.query<{ status: string; direct: boolean; requestedById: string; decidedById: string | null; reason: string; expiresAt: Date | null }>(
  `SELECT status, direct, "requestedById", "decidedById", reason, "expiresAt" FROM "DeletionRequest" WHERE "entityId" = $1 ORDER BY "createdAt", id`, [entityId])).rows;
const auditsOf = async (entityId: string) => (await owner.query<{ action: string; severity: string; actorId: string | null; before: unknown; after: unknown }>(
  `SELECT action, severity, "actorId", before, after FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at, id`, [entityId])).rows;
const code = (r: { ok: boolean; code?: string }) => (r.ok ? "ok" : r.code);

/** SQL directo como a aplicação, com a sessão de `userId` (o caminho que o código usaria se falhasse). */
const asUser = (userId: string | null, sql: string, params: unknown[] = [], t: Tenant = T) =>
  sqlState(() => inTenant(app, t.orgId, userId, () => app.query(sql, params)));

// ── D1: registar ────────────────────────────────────────────────────────────────────────────────

describe("registar um pedido no backoffice (D1)", () => {
  it("fica na organização, com a origem, o responsável e o AuditLog USER sem dados pessoais", async () => {
    const raw = { name: "Joana Kiala", phone: "+244 912 345 678", email: "Joana@Exemplo.AO", company: "", service: "fotografia", package: "Meia Jornada", message: "Casamento.", channel: "presencial", informed: "sim" };
    const r = await uc.createManualLead(leads, admin, raw, request);
    if (!r.ok) throw new Error(r.code);
    const row = (await owner.query(`SELECT "organizationId", name, email, "serviceInterest", "utmSource", "ownerId", status FROM "Lead" WHERE id = $1`, [r.id])).rows[0];
    expect(row).toEqual({ organizationId: T.orgId, name: "Joana Kiala", email: "joana@exemplo.ao", serviceInterest: "Fotografia Profissional · Meia Jornada", utmSource: "backoffice:presencial", ownerId: admin.userId, status: "NEW" });
    const audit = await auditsOf(r.id);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "lead.create", actorId: admin.userId });
    const { PRIVACY_VERSION } = await import("@/domain/content/quote");
    expect(audit[0]!.after).toEqual({ origin: "backoffice", channel: "presencial", service: "fotografia", consent: true, privacyVersion: PRIVACY_VERSION });
    expect(JSON.stringify(audit[0])).not.toMatch(/Joana|912 345|exemplo/i);

    // Aparece na lista da organização, com o responsável; não na outra.
    const { PrismaLeadStore } = await import("@/infra/leads/lead-store");
    const mine = await new PrismaLeadStore(T.orgId).latest(ownerActor, 100);
    expect(mine.find((l) => l.id === r.id)).toMatchObject({ utmSource: "backoffice:presencial", ownerName: expect.stringMatching(/admin/) });
    const theirs = await new PrismaLeadStore(T.orgId).latest({ ...ownerActor, userId: other.ownerUserId, organizationId: other.orgId }, 100);
    expect(theirs.map((l) => l.id)).not.toContain(r.id);
  });

  it("sem lead:create ou sem a pessoa informada, nada é escrito", async () => {
    const before = (await owner.query(`SELECT count(*)::int AS n FROM "Lead" WHERE "organizationId" = $1`, [T.orgId])).rows[0].n;
    const raw = { name: "Outra Pessoa", phone: "+244 912 000 000", service: "fotografia", channel: "telefone", informed: "sim" };
    expect(code(await uc.createManualLead(leads, await member("PRODUCER"), raw, request))).toBe("forbidden");
    expect(code(await uc.createManualLead(leads, ownerActor, { ...raw, informed: "" }, request))).toBe("invalid");
    expect((await owner.query(`SELECT count(*)::int AS n FROM "Lead" WHERE "organizationId" = $1`, [T.orgId])).rows[0].n).toBe(before);
  });
});

// ── D2: eliminar ────────────────────────────────────────────────────────────────────────────────

describe("eliminar um pedido (D2 a D4)", () => {
  it("OWNER: apaga a linha, com a autorização directa e o AuditLog CRITICAL, sem dados pessoais", async () => {
    const l = await newLead();
    const subject = { reason: "SUBJECT_REQUEST", channel: "EMAIL", subjectRequestedAt: new Date().toISOString().slice(0, 10) };
    expect(await uc.deleteLead(leads, ownerActor, l.id, l.name, subject, request)).toEqual({ ok: true, requested: false });
    expect(await leadExists(l.id)).toBe(false);
    expect(await requests(l.id)).toEqual([{ status: "APPROVED", direct: true, requestedById: T.ownerUserId, decidedById: T.ownerUserId, reason: "SUBJECT_REQUEST", expiresAt: null }]);
    const audit = await auditsOf(l.id);
    expect(audit.map((a) => [a.action, a.severity])).toEqual([["lead.delete", "CRITICAL"]]);
    expect(JSON.stringify(audit)).not.toMatch(/Pessoa Teste|923 000|exemplo/);
    const reqId = (await owner.query(`SELECT id FROM "DeletionRequest" WHERE "entityId" = $1`, [l.id])).rows[0].id as string;
    const auth = await auditsOf(reqId);
    expect(auth.map((a) => a.action)).toEqual(["deletion.direct"]);
    expect(auth[0]!.after).toMatchObject({ target: "LEAD", entityId: l.id, reason: "SUBJECT_REQUEST", channel: "EMAIL" });
    expect(JSON.stringify(auth)).not.toMatch(/Pessoa Teste|923 000|exemplo/);
  });

  it("ADMIN: só pede; o OWNER aprova e a eliminação corre em nome dele", async () => {
    const l = await newLead();
    expect(await uc.deleteLead(leads, admin, l.id, l.name, TEST, request)).toEqual({ ok: true, requested: true });
    expect(await leadExists(l.id)).toBe(true);
    const [pending] = await requests(l.id);
    expect(pending).toMatchObject({ status: "PENDING", direct: false, requestedById: admin.userId, decidedById: null });
    expect(pending!.expiresAt!.getTime() - Date.now()).toBeGreaterThan(13 * 24 * 3600 * 1000);
    expect(code(await uc.deleteLead(leads, admin, l.id, l.name, TEST, request))).toBe("already_requested");

    const reqId = (await owner.query(`SELECT id FROM "DeletionRequest" WHERE "entityId" = $1`, [l.id])).rows[0].id as string;
    expect(code(await gov.approveDeletion(approvals, admin, reqId, request))).toBe("forbidden");
    expect(await gov.approveDeletion(approvals, ownerActor, reqId, request)).toEqual({ ok: true, type: "LEAD" });
    expect(await leadExists(l.id)).toBe(false);
    expect(await requests(l.id)).toEqual([{ status: "APPROVED", direct: false, requestedById: admin.userId, decidedById: T.ownerUserId, reason: "TEST", expiresAt: pending!.expiresAt }]);
    expect((await auditsOf(reqId)).map((a) => a.action)).toEqual(["deletion.request", "deletion.approve"]);
    expect((await auditsOf(l.id)).map((a) => [a.action, a.actorId])).toEqual([["lead.delete", T.ownerUserId]]);
    expect(code(await gov.approveDeletion(approvals, ownerActor, reqId, request))).toBe("not_pending");
  });

  it("recusar e cancelar não apagam nada", async () => {
    const a = await newLead();
    const b = await newLead();
    await uc.deleteLead(leads, admin, a.id, a.name, TEST, request);
    await uc.deleteLead(leads, admin, b.id, b.name, TEST, request);
    const idOf = async (leadId: string) => (await owner.query(`SELECT id FROM "DeletionRequest" WHERE "entityId" = $1`, [leadId])).rows[0].id as string;
    expect(code(await gov.rejectDeletion(approvals, ownerActor, await idOf(a.id), "Ainda é um cliente activo", request))).toBe("ok");
    expect(code(await gov.cancelDeletion(approvals, ownerActor, await idOf(b.id), request))).toBe("not_found");
    expect(code(await gov.cancelDeletion(approvals, admin, await idOf(b.id), request))).toBe("ok");
    expect((await requests(a.id)).map((r) => [r.status, r.decidedById])).toEqual([["REJECTED", T.ownerUserId]]);
    expect((await requests(b.id)).map((r) => [r.status, r.decidedById])).toEqual([["CANCELLED", admin.userId]]);
    expect(await leadExists(a.id)).toBe(true);
    expect(await leadExists(b.id)).toBe(true);
    // Depois de decidido, pode pedir-se de novo.
    expect(await uc.deleteLead(leads, admin, a.id, a.name, TEST, request)).toEqual({ ok: true, requested: true });
  });

  it("com cliente associado não se apaga: nem directo, nem por pedido", async () => {
    const l = await newLead(T, { convertedClientId: T.clientId });
    expect(code(await uc.deleteLead(leads, ownerActor, l.id, l.name, TEST, request))).toBe("linked");
    expect(code(await uc.deleteLead(leads, admin, l.id, l.name, TEST, request))).toBe("linked");
    expect(await leadExists(l.id)).toBe(true);
    expect(await requests(l.id)).toEqual([]);
  });

  it("um pendente vencido caduca ao abrir a lista; o do titular não tem prazo", async () => {
    const l = await newLead();
    const reqId = id();
    await asUser(admin.userId, `INSERT INTO "DeletionRequest" (id, "organizationId", "entityType", "entityId", reason, "requestedById", "expiresAt")
      VALUES ($1, $2, 'LEAD', $3, 'DUPLICATE', $4, now() + interval '1 second')`, [reqId, T.orgId, l.id, admin.userId]);
    await new Promise((r) => setTimeout(r, 1200));
    expect(code(await gov.approveDeletion(approvals, ownerActor, reqId, request))).toBe("expired");
    const list = await gov.listDeletions(approvals, ownerActor);
    if (!list.ok) throw new Error(list.code);
    expect(list.pending.map((p) => p.id)).not.toContain(reqId);
    expect((await requests(l.id)).map((r) => [r.status, r.decidedById])).toEqual([["EXPIRED", null]]);
    expect((await auditsOf(reqId)).map((a) => a.action)).toEqual(["deletion.expire"]);
    expect(await leadExists(l.id)).toBe(true);
  });
});

// ── A base impõe o essencial ────────────────────────────────────────────────────────────────────

describe("a base recusa (triggers e privilégios)", () => {
  const pending = (reqId: string, leadId: string, by: string, t: Tenant = T) =>
    asUser(by, `INSERT INTO "DeletionRequest" (id, "organizationId", "entityType", "entityId", reason, "requestedById", "expiresAt")
      VALUES ($1, $2, 'LEAD', $3, 'TEST', $4, now() + interval '14 days')`, [reqId, t.orgId, leadId, by], t);

  it("apagar um lead com sessão, sem autorização: nem o ADMIN, nem o OWNER", async () => {
    const l = await newLead();
    expect(await asUser(admin.userId, `DELETE FROM "Lead" WHERE id = $1`, [l.id])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(T.ownerUserId, `DELETE FROM "Lead" WHERE id = $1`, [l.id])).toBe(SQLSTATE.insufficientPrivilege);
    // Uma autorização directa de um ADMIN não nasce.
    expect(await asUser(admin.userId, `INSERT INTO "DeletionRequest" (id, "organizationId", "entityType", "entityId", reason, "requestedById", status, direct)
      VALUES ($1, $2, 'LEAD', $3, 'TEST', $4, 'APPROVED', true)`, [id(), T.orgId, l.id, admin.userId])).toBe(SQLSTATE.insufficientPrivilege);
    // Com a autorização directa do OWNER, na mesma transacção, passa.
    expect(await asUser(T.ownerUserId, `WITH a AS (INSERT INTO "DeletionRequest" (id, "organizationId", "entityType", "entityId", reason, "requestedById", status, direct)
      VALUES ($1, $2, 'LEAD', $3, 'TEST', $4, 'APPROVED', true) RETURNING 1) SELECT 1 FROM a`, [id(), T.orgId, l.id, T.ownerUserId])).toBe(SQLSTATE.ok);
    // …mas numa transacção já terminada a autorização não serve para outra.
    expect(await asUser(T.ownerUserId, `DELETE FROM "Lead" WHERE id = $1`, [l.id])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await leadExists(l.id)).toBe(true);
  });

  it("quem pede é a sessão; um só pendente; o registo tem de existir", async () => {
    const l = await newLead();
    expect(await pending(id(), l.id, T.ownerUserId).then(() => asUser(admin.userId, `INSERT INTO "DeletionRequest" (id, "organizationId", "entityType", "entityId", reason, "requestedById")
      VALUES ($1, $2, 'LEAD', $3, 'TEST', $4)`, [id(), T.orgId, l.id, T.ownerUserId]))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await pending(id(), l.id, admin.userId)).toBe(SQLSTATE.unique);
    expect(await pending(id(), id(), admin.userId)).toBe(SQLSTATE.foreignKey);
    // Um lead da outra organização não se pede daqui.
    const theirs = await newLead(other);
    expect(await pending(id(), theirs.id, admin.userId)).toBe(SQLSTATE.foreignKey);
  });

  it("ninguém decide o próprio pedido; só um OWNER aprova ou recusa; quem pediu cancela", async () => {
    const l = await newLead();
    const mine = id();
    expect(await pending(mine, l.id, T.ownerUserId)).toBe(SQLSTATE.ok);
    expect(await asUser(T.ownerUserId, `UPDATE "DeletionRequest" SET status = 'APPROVED' WHERE id = $1`, [mine])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(admin.userId, `UPDATE "DeletionRequest" SET status = 'APPROVED' WHERE id = $1`, [mine])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(admin.userId, `UPDATE "DeletionRequest" SET status = 'CANCELLED' WHERE id = $1`, [mine])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(T.ownerUserId, `UPDATE "DeletionRequest" SET status = 'EXPIRED' WHERE id = $1`, [mine])).toBe(SQLSTATE.check);
    expect(await asUser(T.ownerUserId, `UPDATE "DeletionRequest" SET reason = 'SPAM' WHERE id = $1`, [mine])).toBe(SQLSTATE.check);
    expect(await asUser(T.ownerUserId, `UPDATE "DeletionRequest" SET status = 'CANCELLED' WHERE id = $1`, [mine])).toBe(SQLSTATE.ok);
    expect(await asUser(T.ownerUserId, `UPDATE "DeletionRequest" SET status = 'REJECTED' WHERE id = $1`, [mine])).toBe(SQLSTATE.check);
  });

  it("o registo das autorizações não se apaga nem se esvazia", async () => {
    const l = await newLead();
    const r = id();
    await pending(r, l.id, admin.userId);
    expect(await asUser(T.ownerUserId, `DELETE FROM "DeletionRequest" WHERE id = $1`, [r])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(T.ownerUserId, `TRUNCATE "DeletionRequest"`)).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => owner.query(`DELETE FROM "DeletionRequest" WHERE id = $1`, [r]))).toBe(SQLSTATE.insufficientPrivilege);
    expect((await requests(l.id)).map((x) => x.status)).toEqual(["PENDING"]);
  });

  it("ficheiros e entregáveis: com sessão, sem autorização, a base não deixa eliminar", async () => {
    const fileId = id();
    await insert(owner, "FileObject", {
      id: fileId, organizationId: T.orgId, projectId: T.projectId, clientId: T.clientId, bucket: "b", storageKey: `org/${T.orgId}/files/${fileId}`,
      fileName: "foto.png", mimeType: "image/png", kind: "PHOTO", sizeBytes: "10", uploadedById: T.ownerUserId,
    });
    const deliverableId = id();
    await insert(owner, "Deliverable", { id: deliverableId, organizationId: T.orgId, projectId: T.projectId, title: "Rascunho", status: "DRAFT", updatedAt: now() });
    for (const user of [admin.userId, T.ownerUserId]) {
      expect(await asUser(user, `UPDATE "FileObject" SET "deletedAt" = now(), "purgeAt" = now() + interval '30 days' WHERE id = $1`, [fileId])).toBe(SQLSTATE.insufficientPrivilege);
      expect(await asUser(user, `DELETE FROM "Deliverable" WHERE id = $1`, [deliverableId])).toBe(SQLSTATE.insufficientPrivilege);
      expect(await asUser(user, `UPDATE "Deliverable" SET status = 'PURGED', "purgedAt" = now() WHERE id = $1`, [deliverableId])).toBe(SQLSTATE.insufficientPrivilege);
    }
    // Sem utilizador (tarefas de sistema, como a eliminação definitiva dos 30 dias) a guarda não se aplica.
    expect(await asUser(null, `UPDATE "FileObject" SET "deletedAt" = now(), "purgeAt" = now() + interval '30 days' WHERE id = $1`, [fileId])).toBe(SQLSTATE.ok);
    expect(await asUser(null, `DELETE FROM "Deliverable" WHERE id = $1`, [deliverableId])).toBe(SQLSTATE.ok);
  });
});
