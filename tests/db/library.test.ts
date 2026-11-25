// Fase 7 do armazenamento (ST-7.1 a ST-7.3): biblioteca de ficheiros pelos casos de uso, com os
// stores reais, a base dos testes (RLS, triggers da quota e da migração 20261120090000) e o S3 local
// (Versity, global-setup.ts). Decisões D1 (30 dias), D2 (mover só no mesmo cliente), D3 (versões
// contam na quota), D4 (permissões) e D5 (categorias iniciais).
import { randomBytes } from "node:crypto";
import { CreateBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { CategoryDeps } from "@/application/storage/categories";
import type { LibraryDeps, PurgeDeps } from "@/application/storage/library";
import { type ObjectStorage, StorageError } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import { SQLSTATE, connect, id, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

// ADR-033: cada eliminação leva um motivo.
const DEL_REASON = { reason: "TEST" } as const;

const bucket = "versaostudio-library";
const request = { ip: "10.9.8.7", userAgent: "vitest" };
const now = () => new Date().toISOString();
const DAY = 24 * 60 * 60 * 1000;

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let other: Tenant;
let ownerActor: Actor;
let otherOwner: Actor;
let s3: S3Client;
let storage: ObjectStorage;
// O limite de frequência tem os seus testes (abaixo e em tests/db/abuse.test.ts); aqui deixa passar tudo.
const openLimiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };
let deps: LibraryDeps;
let purgeDeps: PurgeDeps;
let catDeps: CategoryDeps;
let lib: typeof import("@/application/storage/library");
let cats: typeof import("@/application/storage/categories");
let PurgeStoreClass: typeof import("@/infra/storage/library-store").PrismaPurgeStore;
let prisma: typeof import("@/infra/db/prisma").db;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `lib-${id().slice(0, 6)}`);
  other = await seedTenant(app, `lib2-${id().slice(0, 6)}`);
  ownerActor = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  otherOwner = { userId: other.ownerUserId, organizationId: other.orgId, role: "OWNER", grants: [] };
  lib = await import("@/application/storage/library");
  cats = await import("@/application/storage/categories");
  const stores = await import("@/infra/storage/library-store");
  PurgeStoreClass = stores.PrismaPurgeStore;
  prisma = (await import("@/infra/db/prisma")).db;
  const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
  const endpoint = inject("s3Endpoint");
  const credentials = { accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") };
  s3 = new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials });
  await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => undefined);
  storage = new R2ObjectStorage({ endpoint, bucket, ...credentials });
  deps = { store: new stores.PrismaLibraryStore(), clock: { now: () => new Date() }, limiter: openLimiter, deletions: new (await import("@/infra/governance/deletion-store")).PrismaDeletionStore() };
  purgeDeps = { ...deps, storage };
  catDeps = { store: new stores.PrismaCategoryStore(), limiter: openLimiter };
});
afterAll(async () => {
  await prisma().$disconnect();
  for (const c of [app, owner]) await c.end();
  s3.destroy();
});

// ── Dados de teste ──────────────────────────────────────────────────────────────────────────────

let seq = 0;

async function newProject(t: Tenant = T, clientId = t.clientId): Promise<string> {
  const projectId = id();
  await insert(owner, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `LB-${++seq}-${projectId.slice(0, 4)}`, name: "Projecto", type: "PHOTOGRAPHY", updatedAt: now() });
  return projectId;
}

async function newClient(t: Tenant = T): Promise<string> {
  const clientId = id();
  await insert(owner, "Client", { id: clientId, organizationId: t.orgId, name: `Cliente ${++seq}`, email: `c${seq}-${clientId.slice(0, 6)}@exemplo.ao`, updatedAt: now() });
  return clientId;
}

interface FileOpts {
  t?: Tenant; projectId?: string; clientId?: string; name?: string; kind?: string; size?: number; versionOf?: string; version?: number;
  status?: "COMPLETED" | "PENDING" | "ABORTED"; categoryId?: string | null; deliverableId?: string | null; uploadedAt?: string; deleted?: boolean;
  withObject?: boolean;
}

