// ADR-027: entregáveis no backoffice contra a base dos testes (RLS, FKs RESTRICT, triggers, privilégios
// por coluna) e o S3 local. Prova D1 (retirar = ARCHIVED, publishedAt fica), D2 (apagar só o que nunca
// saiu e não tem registos; o resto passa a PURGED, com os ficheiros eliminados na biblioteca), D3
// ajustado (todos vêem «Bloqueado: pagamento pendente»; saldo e factura só com ledger:read), o âmbito
// «own» e que nada apaga linhas só de acrescentar.
import { createHash, randomBytes } from "node:crypto";
import { CreateBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { DeliverableDeps, DeliverableResult } from "@/application/delivery/deliverables";
import type { DownloadDeps } from "@/application/storage/download";
import type { Actor } from "@/domain/identity/authorization";
import { connect, id, inTenant, insert, newUser, seedTenant, type Tenant } from "./helpers";

// ADR-033: cada eliminação leva um motivo.
const DEL_REASON = { reason: "TEST" } as const;

const bucket = "versaostudio-deliverables";
const request = { ip: "10.9.8.7", userAgent: "vitest" };
const now = () => new Date().toISOString();
const DAY = 24 * 60 * 60 * 1000;

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let other: Tenant;
let ownerActor: Actor;
let deps: DeliverableDeps;
let downloads: DownloadDeps;
let s3: S3Client;
let uc: typeof import("@/application/delivery/deliverables");
let dl: typeof import("@/application/storage/download");
let lib: typeof import("@/application/storage/library");
let libraryDeps: import("@/application/storage/library").LibraryDeps;

const openLimiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `dv-${id().slice(0, 6)}`);
  other = await seedTenant(app, `dv2-${id().slice(0, 6)}`);
  ownerActor = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  uc = await import("@/application/delivery/deliverables");
  dl = await import("@/application/storage/download");
  lib = await import("@/application/storage/library");
  const { PrismaDeliverableStore } = await import("@/infra/storage/deliverable-store");
  const { PrismaDownloadStore, PrismaReleaseStore } = await import("@/infra/storage/download-store");
  const { PrismaLibraryStore } = await import("@/infra/storage/library-store");
  const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
  const endpoint = inject("s3Endpoint");
  const credentials = { accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") };
  s3 = new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials });
  await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => undefined);
  const { PrismaDeletionStore } = await import("@/infra/governance/deletion-store");
  deps = { store: new PrismaDeliverableStore(), releases: new PrismaReleaseStore(), limiter: openLimiter, clock: { now: () => new Date() }, deletions: new PrismaDeletionStore() };
  downloads = { store: new PrismaDownloadStore(), storage: new R2ObjectStorage({ endpoint, bucket, ...credentials }), limiter: openLimiter, clock: { now: () => new Date() } };
  libraryDeps = { store: new PrismaLibraryStore(), limiter: openLimiter, clock: { now: () => new Date() }, deletions: new PrismaDeletionStore() };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
  s3.destroy();
});

// ── Dados de teste ──────────────────────────────────────────────────────────────────────────────

let seq = 0;

async function newProject(t: Tenant = T, clientId = t.clientId): Promise<string> {
  const projectId = id();
  await insert(owner, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `DV-${++seq}-${projectId.slice(0, 6)}`, name: `Projecto ${seq}`, type: "PHOTOGRAPHY", updatedAt: now() });
  return projectId;
}

interface Delivery { projectId: string; deliverableId: string; fileId: string; title: string }

/** Entregável com um ficheiro verificado no S3. Publicado por omissão; sem protecção por omissão. */
async function delivery(o: { t?: Tenant; projectId?: string; status?: string; isProtected?: boolean; title?: string } = {}): Promise<Delivery> {
  const t = o.t ?? T;
  const projectId = o.projectId ?? await newProject(t);
  const deliverableId = id();
  const status = o.status ?? "PUBLISHED";
  const title = o.title ?? `Masters ${++seq}`;
  await insert(owner, "Deliverable", {
    id: deliverableId, organizationId: t.orgId, projectId, title, status, isProtected: o.isProtected ?? false,
    publishedAt: status === "DRAFT" ? null : now(), updatedAt: now(),
  });
  const fileId = await file(t, projectId, deliverableId);
  return { projectId, deliverableId, fileId, title };
}

