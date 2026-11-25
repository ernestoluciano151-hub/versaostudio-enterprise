// Fase 8 (ST-8.1): bateria de abuso, num ficheiro próprio, contra os casos de uso com os stores reais,
// a base dos testes (RLS), o Redis real (limites de frequência) e o S3 local (Versity).
//
// O que já tem teste noutro ficheiro não se repete aqui, mas a lista fica completa:
//   - tipo e extensão trocados, MIME falso e assinatura do formato: tests/db/uploads.test.ts
//     («tipo … → unsupported_type», «conteúdo que não bate com a extensão»);
//   - acima da quota e acima do máximo por ficheiro (incluindo D2, cliente 2 GB): tests/db/uploads.test.ts;
//   - 31.º início de envio no mesmo minuto: tests/db/uploads.test.ts;
//   - corpo JSON acima de 16 KiB e campos a mais: tests/domain/uploads.test.ts.
import { randomBytes } from "node:crypto";
import { CreateBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { CategoryDeps } from "@/application/storage/categories";
import type { DownloadDeps } from "@/application/storage/download";
import type { LibraryDeps } from "@/application/storage/library";
import { startUploadSchema } from "@/application/storage/upload-contract";
import type { Actor } from "@/domain/identity/authorization";
import { connect, id, inTenant, insert, newUser, seedTenant, type Tenant } from "./helpers";

// ADR-033: cada eliminação leva um motivo.
const DEL_REASON = { reason: "TEST" } as const;

const bucket = "versaostudio-abuse";
const request = { ip: "10.6.6.6", userAgent: "vitest" };
const now = () => new Date().toISOString();

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let other: Tenant;
let ownerActor: Actor;
let s3: S3Client;
let endpoint: string;
let redis: import("ioredis").Redis;
let lib: typeof import("@/application/storage/library");
let cats: typeof import("@/application/storage/categories");
let dl: typeof import("@/application/storage/download");
let storage: import("@/infra/storage/r2-storage").R2ObjectStorage;
let libDeps: LibraryDeps;
let catDeps: CategoryDeps;
let dlDeps: DownloadDeps;
const openLimiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `ab-${id().slice(0, 6)}`);
  other = await seedTenant(app, `ab2-${id().slice(0, 6)}`);
  ownerActor = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  lib = await import("@/application/storage/library");
  cats = await import("@/application/storage/categories");
  dl = await import("@/application/storage/download");
  const stores = await import("@/infra/storage/library-store");
  const { PrismaDownloadStore } = await import("@/infra/storage/download-store");
  const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
  const { RedisRateLimiter } = await import("@/infra/cache/rate-limiter");
  const { Redis } = await import("ioredis");
  redis = new Redis(inject("redisUrl"));
  endpoint = inject("s3Endpoint");
  const credentials = { accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") };
  s3 = new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials });
  await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => undefined);
  storage = new R2ObjectStorage({ endpoint, bucket, ...credentials });
  const limiter = new RedisRateLimiter(redis);
  libDeps = { store: new stores.PrismaLibraryStore(), clock: { now: () => new Date() }, limiter, deletions: new (await import("@/infra/governance/deletion-store")).PrismaDeletionStore() };
  catDeps = { store: new stores.PrismaCategoryStore(), limiter };
  dlDeps = { store: new PrismaDownloadStore(), storage, limiter: openLimiter, clock: { now: () => new Date() } };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
  redis.disconnect();
  s3.destroy();
});

// ── Dados de teste ──────────────────────────────────────────────────────────────────────────────

let seq = 0;

async function newClient(t: Tenant): Promise<string> {
  const clientId = id();
  await insert(owner, "Client", { id: clientId, organizationId: t.orgId, name: `Cliente ${++seq}`, email: `ab${seq}-${clientId.slice(0, 6)}@exemplo.ao`, updatedAt: now() });
  return clientId;
}

async function newProject(t: Tenant, clientId = t.clientId): Promise<string> {
  const projectId = id();
  await insert(owner, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `AB-${++seq}-${projectId.slice(0, 4)}`, name: "Projecto", type: "PHOTOGRAPHY", updatedAt: now() });
  return projectId;
}