/** Ficheiro concluído (com o objecto no S3 local, se pedido), inserido pelo dono como a conclusão o deixa. */
async function newFile(o: FileOpts = {}): Promise<string> {
  const t = o.t ?? T;
  const fileId = id();
  const key = `org/${t.orgId}/files/${fileId}`;
  const size = o.size ?? 2048;
  if (o.withObject) await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: randomBytes(size) }));
  await insert(owner, "FileObject", {
    id: fileId, organizationId: t.orgId, projectId: o.projectId ?? t.projectId, clientId: o.clientId ?? t.clientId, bucket, storageKey: key,
    fileName: o.name ?? "master.mov", mimeType: "video/quicktime", kind: o.kind ?? "VIDEO", sizeBytes: String(size), uploadedById: t.ownerUserId,
    versionOfId: o.versionOf ?? null, version: o.version ?? 1, categoryId: o.categoryId ?? null, deliverableId: o.deliverableId ?? null,
    uploadedAt: o.uploadedAt ?? now(),
  });
  if ((o.status ?? "COMPLETED") === "COMPLETED") {
    await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $2, "checksumSha256" = $3, "completedAt" = now() WHERE id = $1`, [fileId, "9e107d9d372bb6826bd81d3542a419d6", "a".repeat(64)]);
  } else if (o.status === "ABORTED") {
    await owner.query(`UPDATE "FileObject" SET status = 'ABORTED' WHERE id = $1`, [fileId]);
  }
  if (o.deleted) await owner.query(`UPDATE "FileObject" SET "deletedAt" = now(), "purgeAt" = now() + interval '30 days' WHERE id = $1`, [fileId]);
  return fileId;
}

async function deliverable(projectId: string, status: "DRAFT" | "PUBLISHED", t: Tenant = T): Promise<string> {
  const deliverableId = id();
  await insert(owner, "Deliverable", {
    id: deliverableId, organizationId: t.orgId, projectId, title: "Masters", status, isProtected: false, publishedAt: status === "PUBLISHED" ? now() : null, updatedAt: now(),
  });
  return deliverableId;
}

async function member(role: string, t: Tenant = T): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, updatedAt: now() });
  return { userId, organizationId: t.orgId, role: role as Actor["role"], grants: [] };
}

async function assign(actor: Actor, projectId: string, t: Tenant = T): Promise<void> {
  await insert(owner, "ProjectAssignment", { id: id(), organizationId: t.orgId, projectId, userId: actor.userId, assignedById: t.ownerUserId });
}

const code = (r: { readonly ok: true } | { readonly ok: false; readonly code: string }) => (r.ok ? "ok" : r.code);
const row = async (fileId: string) => (await owner.query(`SELECT * FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];
const fileLog = async (fileId: string) => (await owner.query<{ action: string; reason: string | null; userId: string | null }>(
  `SELECT action, reason, "userId" FROM "FileAccessLog" WHERE "fileId" = $1 ORDER BY at, id`, [fileId])).rows;
const audits = async (entityId: string) => (await owner.query<{ action: string; severity: string; actorType: string }>(
  `SELECT action, severity, "actorType" FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at, id`, [entityId])).rows;
const usage = async (scope: string, scopeId: string) => (await owner.query<{ usedBytes: string; fileCount: number }>(
  `SELECT "usedBytes"::text, "fileCount" FROM "StorageUsage" WHERE scope = $1 AND "scopeId" = $2`, [scope, scopeId])).rows[0] ?? { usedBytes: "0", fileCount: 0 };