async function file(t: Tenant, projectId: string, deliverableId: string | null): Promise<string> {
  const fileId = id();
  const key = `org/${t.orgId}/files/${fileId}`;
  const body = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(1000)]);
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body }));
  await insert(owner, "FileObject", {
    id: fileId, organizationId: t.orgId, projectId, clientId: t.clientId, deliverableId, bucket, storageKey: key, fileName: `foto-${seq}.png`,
    mimeType: "image/png", kind: "PHOTO", sizeBytes: String(body.length), uploadedById: t.ownerUserId,
  });
  await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $3, "checksumSha256" = $2, "completedAt" = now() WHERE id = $1`, [fileId, "0".repeat(64), createHash("md5").update(body).digest("hex")]);
  await owner.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN', "scannedAt" = now(), "sha256VerifiedAt" = now() WHERE id = $1`, [fileId]);
  return fileId;
}

async function member(role: string, t: Tenant = T): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, updatedAt: now() });
  return { userId, organizationId: t.orgId, role: role as Actor["role"], grants: [] };
}

async function clientActor(t: Tenant = T): Promise<Actor> {
  const userId = await newUser(owner, "portal");
  await insert(owner, "ClientUser", { id: id(), organizationId: t.orgId, clientId: t.clientId, userId });
  return { userId, organizationId: t.orgId, role: "CLIENT", grants: [] };
}

async function assign(actor: Actor, projectId: string): Promise<void> {
  await insert(owner, "ProjectAssignment", { id: id(), organizationId: actor.organizationId, projectId, userId: actor.userId, assignedById: T.ownerUserId });
}