/** Ficheiro concluído e verificado (CLEAN), num entregável publicado sem protecção, com o objecto no S3. */
async function cleanDelivery(t: Tenant, clientId = t.clientId, scan: "CLEAN" | "ERROR" = "CLEAN"): Promise<string> {
  const projectId = await newProject(t, clientId);
  const deliverableId = id();
  await insert(owner, "Deliverable", { id: deliverableId, organizationId: t.orgId, projectId, title: "Masters", status: "PUBLISHED", isProtected: false, publishedAt: now(), updatedAt: now() });
  const fileId = id();
  const key = `org/${t.orgId}/files/${fileId}`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: randomBytes(512) }));
  await insert(owner, "FileObject", {
    id: fileId, organizationId: t.orgId, projectId, clientId, deliverableId, bucket, storageKey: key,
    fileName: "capa.png", mimeType: "image/png", kind: "PHOTO", sizeBytes: "512", uploadedById: t.ownerUserId,
  });
  await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $2, "checksumSha256" = $3, "completedAt" = now() WHERE id = $1`,
    [fileId, "9e107d9d372bb6826bd81d3542a419d6", "a".repeat(64)]);
  await owner.query(`UPDATE "FileObject" SET "scanStatus" = $2::"FileScanStatus", "scannedAt" = now(),
    "sha256VerifiedAt" = CASE WHEN $2::text = 'CLEAN' THEN now() END WHERE id = $1`, [fileId, scan]);
  return fileId;
}

async function clientActor(t: Tenant, clientId: string): Promise<Actor> {
  const userId = await newUser(owner, "portal");
  await insert(owner, "ClientUser", { id: id(), organizationId: t.orgId, clientId, userId });
  return { userId, organizationId: t.orgId, role: "CLIENT", grants: [] };
}

const code = (r: { readonly ok: true } | { readonly ok: false; readonly code: string }) => (r.ok ? "ok" : r.code);
const snapshot = async (fileId: string) =>
  (await owner.query(`SELECT "fileName", "categoryId", "projectId", "deletedAt", "scanStatus" FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];

// ── Ids de outra organização e de outro cliente ─────────────────────────────────────────────────

describe("ids de outra organização ou de outro cliente: 404, nunca 403, e nada muda", () => {
  it("biblioteca: detalhe, renomear, categoria, mover, eliminar, restaurar, repetir a verificação", async () => {
    const foreign = await cleanDelivery(other);
    const before = await snapshot(foreign);
    const a = ownerActor;
    const results = [
      code(await lib.getFilePage(libDeps, a, foreign)),
      code(await lib.renameFile(libDeps, a, foreign, "roubado.png", request)),
      code(await lib.setFileCategory(libDeps, a, foreign, null, request)),
      code(await lib.moveFile(libDeps, a, foreign, T.projectId, request)),
      code(await lib.deleteFile(libDeps, a, foreign, DEL_REASON, request)),
      code(await lib.restoreFile(libDeps, a, foreign, request)),
      code(await lib.rescanFile(libDeps, a, foreign, request)),
    ];
    expect(results).toEqual(Array(7).fill("not_found"));
    expect(await snapshot(foreign)).toEqual(before);
  });

  it("biblioteca: a lista nunca mostra ficheiros de outra organização, mesmo pedindo o projecto dela", async () => {
    const foreign = await cleanDelivery(other);
    const r = await lib.listLibrary(libDeps, ownerActor, { projecto: other.projectId });
    expect(r.ok && r.page.rows.map((x) => x.id)).not.toContain(foreign);
  });

  it("download: outra organização → not_found; outro cliente da mesma organização → not_found", async () => {
    const foreign = await cleanDelivery(other);
    expect(code(await dl.downloadFile(dlDeps, ownerActor, foreign, request))).toBe("not_found");
    const clientB = await newClient(T);
    const ofB = await cleanDelivery(T, clientB);
    const portalA = await clientActor(T, T.clientId);
    expect(code(await dl.downloadFile(dlDeps, portalA, ofB, request))).toBe("not_found");
    // O cliente certo descarrega (prova que o 404 vem da posse, não de outra regra).
    expect(code(await dl.downloadFile(dlDeps, await clientActor(T, clientB), ofB, request))).toBe("ok");
  });

  it("repetir a verificação pela função da base: outra organização não toca no ficheiro", async () => {
    const foreign = await cleanDelivery(other, other.clientId, "ERROR");
    const rescan = (t: Tenant) => inTenant(app, t.orgId, t.ownerUserId, async () => (await app.query(`SELECT app_request_rescan($1) AS ok`, [foreign])).rows[0].ok);
    expect(await rescan(T)).toBe(false);
    expect((await snapshot(foreign)).scanStatus).toBe("ERROR");
    // A própria organização pode (prova que o false vem da posse).
    expect(await rescan(other)).toBe(true);
  });
});

// ── Cursor e filtros manipulados ────────────────────────────────────────────────────────────────