const exists = async (fileId: string) => {
  const key = (await row(fileId)).storageKey as string;
  try {
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch {
    return false;
  }
};
const list = async (actor: Actor, q: Parameters<typeof lib.listLibrary>[2] = {}) => {
  const r = await lib.listLibrary(deps, actor, q);
  if (!r.ok) throw new Error(r.code);
  return r.page;
};
const ids = async (actor: Actor, q: Parameters<typeof lib.listLibrary>[2] = {}) => (await list(actor, q)).rows.map((r) => r.id);

// ── ST-7.1: lista, filtros e posse ──────────────────────────────────────────────────────────────

describe("ST-7.1: lista da biblioteca", () => {
  it("mostra a versão mais recente de cada ficheiro activo; nunca pendentes, cancelados, eliminados nem de outra organização", async () => {
    const p = await newProject();
    const root = await newFile({ projectId: p, name: "spot.mov" });
    const v2 = await newFile({ projectId: p, name: "spot.mov", versionOf: root, version: 2 });
    const pending = await newFile({ projectId: p, status: "PENDING" });
    const aborted = await newFile({ projectId: p, status: "ABORTED" });
    const deleted = await newFile({ projectId: p, deleted: true });
    const foreign = await newFile({ t: other });
    const shown = await ids(ownerActor, { projecto: p });
    expect(shown).toEqual([v2]);
    for (const hidden of [root, pending, aborted, deleted, foreign]) expect(await ids(ownerActor)).not.toContain(hidden);
    expect(await ids(ownerActor, { projecto: p, eliminados: "1" })).toEqual([deleted]);
    // O dono da outra organização não vê nada desta, nem pelo filtro.
    expect(await ids(otherOwner, { projecto: p })).toEqual([]);
  });

  it("a versão mais recente eliminada devolve a anterior à lista (eliminar a v2 repõe a v1)", async () => {
    const p = await newProject();
    const root = await newFile({ projectId: p });
    const v2 = await newFile({ projectId: p, versionOf: root, version: 2 });
    expect(await ids(ownerActor, { projecto: p })).toEqual([v2]);
    expect(code(await lib.deleteFile(deps, ownerActor, v2, DEL_REASON, request))).toBe("ok");
    expect(await ids(ownerActor, { projecto: p })).toEqual([root]);
  });

  it("filtra por cliente, projecto, categoria, tipo, datas, tamanho e texto (com % e _ literais)", async () => {
    const client2 = await newClient();
    const p = await newProject();
    const q = await newProject(T, client2);
    const cat = (await owner.query(`SELECT id FROM "FileCategory" WHERE "organizationId" = $1 AND slug = 'raw'`, [T.orgId])).rows[0].id as string;
    const a = await newFile({ projectId: p, name: "Entrevista_100%.wav", kind: "AUDIO", size: 3 * 1024 * 1024, uploadedAt: "2026-10-01T10:00:00Z" });
    const b = await newFile({ projectId: q, clientId: client2, name: "Entrevista-final.mov", kind: "VIDEO", size: 1024, categoryId: cat, uploadedAt: "2026-11-01T10:00:00Z" });
    expect(await ids(ownerActor, { cliente: client2 })).toEqual([b]);
    expect(await ids(ownerActor, { projecto: p })).toEqual([a]);
    expect(await ids(ownerActor, { categoria: cat })).toContain(b);
    expect(await ids(ownerActor, { categoria: cat })).not.toContain(a);
    expect(await ids(ownerActor, { tipo: "AUDIO", projecto: p })).toEqual([a]);
    expect(await ids(ownerActor, { tipo: "VIDEO", projecto: p })).toEqual([]);
    expect(await ids(ownerActor, { desde: "2026-10-15", q: "Entrevista" })).toEqual([b]);
    expect(await ids(ownerActor, { ate: "2026-10-01", q: "Entrevista" })).toEqual([a]);
    expect(await ids(ownerActor, { minMb: "2", q: "Entrevista" })).toEqual([a]);
    expect(await ids(ownerActor, { maxMb: "1", q: "Entrevista" })).toEqual([b]);
    expect(await ids(ownerActor, { q: "100%" })).toEqual([a]);
    // «_» e «%» são literais: «Entrevista_» não apanha «Entrevista-final».
    expect(await ids(ownerActor, { q: "Entrevista_" })).toEqual([a]);
    expect(await ids(ownerActor, { q: "%" })).toEqual([a]);
  });

  it("um URL mexido nunca falha: filtros inválidos são ignorados", async () => {
    const r = await lib.listLibrary(deps, ownerActor, { tipo: "EXE", desde: "ontem", minMb: "-1", projecto: "'; DROP TABLE x; --", cursor: "lixo" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.page.filters).toMatchObject({ kind: null, from: null, minBytes: null, projectId: null });
  });

  it("pagina por cursor sem repetir nem saltar ficheiros (50 por página)", async () => {
    const p = await newProject();
    const made: string[] = [];
    for (let i = 0; i < 53; i++) made.push(await newFile({ projectId: p, uploadedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i % 3)).toISOString() }));
    const first = await list(ownerActor, { projecto: p });
    expect(first.rows).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const second = await list(ownerActor, { projecto: p, cursor: first.nextCursor! });
    expect(second.rows).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
    const all = [...first.rows, ...second.rows].map((r) => r.id);
    expect(new Set(all).size).toBe(53);
    expect([...all].sort()).toEqual([...made].sort());
  });

  it("D4: com âmbito «own» só os projectos atribuídos; CLIENT não entra", async () => {
    const p = await newProject();
    const q = await newProject();
    const mine = await newFile({ projectId: p });
    const notMine = await newFile({ projectId: q });
    const editor = await member("EDITOR");
    await assign(editor, p);
    const seen = await ids(editor);
    expect(seen).toContain(mine);
    expect(seen).not.toContain(notMine);
    expect(code(await lib.getFilePage(deps, editor, notMine))).toBe("not_found");
    expect(code(await lib.getFilePage(deps, editor, mine))).toBe("ok");
    const options = await list(editor);
    expect(options.options.projects.map((x) => x.id)).toEqual([p]);
    const userId = await newUser(owner, "portal");
    await insert(owner, "ClientUser", { id: id(), organizationId: T.orgId, clientId: T.clientId, userId });
    expect(code(await lib.listLibrary(deps, { userId, organizationId: T.orgId, role: "CLIENT", grants: [] }, {}))).toBe("forbidden");
  });
});