/** Factura emitida e por pagar no projecto: o cliente fica em dívida. */
async function debt(projectId: string, total: bigint): Promise<void> {
  const invoiceId = id();
  await inTenant(app, T.orgId, T.ownerUserId, async () => {
    await insert(app, "Invoice", {
      id: invoiceId, organizationId: T.orgId, clientId: T.clientId, projectId, type: "INVOICE", currency: "AOA",
      subtotalMinor: total.toString(), taxRate: 0, taxMinor: "0", totalMinor: total.toString(), updatedAt: now(),
    });
    await insert(app, "InvoiceLine", { id: id(), organizationId: T.orgId, invoiceId, description: "Serviço", quantity: 1, unitAmountMinor: total.toString(), taxRate: 0, totalMinor: total.toString() });
    await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now(), "dueMinor" = "totalMinor" WHERE id = $1`, [invoiceId, `FT DV2026/${String(++seq).padStart(6, "0")}`]);
    await insert(app, "LedgerEntry", {
      id: id(), organizationId: T.orgId, entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: total.toString(), currency: "AOA", invoiceId, description: "INVOICE_ISSUED",
    });
  });
}

const code = (r: DeliverableResult | { ok: boolean; code?: string }) => (r.ok ? "ok" : (r as { code: string }).code);
const download = async (actor: Actor, fileId: string) => {
  const r = await dl.downloadFile(downloads, actor, fileId, request);
  return r.ok ? "ok" : r.code;
};
const maybeRow = async (deliverableId: string) => (await owner.query<{ status: string; publishedAt: Date | null; purgedAt: Date | null }>(
  `SELECT status, "publishedAt", "purgedAt" FROM "Deliverable" WHERE id = $1`, [deliverableId])).rows[0];
const row = async (deliverableId: string) => {
  const r = await maybeRow(deliverableId);
  if (!r) throw new Error(`Deliverable ${deliverableId} não existe`);
  return r;
};
const fileRow = async (fileId: string) => {
  const r = (await owner.query<{ deliverableId: string | null; deletedAt: Date | null; purgeAt: Date | null }>(
    `SELECT "deliverableId", "deletedAt", "purgeAt" FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];
  if (!r) throw new Error(`FileObject ${fileId} não existe`);
  return r;
};
const audits = async (entityId: string) => (await owner.query<{ action: string; severity: string; actorId: string }>(
  `SELECT action, severity, "actorId" FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at, id`, [entityId])).rows;
const logCount = async () => Number((await owner.query(`SELECT count(*) FROM "FileAccessLog"`)).rows[0].count);

// ── Listar e ver ────────────────────────────────────────────────────────────────────────────────

describe("listar e ver (ADR-027)", () => {
  it("lista só os da organização; os eliminados só com o estado «Eliminado»; filtros por projecto e cliente", async () => {
    const mine = await delivery();
    const theirs = await delivery({ t: other });
    const purged = await delivery({ projectId: mine.projectId });
    await owner.query(`UPDATE "Deliverable" SET status = 'PURGED', "purgedAt" = now() WHERE id = $1`, [purged.deliverableId]);

    const all = await uc.listDeliverables(deps, ownerActor, {});
    if (!all.ok) throw new Error(all.code);
    const ids = all.page.rows.map((r) => r.id);
    expect(ids).toContain(mine.deliverableId);
    expect(ids).not.toContain(theirs.deliverableId);
    expect(ids).not.toContain(purged.deliverableId);

    const onlyPurged = await uc.listDeliverables(deps, ownerActor, { estado: "PURGED" });
    expect(onlyPurged.ok && onlyPurged.page.rows.map((r) => r.id)).toEqual([purged.deliverableId]);

    const byProject = await uc.listDeliverables(deps, ownerActor, { projecto: mine.projectId });
    expect(byProject.ok && byProject.page.rows.map((r) => r.id)).toEqual([mine.deliverableId]);
    const byClient = await uc.listDeliverables(deps, ownerActor, { cliente: T.clientId });
    expect(byClient.ok && byClient.page.rows.every((r) => r.clientId === T.clientId)).toBe(true);
    expect(byProject.ok && byProject.page.rows[0]).toMatchObject({ fileCount: 1, status: "PUBLISHED", clientId: T.clientId });

    // Outra organização: o detalhe não existe (filtro explícito e RLS).
    expect(code(await uc.getDeliverablePage(deps, ownerActor, theirs.deliverableId))).toBe("not_found");
  });

  it("«own»: um fotógrafo só vê os entregáveis dos projectos atribuídos", async () => {
    const photographer = await member("CONTENT_MANAGER");
    const assigned = await delivery();
    const notAssigned = await delivery();
    await assign(photographer, assigned.projectId);
    const r = await uc.listDeliverables(deps, photographer, {});
    expect(r.ok && r.page.rows.map((x) => x.id)).toEqual([assigned.deliverableId]);
    expect(r.ok && r.page.options.projects.map((p) => p.id)).toEqual([assigned.projectId]);
    // O filtro por cliente não alarga o âmbito.
    const byClient = await uc.listDeliverables(deps, photographer, { cliente: T.clientId });
    expect(byClient.ok && byClient.page.rows.map((x) => x.id)).toEqual([assigned.deliverableId]);
    expect(code(await uc.getDeliverablePage(deps, photographer, assigned.deliverableId))).toBe("ok");
    expect(code(await uc.getDeliverablePage(deps, photographer, notAssigned.deliverableId))).toBe("not_found");
  });

  it("D3: todos vêem «Bloqueado: pagamento pendente»; o saldo e a factura só quem tem ledger:read", async () => {
    const d = await delivery({ isProtected: true });
    await debt(d.projectId, 150_000n);
    expect(await download(await clientActor(), d.fileId)).toBe("payment_required");

    const producer = await uc.getDeliverablePage(deps, await member("PRODUCER"), d.deliverableId);
    if (!producer.ok) throw new Error(producer.code);
    expect(producer.page.clientView).toEqual({ kind: "payment_pending" });
    expect(producer.page.finance).toBeNull();

    const own = await uc.getDeliverablePage(deps, ownerActor, d.deliverableId);
    if (!own.ok) throw new Error(own.code);
    expect(own.page.clientView).toEqual({ kind: "payment_pending" });
    expect(own.page.finance).toEqual({ balances: [{ currency: "AOA", balanceMinor: 150_000n }], hasRegisteredCharge: true });
    // ADR-034 (D2): o ADMIN perdeu ledger:read; vê o estado do entregável, mas não o saldo nem a factura.
    const admin = await uc.getDeliverablePage(deps, await member("ADMIN"), d.deliverableId);
    if (!admin.ok) throw new Error(admin.code);
    expect(admin.page.clientView).toEqual({ kind: "payment_pending" });
    expect(admin.page.finance).toBeNull();

    // O FINANCE_MANAGER tem ledger:read mas não deliverable:read: a matriz não muda.
    expect(code(await uc.getDeliverablePage(deps, await member("FINANCE_MANAGER"), d.deliverableId))).toBe("forbidden");
    expect(code(await uc.listDeliverables(deps, await member("FINANCE_MANAGER"), {}))).toBe("forbidden");
  });
});

// ── D1: retirar do cliente ──────────────────────────────────────────────────────────────────────

describe("retirar do cliente (D1)", () => {
  it("o cliente perde o download logo a seguir; ARCHIVED com publishedAt; AuditLog WARNING", async () => {
    const d = await delivery();
    const client = await clientActor();
    expect(await download(client, d.fileId)).toBe("ok");
    const before = await row(d.deliverableId);

    expect(code(await uc.withdrawDeliverable(deps, ownerActor, d.deliverableId, false, request))).toBe("confirmation_required");
    expect((await row(d.deliverableId)).status).toBe("PUBLISHED");
    expect(code(await uc.withdrawDeliverable(deps, await member("CONTENT_MANAGER"), d.deliverableId, true, request))).toBe("forbidden");

    const producer = await member("PRODUCER");
    expect(code(await uc.withdrawDeliverable(deps, producer, d.deliverableId, true, request))).toBe("ok");
    const after = await row(d.deliverableId);
    expect(after.status).toBe("ARCHIVED");
    expect(after.publishedAt).toEqual(before.publishedAt);
    expect(await download(client, d.fileId)).toBe("not_found");
    // A equipa continua a descarregar (ADR-016 §2.8).
    expect(await download(ownerActor, d.fileId)).toBe("ok");
    expect(await audits(d.deliverableId)).toEqual([{ action: "deliverable.withdraw", severity: "WARNING", actorId: producer.userId }]);

    // Já fora do cliente: nada a retirar.
    expect(code(await uc.withdrawDeliverable(deps, ownerActor, d.deliverableId, true, request))).toBe("not_published");
    const other2 = await delivery({ t: other });
    expect(code(await uc.withdrawDeliverable(deps, ownerActor, other2.deliverableId, true, request))).toBe("not_found");
    expect((await row(other2.deliverableId)).status).toBe("PUBLISHED");
  });
});

// ── Tirar um ficheiro ───────────────────────────────────────────────────────────────────────────

describe("tirar um ficheiro do entregável", () => {
  it("recusado com o entregável com o cliente; depois de retirado, sai e fica na biblioteca", async () => {
    const d = await delivery();
    expect(code(await uc.detachDeliverableFile(deps, ownerActor, d.deliverableId, d.fileId, request))).toBe("published");
    expect((await fileRow(d.fileId)).deliverableId).toBe(d.deliverableId);

    expect(code(await uc.withdrawDeliverable(deps, ownerActor, d.deliverableId, true, request))).toBe("ok");
    expect(code(await uc.detachDeliverableFile(deps, ownerActor, d.deliverableId, id(), request))).toBe("not_found");
    expect(code(await uc.detachDeliverableFile(deps, ownerActor, d.deliverableId, d.fileId, request))).toBe("ok");
    expect(await fileRow(d.fileId)).toMatchObject({ deliverableId: null, deletedAt: null });
    const history = (await owner.query(`SELECT action, reason, "deliverableId" FROM "FileAccessLog" WHERE "fileId" = $1 AND action = 'MOVED'`, [d.fileId])).rows;
    expect(history).toEqual([{ action: "MOVED", reason: `retirado do entregável «${d.title}»`, deliverableId: null }]);
    expect((await audits(d.deliverableId)).map((a) => a.action)).toEqual(["deliverable.withdraw", "deliverable.file.detach"]);
    // Agora é um ficheiro como os outros: elimina-se na biblioteca.
    expect(code(await lib.deleteFile(libraryDeps, ownerActor, d.fileId, DEL_REASON, request))).toBe("ok");
  });
});

// ── D2: eliminar ────────────────────────────────────────────────────────────────────────────────

describe("eliminar (D2)", () => {
  it("nunca publicado e sem registos: apaga a linha; o ficheiro fica na biblioteca, sem eliminar", async () => {
    const d = await delivery({ status: "DRAFT" });
    expect(code(await uc.deleteDeliverable(deps, await member("PRODUCER"), d.deliverableId, d.title, DEL_REASON, request))).toBe("forbidden");
    expect(code(await uc.deleteDeliverable(deps, ownerActor, d.deliverableId, "outro título", DEL_REASON, request))).toBe("confirmation_mismatch");
    expect(await maybeRow(d.deliverableId)).toBeDefined();

    const page = await uc.getDeliverablePage(deps, ownerActor, d.deliverableId);
    expect(page.ok && page.page.deleteMode).toBe("hard");
    // ADR-033: o ADMIN só pede; nada é eliminado até o OWNER aprovar.
    const admin = await member("ADMIN");
    const asked = await uc.deleteDeliverable(deps, admin, d.deliverableId, `  ${d.title} `, DEL_REASON, request);
    if (!asked.ok || !asked.requested) throw new Error("esperava um pedido de eliminação");
    expect(await maybeRow(d.deliverableId)).toBeDefined();
    expect(code(await uc.deleteDeliverable(deps, admin, d.deliverableId, d.title, DEL_REASON, request))).toBe("already_requested");

    const gov = await import("@/application/governance/deletions");
    const approval = { ...deps, executors: { DELIVERABLE: async (actor: Actor, entityId: string, a: import("@/application/governance/deletions").DeletionApproval, rq: typeof request) => {
      const r = await uc.runDeliverableDelete(deps, actor, entityId, null, a, rq);
      return r.ok ? { ok: true as const } : { ok: false as const, message: r.code };
    } } } as unknown as import("@/application/governance/deletions").ApprovalDeps;
    expect(code(await gov.approveDeletion(approval, admin, asked.requestId, request))).toBe("forbidden");
    const done = await gov.approveDeletion(approval, ownerActor, asked.requestId, request);
    expect(code(done)).toBe("ok");
    expect(await maybeRow(d.deliverableId)).toBeUndefined();
    expect(await fileRow(d.fileId)).toMatchObject({ deliverableId: null, deletedAt: null });
    expect(await audits(d.deliverableId)).toEqual([{ action: "deliverable.delete", severity: "CRITICAL", actorId: T.ownerUserId }]);
    expect((await audits(asked.requestId)).map((a) => a.action)).toEqual(["deletion.request", "deletion.approve"]);
  });

  it("publicado e com registos: PURGED; os ficheiros saem e ficam eliminados com 30 dias; nada se apaga", async () => {
    const d = await delivery();
    const extra = await file(T, d.projectId, d.deliverableId);
    const client = await clientActor();
    expect(await download(client, d.fileId)).toBe("ok");
    const logsBefore = await logCount();

    const page = await uc.getDeliverablePage(deps, ownerActor, d.deliverableId);
    expect(page.ok && page.page.deleteMode).toBe("purge");
    const r = await uc.deleteDeliverable(deps, ownerActor, d.deliverableId, d.title, DEL_REASON, request);
    if (!r.ok) throw new Error(r.code);
    if (r.requested) throw new Error("o OWNER elimina directamente");
    expect({ mode: r.mode, files: r.files }).toEqual({ mode: "purge", files: 2 });

    const after = await row(d.deliverableId);
    expect(after.status).toBe("PURGED");
    expect(after.purgedAt).not.toBeNull();
    expect(after.publishedAt).not.toBeNull();
    for (const f of [d.fileId, extra]) {
      const fr = await fileRow(f);
      expect(fr.deliverableId).toBeNull();
      expect(fr.deletedAt).not.toBeNull();
      expect(Math.round((fr.purgeAt!.getTime() - Date.now()) / DAY)).toBe(30);
    }
    // Só se acrescentou: um DELETE por ficheiro; o DOWNLOAD do cliente continua lá.
    expect(await logCount()).toBe(logsBefore + 2);
    expect((await owner.query(`SELECT count(*) FROM "FileAccessLog" WHERE "deliverableId" = $1 AND action = 'DOWNLOAD'`, [d.deliverableId])).rows[0].count).toBe("1");
    expect(await audits(d.deliverableId)).toEqual([{ action: "deliverable.purge", severity: "CRITICAL", actorId: T.ownerUserId }]);

    expect(await download(client, d.fileId)).toBe("not_found");
    expect(code(await uc.deleteDeliverable(deps, ownerActor, d.deliverableId, d.title, DEL_REASON, request))).toBe("already_purged");
    expect(code(await uc.withdrawDeliverable(deps, ownerActor, d.deliverableId, true, request))).toBe("not_published");
    // Restaura-se na biblioteca, como qualquer ficheiro eliminado (ADR-021), já fora do entregável.
    expect(code(await lib.restoreFile(libraryDeps, ownerActor, d.fileId, request))).toBe("ok");
    expect(await fileRow(d.fileId)).toMatchObject({ deliverableId: null, deletedAt: null });
  });

  it("rascunho com registos (envio directo para o entregável): PURGED, porque a base não deixa apagar", async () => {
    const d = await delivery({ status: "DRAFT" });
    await insert(owner, "FileAccessLog", { id: id(), organizationId: T.orgId, fileId: d.fileId, deliverableId: d.deliverableId, userId: T.ownerUserId, action: "UPLOAD_STARTED" });
    // A FK RESTRICT: nem o dono do esquema apaga um entregável com registos de acesso.
    await owner.query(`UPDATE "FileObject" SET "deliverableId" = NULL WHERE id = $1`, [d.fileId]);
    const fk = await owner.query(`DELETE FROM "Deliverable" WHERE id = $1`, [d.deliverableId]).then(() => "OK", (e: { code?: string }) => e.code);
    expect(fk).toBe("23503");
    await owner.query(`UPDATE "FileObject" SET "deliverableId" = $2 WHERE id = $1`, [d.fileId, d.deliverableId]);

    const r = await uc.deleteDeliverable(deps, ownerActor, d.deliverableId, d.title, DEL_REASON, request);
    expect(r.ok && !r.requested && r.mode).toBe("purge");
    expect((await row(d.deliverableId)).status).toBe("PURGED");
  });
});

// ── ADR-028: libertação e retenção na página ────────────────────────────────────────────────────

describe("ADR-028: libertar ao cliente e data de retenção", () => {
  const reason = "Projecto sem custo, acordado por escrito com o cliente";
  const auditRows = async (entityId: string, action: string) => (await owner.query<{ severity: string; actorId: string; before: unknown; after: unknown }>(
    `SELECT severity, "actorId", before, after FROM "AuditLog" WHERE "entityId" = $1 AND action = $2 ORDER BY at, id`, [entityId, action])).rows;

  it("libertar: o cliente em dívida passa a descarregar; revogar volta a bloquear; nada financeiro muda", async () => {
    const d = await delivery({ isProtected: true });
    await debt(d.projectId, 5_000n);
    const client = await clientActor();
    const ledger = async () => Number((await owner.query(`SELECT count(*) FROM "LedgerEntry" WHERE "organizationId" = $1`, [T.orgId])).rows[0].count);
    const ledgerBefore = await ledger();
    expect(await download(client, d.fileId)).toBe("payment_required");

    // Só deliverable:release (OWNER e FINANCE_MANAGER); ADMIN e PRODUCER não.
    expect(code(await uc.releaseFromDeliverablePage(deps, await member("ADMIN"), d.deliverableId, reason, request))).toBe("forbidden");
    expect(code(await uc.releaseFromDeliverablePage(deps, await member("PRODUCER"), d.deliverableId, reason, request))).toBe("forbidden");
    expect(code(await uc.releaseFromDeliverablePage(deps, ownerActor, d.deliverableId, "curta", request))).toBe("invalid_reason");

    expect(code(await uc.releaseFromDeliverablePage(deps, ownerActor, d.deliverableId, reason, request))).toBe("ok");
    expect(code(await uc.releaseFromDeliverablePage(deps, ownerActor, d.deliverableId, reason, request))).toBe("already_released");
    const page = await uc.getDeliverablePage(deps, ownerActor, d.deliverableId);
    expect(page.ok && page.page.clientView).toEqual({ kind: "available", released: true });
    expect(await download(client, d.fileId)).toBe("ok");

    expect(code(await uc.revokeFromDeliverablePage(deps, ownerActor, d.deliverableId, false, request))).toBe("confirmation_required");
    expect(code(await uc.revokeFromDeliverablePage(deps, ownerActor, d.deliverableId, true, request))).toBe("ok");
    expect(code(await uc.revokeFromDeliverablePage(deps, ownerActor, d.deliverableId, true, request))).toBe("not_released");
    expect(await download(client, d.fileId)).toBe("payment_required");

    expect((await auditRows(d.deliverableId, "deliverable.release")).map((a) => a.severity)).toEqual(["CRITICAL"]);
    expect((await auditRows(d.deliverableId, "deliverable.release.revoke")).map((a) => a.severity)).toEqual(["CRITICAL"]);
    expect(await ledger()).toBe(ledgerBefore);
  });

  it("libertar: não protegido, eliminado ou de outra organização é recusado", async () => {
    const open = await delivery({ isProtected: false });
    expect(code(await uc.releaseFromDeliverablePage(deps, ownerActor, open.deliverableId, reason, request))).toBe("not_protected");
    const purged = await delivery({ isProtected: true });
    await owner.query(`UPDATE "Deliverable" SET status = 'PURGED', "purgedAt" = now() WHERE id = $1`, [purged.deliverableId]);
    expect(code(await uc.releaseFromDeliverablePage(deps, ownerActor, purged.deliverableId, reason, request))).toBe("already_purged");
    const theirs = await delivery({ t: other, isProtected: true });
    expect(code(await uc.releaseFromDeliverablePage(deps, ownerActor, theirs.deliverableId, reason, request))).toBe("not_found");
  });

  it("regressão: o store da libertação nunca liberta um entregável eliminado (corrida com a eliminação)", async () => {
    const purged = await delivery({ isProtected: true });
    await owner.query(`UPDATE "Deliverable" SET status = 'PURGED', "purgedAt" = now() WHERE id = $1`, [purged.deliverableId]);
    // Directamente no caso de uso da ST-6.3, sem a verificação da página: a escrita condicional recusa.
    expect(await dl.releaseDeliverable(deps.releases, ownerActor, purged.deliverableId, reason, request)).toMatchObject({ ok: false, code: "conflict" });
    expect((await owner.query(`SELECT "releasedAt" FROM "Deliverable" WHERE id = $1`, [purged.deliverableId])).rows[0].releasedAt).toBeNull();
  });

  it("retenção: OWNER e ADMIN marcam e tiram a data, com auditoria; PRODUCER não; eliminado e outra organização não", async () => {
    const d = await delivery({ status: "ARCHIVED" });
    const admin = await member("ADMIN");
    expect(code(await uc.setDeliverableRetention(deps, await member("PRODUCER"), d.deliverableId, "2030-01-15", request))).toBe("forbidden");
    expect(code(await uc.setDeliverableRetention(deps, admin, d.deliverableId, "2020-01-15", request))).toBe("invalid_retention");

    expect(await uc.setDeliverableRetention(deps, admin, d.deliverableId, "2030-01-15", request)).toEqual({ ok: true, purgeAt: new Date("2030-01-14T23:00:00Z") });
    const stored = async () => (await owner.query<{ purgeAt: Date | null }>(`SELECT "purgeAt" FROM "Deliverable" WHERE id = $1`, [d.deliverableId])).rows[0]?.purgeAt ?? null;
    expect(await stored()).toEqual(new Date("2030-01-14T23:00:00Z"));
    expect(await uc.setDeliverableRetention(deps, ownerActor, d.deliverableId, "", request)).toEqual({ ok: true, purgeAt: null });
    expect(await stored()).toBeNull();

    const a = await auditRows(d.deliverableId, "deliverable.retention.set");
    expect(a.map((x) => [x.severity, x.actorId])).toEqual([["WARNING", admin.userId], ["WARNING", T.ownerUserId]]);
    expect(a[0]).toMatchObject({ before: { purgeAt: null }, after: { purgeAt: "2030-01-14T23:00:00.000Z" } });
    expect(a[1]).toMatchObject({ before: { purgeAt: "2030-01-14T23:00:00.000Z" }, after: { purgeAt: null } });

    const purged = await delivery();
    await owner.query(`UPDATE "Deliverable" SET status = 'PURGED', "purgedAt" = now() WHERE id = $1`, [purged.deliverableId]);
    expect(code(await uc.setDeliverableRetention(deps, ownerActor, purged.deliverableId, "2030-01-15", request))).toBe("already_purged");
    const theirs = await delivery({ t: other });
    expect(code(await uc.setDeliverableRetention(deps, ownerActor, theirs.deliverableId, "2030-01-15", request))).toBe("not_found");
  });

  it("retenção vencida: aparece no filtro e na página; nada é eliminado sozinho", async () => {
    const projectId = await newProject();
    const due = await delivery({ projectId, status: "ARCHIVED" });
    const later = await delivery({ projectId, status: "ARCHIVED" });
    const none = await delivery({ projectId, status: "ARCHIVED" });
    await owner.query(`UPDATE "Deliverable" SET "purgeAt" = now() - interval '1 day' WHERE id = $1`, [due.deliverableId]);
    await owner.query(`UPDATE "Deliverable" SET "purgeAt" = now() + interval '30 days' WHERE id = $1`, [later.deliverableId]);

    const r = await uc.listDeliverables(deps, ownerActor, { projecto: projectId, retencao: "vencida" });
    expect(r.ok && r.page.rows.map((x) => x.id)).toEqual([due.deliverableId]);
    const all = await uc.listDeliverables(deps, ownerActor, { projecto: projectId });
    expect(all.ok && all.page.rows.length).toBe(3);

    const pages = await Promise.all([due, later, none].map((x) => uc.getDeliverablePage(deps, ownerActor, x.deliverableId)));
    expect(pages.map((p) => p.ok && p.page.retention)).toEqual(["due", "scheduled", "none"]);
    expect((await row(due.deliverableId)).status).toBe("ARCHIVED");
    expect((await fileRow(due.fileId)).deletedAt).toBeNull();
  });
});

// ── Corridas (ADR-027 §1.6, fase 9, mapa das regras) ────────────────────────────────────────────
// Bloqueio da linha + escrita condicional ao estado lido: dois pedidos ao mesmo tempo nunca fazem a
// mesma mudança duas vezes nem deixam o entregável num estado misto. Cada caso corre 5 vezes.

describe("corridas no mesmo entregável (ADR-027 §1.6)", () => {
  const outcomes = (rs: readonly { ok: boolean }[]) => rs.map((r) => (r.ok ? "ok" : "recusado")).sort();
  const countAudits = async (entityId: string, action: string) =>
    Number((await owner.query(`SELECT count(*) FROM "AuditLog" WHERE "entityId" = $1 AND action = $2`, [entityId, action])).rows[0].count);

  it("dois «Retirar do cliente» ao mesmo tempo: um passa, o outro é recusado, uma só auditoria", async () => {
    for (let i = 0; i < 5; i++) {
      const d = await delivery();
      const rs = await Promise.all([0, 1].map(() => uc.withdrawDeliverable(deps, ownerActor, d.deliverableId, true, request)));
      expect(outcomes(rs)).toEqual(["ok", "recusado"]);
      expect((await row(d.deliverableId)).status).toBe("ARCHIVED");
      expect(await countAudits(d.deliverableId, "deliverable.withdraw")).toBe(1);
    }
  });

  it("tirar o mesmo ficheiro duas vezes ao mesmo tempo: um passa, um só registo MOVED", async () => {
    for (let i = 0; i < 5; i++) {
      const d = await delivery({ status: "ARCHIVED" });
      const rs = await Promise.all([0, 1].map(() => uc.detachDeliverableFile(deps, ownerActor, d.deliverableId, d.fileId, request)));
      expect(outcomes(rs)).toEqual(["ok", "recusado"]);
      expect((await fileRow(d.fileId)).deliverableId).toBeNull();
      const moved = (await owner.query(`SELECT count(*) FROM "FileAccessLog" WHERE "fileId" = $1 AND action = 'MOVED'`, [d.fileId])).rows[0].count;
      expect(moved).toBe("1");
      expect(await countAudits(d.deliverableId, "deliverable.file.detach")).toBe(1);
    }
  });

  it("duas eliminações ao mesmo tempo: um PURGED, os ficheiros eliminados uma vez, uma só auditoria", async () => {
    const client = await clientActor();
    for (let i = 0; i < 5; i++) {
      const d = await delivery();
      expect(await download(client, d.fileId)).toBe("ok"); // com registos: vai para PURGED
      const rs = await Promise.all([0, 1].map(() => uc.deleteDeliverable(deps, ownerActor, d.deliverableId, d.title, DEL_REASON, request)));
      expect(outcomes(rs)).toEqual(["ok", "recusado"]);
      expect((await row(d.deliverableId)).status).toBe("PURGED");
      const deletes = (await owner.query(`SELECT count(*) FROM "FileAccessLog" WHERE "fileId" = $1 AND action = 'DELETE'`, [d.fileId])).rows[0].count;
      expect(deletes).toBe("1");
      expect(await countAudits(d.deliverableId, "deliverable.purge")).toBe(1);
    }
  });

  it("eliminar e retirar ao mesmo tempo: termina PURGED, nunca ARCHIVED depois de eliminado", async () => {
    const client = await clientActor();
    for (let i = 0; i < 5; i++) {
      const d = await delivery();
      expect(await download(client, d.fileId)).toBe("ok");
      const [removed] = await Promise.all([
        uc.deleteDeliverable(deps, ownerActor, d.deliverableId, d.title, DEL_REASON, request),
        uc.withdrawDeliverable(deps, ownerActor, d.deliverableId, true, request),
      ]);
      expect(removed.ok).toBe(true);
      const after = await row(d.deliverableId);
      expect(after.status).toBe("PURGED");
      expect(after.purgedAt).not.toBeNull();
      expect(await download(client, d.fileId)).toBe("not_found");
    }
  });
});