describe("cursor e filtros manipulados", () => {
  it.each([
    "'; DROP TABLE \"FileObject\"; --",
    "eyJ1IjoiMjAyNi0wMS0wMSIsImkiOiInIE9SIDE9MSAtLSJ9", // JSON com um id que tenta fugir da query
    "x".repeat(10_000),
    "%00%27",
    "2026-01-01T00:00:00.000Z|' OR 1=1 --",
  ])("cursor %#: a página volta ao início, sem erro e sem dados de outra organização", async (cursor) => {
    const foreign = await cleanDelivery(other);
    const r = await lib.listLibrary(libDeps, ownerActor, { cursor });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.page.rows.map((x) => x.id)).not.toContain(foreign);
  });

  it("texto da pesquisa com curingas e aspas não alarga a pesquisa", async () => {
    const r = await lib.listLibrary(libDeps, ownerActor, { q: "%' OR '1'='1" });
    expect(r.ok && r.page.rows).toEqual([]);
  });
});

// ── Contrato do envio ───────────────────────────────────────────────────────────────────────────

describe("contrato do envio: o browser não escolhe a chave, o bucket nem nomes enormes", () => {
  const base = { projectId: "p".repeat(20), fileName: "a.png", sizeBytes: "10", mimeType: "image/png" };
  it.each([
    [{ ...base, fileName: "a".repeat(256) + ".png" }],
    [{ ...base, storageKey: "org/outra/files/x" }],
    [{ ...base, bucket: "outro-bucket" }],
    [{ ...base, sizeBytes: "-1" }],
    [{ ...base, sizeBytes: "99999999999999999" }],
    [{ ...base, projectId: "../../etc/passwd" }],
  ])("%o → recusado", (input) => {
    expect(startUploadSchema.safeParse(input).success).toBe(false);
  });
});

// ── Limites de frequência no Redis real ─────────────────────────────────────────────────────────

describe("limites de frequência da biblioteca (Redis real)", () => {
  it("a 61.ª alteração no mesmo minuto é recusada, e as categorias partilham o mesmo limite", async () => {
    const t = await seedTenant(app, `abr-${id().slice(0, 6)}`);
    const a: Actor = { userId: t.ownerUserId, organizationId: t.orgId, role: "OWNER", grants: [] };
    const fileId = await cleanDelivery(t);
    const results: string[] = [];
    for (let i = 0; i < 60; i++) results.push(code(await lib.renameFile(libDeps, a, fileId, `nome-${i}.png`, request)));
    expect(results.every((c) => c === "ok")).toBe(true);
    expect(code(await lib.renameFile(libDeps, a, fileId, "a-mais.png", request))).toBe("rate_limited");
    expect(code(await cats.createCategory(catDeps, a, "Categoria a mais", request))).toBe("rate_limited");
    // Outro utilizador não é afectado.
    expect(code(await lib.renameFile(libDeps, ownerActor, await cleanDelivery(T), "outro.png", request))).toBe("ok");
  });

  it("um pedido recusado por permissão não gasta o limite", async () => {
    const t = await seedTenant(app, `abp-${id().slice(0, 6)}`);
    const viewer: Actor = { userId: t.ownerUserId, organizationId: t.orgId, role: "FINANCE_MANAGER", grants: [] };
    for (let i = 0; i < 70; i++) expect(code(await lib.renameFile(libDeps, viewer, id(), "x.png", request))).toBe("forbidden");
    const keys = await redis.keys(`*files:library:${t.ownerUserId}*`);
    expect(keys).toEqual([]);
  });
});

// ── Bucket: sem assinatura, assinatura expirada ou mexida ───────────────────────────────────────

describe("bucket privado", () => {
  it("GET sem assinatura → 403", async () => {
    const fileId = await cleanDelivery(T);
    const key = `org/${T.orgId}/files/${fileId}`;
    const res = await fetch(`${endpoint}/${bucket}/${key}`);
    expect(res.status).toBe(403);
    await res.body?.cancel();
  });

  it("URL expirado → 403; URL com a chave trocada → 403; o URL válido → 200", async () => {
    const a = await cleanDelivery(T);
    const b = await cleanDelivery(T);
    const presign = (fileId: string, seconds: number) =>
      storage.presignGet({ key: `org/${T.orgId}/files/${fileId}`, expiresInSeconds: seconds, contentDisposition: "attachment", contentType: "image/png" });
    const valid = await presign(a, 60);
    const ok = await fetch(valid);
    expect(ok.status).toBe(200);
    await ok.body?.cancel();
    const swapped = await fetch(valid.replace(a, b));
    expect(swapped.status).toBe(403);
    await swapped.body?.cancel();
    const short = await presign(a, 1);
    await new Promise((r) => setTimeout(r, 2_100));
    const expired = await fetch(short);
    expect(expired.status).toBe(403);
    await expired.body?.cancel();
  });
});