// ── Detalhe e histórico ─────────────────────────────────────────────────────────────────────────

describe("detalhe e histórico", () => {
  it("mostra as versões, o autor e o histórico do grupo sem URLs nem credenciais", async () => {
    const p = await newProject();
    const root = await newFile({ projectId: p, name: "anuncio.mp4" });
    const v2 = await newFile({ projectId: p, name: "anuncio.mp4", versionOf: root, version: 2 });
    expect(code(await lib.renameFile(deps, ownerActor, v2, "anuncio final.mp4", request))).toBe("ok");
    const r = await lib.getFilePage(deps, ownerActor, root);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.page.file.rootId).toBe(root);
    expect(r.page.file.versions.map((v) => [v.version, v.id])).toEqual([[2, v2], [1, root]]);
    expect(r.page.file.uploadedByName).toMatch(/^Pessoa owner-/);
    expect(r.page.history.map((e) => [e.action, e.version])).toContainEqual(["RENAMED", 2]);
    expect(JSON.stringify(r.page.history)).not.toMatch(/https?:|x-amz|signature|credential/i);
    expect(code(await lib.getFilePage(deps, otherOwner, root))).toBe("not_found");
  });
});

// ── Renomear e categoria ────────────────────────────────────────────────────────────────────────

describe("renomear e categoria (file:update)", () => {
  it("renomeia só o metadado, mantém a extensão e regista histórico e auditoria", async () => {
    const f = await newFile({ name: "bruto.mov" });
    const key = (await row(f)).storageKey;
    expect(await lib.renameFile(deps, ownerActor, f, "../../etc/passwd.mp4", request)).toMatchObject({ ok: false, code: "invalid_name" });
    expect(await lib.renameFile(deps, ownerActor, f, "   ", request)).toMatchObject({ ok: false, code: "invalid_name" });
    expect(await lib.renameFile(deps, ownerActor, f, "Cliente / versão final.mov", request)).toEqual({ ok: true, changed: true });
    const after = await row(f);
    expect(after.fileName).not.toMatch(/\//);
    expect(after.fileName.endsWith(".mov")).toBe(true);
    expect(after.storageKey).toBe(key);
    expect(await lib.renameFile(deps, ownerActor, f, after.fileName, request)).toEqual({ ok: true, changed: false });
    expect((await fileLog(f)).map((e) => e.action)).toEqual(["RENAMED"]);
    expect((await audits(f)).map((a) => a.action)).toEqual(["file.rename"]);
  });

  it("D4: PHOTOGRAPHER, VIDEOGRAPHER, EDITOR e STAFF não alteram; outra organização recebe not_found", async () => {
    const f = await newFile({ name: "a.mov" });
    for (const role of ["PHOTOGRAPHER", "VIDEOGRAPHER", "EDITOR", "STAFF"]) {
      const actor = await member(role);
      await assign(actor, T.projectId);
      expect(code(await lib.renameFile(deps, actor, f, "b.mov", request))).toBe("forbidden");
      expect(code(await lib.deleteFile(deps, actor, f, DEL_REASON, request))).toBe("forbidden");
    }
    expect(code(await lib.renameFile(deps, otherOwner, f, "b.mov", request))).toBe("not_found");
    expect(code(await lib.renameFile(deps, await member("PRODUCER"), f, "b.mov", request))).toBe("ok");
  });

  it("a categoria muda em todas as versões; inactiva ou de outra organização é recusada", async () => {
    const p = await newProject();
    const root = await newFile({ projectId: p });
    const v2 = await newFile({ projectId: p, versionOf: root, version: 2 });
    const cat = (await owner.query(`SELECT id FROM "FileCategory" WHERE "organizationId" = $1 AND slug = 'prores'`, [T.orgId])).rows[0].id as string;
    const foreignCat = (await owner.query(`SELECT id FROM "FileCategory" WHERE "organizationId" = $1 AND slug = 'prores'`, [other.orgId])).rows[0].id as string;
    expect(code(await lib.setFileCategory(deps, ownerActor, v2, foreignCat, request))).toBe("category_not_found");
    expect(code(await lib.setFileCategory(deps, ownerActor, v2, cat, request))).toBe("ok");
    expect((await row(root)).categoryId).toBe(cat);
    expect((await row(v2)).categoryId).toBe(cat);
    const created = await cats.createCategory(catDeps, ownerActor, "Temporária", request);
    expect(created.ok).toBe(true);
    const tmp = (await owner.query(`SELECT id FROM "FileCategory" WHERE "organizationId" = $1 AND slug = 'temporaria'`, [T.orgId])).rows[0].id as string;
    expect(code(await cats.setCategoryActive(catDeps, ownerActor, tmp, false, request))).toBe("ok");
    expect(code(await lib.setFileCategory(deps, ownerActor, v2, tmp, request))).toBe("category_not_found");
    expect(code(await lib.setFileCategory(deps, ownerActor, v2, null, request))).toBe("ok");
    expect((await row(root)).categoryId).toBeNull();
  });
});

// ── Mover (D2) ──────────────────────────────────────────────────────────────────────────────────

describe("mover (D2: só no mesmo cliente)", () => {
  it("move o grupo inteiro e a quota passa de um projecto para o outro", async () => {
    const p = await newProject();
    const q = await newProject();
    const root = await newFile({ projectId: p, size: 1000 });
    const v2 = await newFile({ projectId: p, size: 500, versionOf: root, version: 2 });
    expect((await usage("PROJECT", p)).usedBytes).toBe("1500");
    expect(code(await lib.moveFile(deps, ownerActor, v2, q, request))).toBe("ok");
    expect((await row(root)).projectId).toBe(q);
    expect((await row(v2)).projectId).toBe(q);
    expect(await usage("PROJECT", p)).toMatchObject({ usedBytes: "0", fileCount: 0 });
    expect(await usage("PROJECT", q)).toMatchObject({ usedBytes: "1500", fileCount: 2 });
    expect((await fileLog(v2)).map((e) => e.action)).toEqual(["MOVED"]);
    expect((await audits(v2)).map((a) => [a.action, a.severity])).toEqual([["file.move", "WARNING"]]);
  });

  it("recusa outro cliente, outra organização, entregáveis e quota cheia, sem mudar nada", async () => {
    const p = await newProject();
    const otherClientProject = await newProject(T, await newClient());
    const f = await newFile({ projectId: p, size: 4096 });
    expect(code(await lib.moveFile(deps, ownerActor, f, otherClientProject, request))).toBe("other_client");
    expect(code(await lib.moveFile(deps, ownerActor, f, other.projectId, request))).toBe("not_found");
    expect(code(await lib.moveFile(deps, ownerActor, f, p, request))).toBe("ok");

    const draft = await newFile({ projectId: p, deliverableId: await deliverable(p, "DRAFT") });
    const published = await newFile({ projectId: p, deliverableId: await deliverable(p, "PUBLISHED") });
    const q = await newProject();
    expect(code(await lib.moveFile(deps, ownerActor, draft, q, request))).toBe("in_deliverable");
    expect(code(await lib.moveFile(deps, ownerActor, published, q, request))).toBe("in_published_deliverable");

    // Quota do projecto de destino: 1 KiB. O ficheiro de 4 KiB não cabe.
    const quotaConn = await connect("app");
    const quotaOrg = await seedTenant(quotaConn, `libq-${id().slice(0, 6)}`);
    await quotaConn.end();
    await owner.query(`UPDATE "StoragePolicy" SET "projectQuotaBytes" = 1048576, "updatedAt" = now() WHERE "organizationId" = $1`, [quotaOrg.orgId]);
    const qa = await newProject(quotaOrg);
    const qb = await newProject(quotaOrg);
    const big = await newFile({ t: quotaOrg, projectId: qa, size: 800_000 });
    await newFile({ t: quotaOrg, projectId: qb, size: 500_000 });
    const qOwner: Actor = { userId: quotaOrg.ownerUserId, organizationId: quotaOrg.orgId, role: "OWNER", grants: [] };
    const r = await lib.moveFile(deps, qOwner, big, qb, request);
    expect(r).toMatchObject({ ok: false, code: "quota_exceeded", scope: "PROJECT", freeBytes: 548_576n });
    expect((await row(big)).projectId).toBe(qa);
    expect(await fileLog(big)).toEqual([]);
  });
});

// ── Eliminar, restaurar e eliminação definitiva (D1) ────────────────────────────────────────────

describe("eliminar e restaurar (D1: 30 dias)", () => {
  it("elimina logicamente com prazo de 30 dias; continua a contar na quota; restaura", async () => {
    const p = await newProject();
    const f = await newFile({ projectId: p, size: 777 });
    const t0 = Date.now();
    const r = await lib.deleteFile(deps, ownerActor, f, DEL_REASON, request);
    expect(r.ok).toBe(true);
    const deleted = await row(f);
    expect(deleted.deletedAt).not.toBeNull();
    expect(Math.abs(new Date(deleted.purgeAt).getTime() - (t0 + 30 * DAY))).toBeLessThan(60_000);
    expect((await usage("PROJECT", p)).usedBytes).toBe("777");
    expect(await lib.deleteFile(deps, ownerActor, f, DEL_REASON, request)).toMatchObject({ ok: true, changed: false });
    expect(await lib.restoreFile(deps, ownerActor, f, request)).toEqual({ ok: true, changed: true });
    expect(await row(f)).toMatchObject({ deletedAt: null, purgeAt: null });
    expect((await fileLog(f)).map((e) => e.action)).toEqual(["DELETE", "RESTORED"]);
    expect(code(await lib.restoreFile(deps, await member("PRODUCER"), f, request))).toBe("forbidden");
  });

  it("um ficheiro de um entregável publicado não se elimina", async () => {
    const p = await newProject();
    const f = await newFile({ projectId: p, deliverableId: await deliverable(p, "PUBLISHED") });
    expect(code(await lib.deleteFile(deps, ownerActor, f, DEL_REASON, request))).toBe("in_published_deliverable");
    expect((await row(f)).deletedAt).toBeNull();
  });
});

describe("verificação (fase 8, ADR-022): restaurar e repetir pela biblioteca", () => {
  /** O resultado como o verificador o grava (aqui pelo dono do esquema). */
  const scanned = (f: string, status: "BLOCKED" | "CHECKSUM_MISMATCH" | "ERROR" | "CLEAN") => owner.query(
    `UPDATE "FileObject" SET "scanStatus" = $2::"FileScanStatus", "scannedAt" = now(),
       "sha256VerifiedAt" = CASE WHEN $2::text = 'CLEAN' THEN now() END,
       "scanResult" = CASE WHEN $2::text = 'BLOCKED' THEN 'Eicar-Test-Signature' WHEN $2::text = 'ERROR' THEN 'clamd indisponível' END,
       "deletedAt" = CASE WHEN $2::text = 'BLOCKED' THEN now() ELSE "deletedAt" END,
       "purgeAt" = CASE WHEN $2::text = 'BLOCKED' THEN now() + interval '30 days' ELSE "purgeAt" END
     WHERE id = $1`, [f, status]);

  it("D4: BLOCKED e CHECKSUM_MISMATCH não se restauram (blocked, sem erro da base); CLEAN restaura", async () => {
    const blocked = await newFile();
    await scanned(blocked, "BLOCKED");
    expect(code(await lib.restoreFile(deps, ownerActor, blocked, request))).toBe("blocked");
    expect((await row(blocked)).deletedAt).not.toBeNull();

    const mismatch = await newFile();
    await scanned(mismatch, "CHECKSUM_MISMATCH");
    expect((await lib.deleteFile(deps, ownerActor, mismatch, DEL_REASON, request)).ok).toBe(true);
    expect(code(await lib.restoreFile(deps, ownerActor, mismatch, request))).toBe("blocked");
    expect((await row(mismatch)).deletedAt).not.toBeNull();

    const clean = await newFile();
    await scanned(clean, "CLEAN");
    expect((await lib.deleteFile(deps, ownerActor, clean, DEL_REASON, request)).ok).toBe(true);
    expect(await lib.restoreFile(deps, ownerActor, clean, request)).toEqual({ ok: true, changed: true });
  });

  it("repetir a verificação: só de ERROR, com file:update; volta a PENDING com registo e auditoria", async () => {
    const f = await newFile();
    await scanned(f, "ERROR");
    expect(code(await lib.rescanFile(deps, await member("STAFF"), f, request))).toBe("forbidden");
    expect(code(await lib.rescanFile(deps, otherOwner, f, request))).toBe("not_found");
    expect(code(await lib.rescanFile(deps, ownerActor, f, request))).toBe("ok");
    expect(await row(f)).toMatchObject({ scanStatus: "PENDING", scanAttempts: 0, scanResult: null, scannedAt: null });
    expect((await fileLog(f)).map((e) => e.action)).toEqual(["SCAN_REQUESTED"]);
    expect((await audits(f)).map((a) => a.action)).toEqual(["file.scan.request"]);
    // Já não está em ERROR: recusado, sem segundo registo.
    expect(code(await lib.rescanFile(deps, ownerActor, f, request))).toBe("not_error");
    const clean = await newFile();
    await scanned(clean, "CLEAN");
    expect(code(await lib.rescanFile(deps, ownerActor, clean, request))).toBe("not_error");
    expect((await fileLog(f)).map((e) => e.action)).toEqual(["SCAN_REQUESTED"]);
  });

  it("não analisado (ajuste de 20/11): a lista e o detalhe levam o motivo; o rótulo diz «Não analisado», nunca «Verificado»", async () => {
    const { NOT_SCANNED_FILE_RESULT, scanStatusLabel } = await import("@/domain/storage/scan");
    const archiveResult = "arquivo com conteúdo acima do limite do antivírus (2000 MiB): não analisado (Heuristics.Limits.Exceeded.MaxScanSize)";
    const cases = [
      { result: archiveResult, label: "Não analisado: arquivo acima do limite do antivírus" },
      { result: NOT_SCANNED_FILE_RESULT, label: "Não analisado: maior que 2 GB" },
    ];
    for (const c of cases) {
      const f = await newFile();
      await owner.query(`UPDATE "FileObject" SET "scanStatus" = 'NOT_SCANNED', "scannedAt" = now(), "sha256VerifiedAt" = now(), "scanResult" = $2 WHERE id = $1`, [f, c.result]);
      const listed = (await list(ownerActor)).rows.find((r) => r.id === f)!;
      expect(listed).toMatchObject({ scanStatus: "NOT_SCANNED", scanResult: c.result });
      expect(scanStatusLabel(listed.scanStatus, listed.scanResult)).toBe(c.label);
      const page = await lib.getFilePage(deps, ownerActor, f);
      if (!page.ok) throw new Error(page.code);
      expect(scanStatusLabel(page.page.file.scanStatus, page.page.file.scanResult)).toBe(c.label);
    }
  });
});

describe("eliminação definitiva à mão (file:purge, só OWNER)", () => {
  it("ADMIN não pode; tem de estar eliminado; o nome escrito tem de bater", async () => {
    const f = await newFile({ name: "bruto final.mov", withObject: true });
    expect(code(await lib.purgeFile(purgeDeps, await member("ADMIN"), f, "bruto final.mov", DEL_REASON, request))).toBe("forbidden");
    expect(code(await lib.purgeFile(purgeDeps, ownerActor, f, "bruto final.mov", DEL_REASON, request))).toBe("not_deleted");
    await lib.deleteFile(deps, ownerActor, f, DEL_REASON, request);
    expect(code(await lib.purgeFile(purgeDeps, ownerActor, f, "bruto final", DEL_REASON, request))).toBe("confirmation_mismatch");
    expect(code(await lib.purgeFile(purgeDeps, otherOwner, f, "bruto final.mov", DEL_REASON, request))).toBe("not_found");
    expect((await row(f)).purgeRequestedAt).toBeNull();
    expect(await exists(f)).toBe(true);
  });

  it("tira o objecto do R2, liberta a quota, regista CRITICAL e já não se restaura", async () => {
    const p = await newProject();
    const f = await newFile({ projectId: p, size: 4321, withObject: true, name: "rejeitado.mov" });
    await lib.deleteFile(deps, ownerActor, f, DEL_REASON, request);
    expect((await usage("PROJECT", p)).usedBytes).toBe("4321");
    expect(await lib.purgeFile(purgeDeps, ownerActor, f, " rejeitado.mov ", DEL_REASON, request)).toEqual({ ok: true, requested: false, removed: true });
    expect(await exists(f)).toBe(false);
    const r = await row(f);
    expect(r.purgeRequestedAt).not.toBeNull();
    expect(r.purgedAt).not.toBeNull();
    expect((await usage("PROJECT", p)).usedBytes).toBe("0");
    expect((await fileLog(f)).map((e) => e.action)).toEqual(["DELETE", "PURGE_REQUESTED", "PURGED"]);
    expect((await audits(f)).filter((a) => a.severity === "CRITICAL").map((a) => a.action)).toEqual(["file.purge.request", "file.purge"]);
    expect(code(await lib.restoreFile(deps, ownerActor, f, request))).toBe("not_found");
    expect(await ids(ownerActor, { projecto: p, eliminados: "1" })).toEqual([]);
  });

  it("se o R2 falhar, o pedido fica (não se restaura) e a tarefa horária conclui", async () => {
    const p = await newProject();
    const f = await newFile({ projectId: p, size: 999, withObject: true, name: "x.mov" });
    await lib.deleteFile(deps, ownerActor, f, DEL_REASON, request);
    const failing: ObjectStorage = { ...storage, delete: async () => { throw new StorageError("unavailable", "R2 indisponível"); } } as ObjectStorage;
    expect(await lib.purgeFile({ ...purgeDeps, storage: failing }, ownerActor, f, "x.mov", DEL_REASON, request)).toEqual({ ok: true, requested: false, removed: false });
    expect((await row(f)).purgeRequestedAt).not.toBeNull();
    expect((await row(f)).purgedAt).toBeNull();
    expect(await exists(f)).toBe(true);
    expect(code(await lib.restoreFile(deps, ownerActor, f, request))).toBe("purge_requested");
    const results = await lib.purgeDueFiles({ store: new PurgeStoreClass(prisma), storage, clock: { now: () => new Date() } });
    expect(results.find((x) => x.organizationId === T.orgId)?.purged).toBeGreaterThanOrEqual(1);
    expect((await row(f)).purgedAt).not.toBeNull();
    expect(await exists(f)).toBe(false);
    expect((await usage("PROJECT", p)).usedBytes).toBe("0");
  });
});

describe("eliminação definitiva automática (tarefa horária)", () => {
  it("só o que passou os 30 dias; os outros ficam; cada organização com o seu contexto", async () => {
    const p = await newProject();
    const due = await newFile({ projectId: p, withObject: true });
    const notYet = await newFile({ projectId: p, withObject: true });
    const active = await newFile({ projectId: p, withObject: true });
    const foreignDue = await newFile({ t: other, withObject: true });
    for (const f of [due, notYet, foreignDue]) await owner.query(`UPDATE "FileObject" SET "deletedAt" = now() - interval '31 days', "purgeAt" = now() + interval '1 day' WHERE id = $1`, [f]);
    await owner.query(`UPDATE "FileObject" SET "purgeAt" = now() - interval '1 hour' WHERE id = ANY($1)`, [[due, foreignDue]]);
    // Cada barreira sozinha: a lista do que está a vencer e o pedido condicional ao prazo.
    const store = new PurgeStoreClass(prisma);
    const listed = (await store.due(T.orgId, new Date(), 500)).map((x) => x.id);
    expect(listed).toContain(due);
    expect(listed).not.toContain(notYet);
    expect(listed).not.toContain(active);
    expect(await store.requestPurge(T.orgId, notYet, new Date())).toBe(false);
    expect((await row(notYet)).purgeRequestedAt).toBeNull();
    await lib.purgeDueFiles({ store, storage, clock: { now: () => new Date() } });
    expect((await row(due)).purgedAt).not.toBeNull();
    expect((await row(foreignDue)).purgedAt).not.toBeNull();
    expect((await row(notYet)).purgedAt).toBeNull();
    expect((await row(active)).purgedAt).toBeNull();
    expect(await exists(due)).toBe(false);
    expect(await exists(notYet)).toBe(true);
    expect(await exists(active)).toBe(true);
    expect((await fileLog(due)).map((e) => [e.action, e.userId])).toEqual([["PURGE_REQUESTED", null], ["PURGED", null]]);
    expect((await audits(due)).map((a) => a.actorType)).toEqual(["CRON", "CRON"]);
  });
});

// ── Categorias (D5) ─────────────────────────────────────────────────────────────────────────────

describe("categorias (file_category:manage)", () => {
  it("as 11 iniciais aparecem; cria, recusa o repetido, renomeia e desactiva; PRODUCER não gere", async () => {
    const listed = await cats.listCategories(catDeps, ownerActor);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.categories.map((c) => c.slug)).toEqual(expect.arrayContaining(["4k", "6k", "8k", "prores", "raw", "mp4", "verticais", "wav", "podcasts", "documentos", "arquivo"]));
    expect(code(await cats.createCategory(catDeps, ownerActor, "Making of", request))).toBe("ok");
    expect(code(await cats.createCategory(catDeps, ownerActor, "making OF", request))).toBe("duplicate");
    expect(await cats.createCategory(catDeps, ownerActor, "x".repeat(81), request)).toMatchObject({ ok: false, code: "invalid_name" });
    const mk = (await owner.query(`SELECT id FROM "FileCategory" WHERE "organizationId" = $1 AND slug = 'making-of'`, [T.orgId])).rows[0].id as string;
    expect(code(await cats.renameCategory(catDeps, ownerActor, mk, "Bastidores", request))).toBe("ok");
    expect(code(await cats.renameCategory(catDeps, otherOwner, mk, "Roubada", request))).toBe("not_found");
    expect(code(await cats.setCategoryActive(catDeps, ownerActor, mk, false, request))).toBe("ok");
    expect(code(await cats.createCategory(catDeps, await member("PRODUCER"), "Nova", request))).toBe("forbidden");
    expect((await audits(mk)).map((a) => a.action)).toEqual(["file_category.create", "file_category.rename", "file_category.deactivate"]);
    // A aplicação nunca apaga uma categoria (nem uma linha de ficheiro).
    expect(await sqlState(() => app.query(`DELETE FROM "FileCategory" WHERE id = $1`, [mk]))).toBe(SQLSTATE.insufficientPrivilege);
  });
});
