// Fase 4 do armazenamento, pela aplicação: painel (ST-4.4), política com AuditLog (ST-0.4),
// reconciliação base ↔ S3 com divergências provocadas (ST-4.4) e tradução da recusa da base para
// StorageLimitError (para a ST-5.1). Base dos testes + S3 local (Versity, ver global-setup.ts).
import { randomBytes } from "node:crypto";
import { CreateBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { StorageAdminDeps } from "@/application/storage/admin";
import { StorageLimitError } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import { ForbiddenError } from "@/domain/identity/authorization";
import { connect, id, insert, seedTenant, type Tenant } from "./helpers";

const GB = 1_000_000_000n;
const bucket = "versaostudio-reconcile";
const request = { ip: "10.1.2.3", userAgent: "vitest" };
const now = () => new Date().toISOString();

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let ownerActor: Actor;
let deps: StorageAdminDeps;
let admin: typeof import("@/application/storage/admin");
let infra: typeof import("@/infra/storage/storage-admin-store");
let s3: S3Client;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `adm-${id().slice(0, 6)}`);
  ownerActor = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  admin = await import("@/application/storage/admin");
  infra = await import("@/infra/storage/storage-admin-store");
  deps = { store: new infra.PrismaStorageAdminStore() };
  s3 = new S3Client({
    region: "auto", endpoint: inject("s3Endpoint"), forcePathStyle: true,
    credentials: { accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") },
  });
  await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => undefined);
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
});

async function file(t: Tenant, over: Record<string, string | number | null> = {}): Promise<{ id: string; key: string }> {
  const fileId = id();
  const key = `org/${t.orgId}/files/${fileId}`;
  await insert(app, "FileObject", {
    id: fileId, organizationId: t.orgId, projectId: t.projectId, clientId: t.clientId, bucket, storageKey: key, fileName: "m.mov",
    mimeType: "video/quicktime", sizeBytes: "100", uploadedById: t.ownerUserId, ...over,
  });
  return { id: fileId, key };
}
const done = { status: "COMPLETED", checksumSha256: "c".repeat(64), etag: "9e107d9d372bb6826bd81d3542a419d6", completedAt: "2026-11-19T08:00:00Z" };
const putObject = (key: string, bytes: number) => s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: new Uint8Array(bytes) }));

const form = (over: Partial<import("@/application/storage/admin").PolicyForm> = {}): import("@/application/storage/admin").PolicyForm => ({
  maxFileGb: "5", projectQuotaGb: "20", clientQuotaGb: "", organizationQuotaGb: "", alertGb: "8", partSizeMib: "8", multipartThresholdMib: "32",
  allowedExtensions: ["mp4", "mov", "mxf", "wav", "mp3", "m4a", "aac", "jpg", "jpeg", "png", "webp", "tiff", "heic", "pdf", "zip"], ...over,
});

describe("painel de armazenamento", () => {
  it("o OWNER vê a política, o consumo com nomes e a falta de reconciliação", async () => {
    await file(T, { ...done, sizeBytes: (2n * GB).toString() });
    await file(T, { sizeBytes: (1n * GB).toString() }); // PENDING: reservado
    const panel = await admin.getStoragePanel(deps, ownerActor);
    expect(panel.policy.projectQuotaBytes).toBe(20n * GB);
    expect(panel.organization).toMatchObject({ usedBytes: 2n * GB, reservedBytes: 1n * GB, fileCount: 2 });
    expect(panel.projects).toEqual([expect.objectContaining({ scopeId: T.projectId, name: expect.stringMatching(/^P-adm-.* · Projecto adm-/), quota: expect.objectContaining({ percent: 15, level: "ok" }) })]);
    expect(panel.clients).toEqual([expect.objectContaining({ scopeId: T.clientId, name: expect.stringMatching(/^Cliente adm-/) })]);
    expect(panel.categories).toEqual([{ categoryId: null, name: null, bytes: 2n * GB, fileCount: 1 }]);
    expect(panel).toMatchObject({ alert: false, canEdit: true, lastReconciliation: null });
  });

  it("sem org:read é recusado antes de qualquer leitura", async () => {
    await expect(admin.getStoragePanel(deps, { ...ownerActor, role: "CONTENT_MANAGER" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(admin.getStoragePanel(deps, { ...ownerActor, role: "FINANCE_MANAGER" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("o aviso aparece quando a organização passa o limite configurado", async () => {
    await owner.query(`UPDATE "StoragePolicy" SET "alertBytes" = 3000000000 WHERE "organizationId" = $1`, [T.orgId]);
    expect((await admin.getStoragePanel(deps, ownerActor)).alert).toBe(true);
    await owner.query(`UPDATE "StoragePolicy" SET "alertBytes" = DEFAULT WHERE "organizationId" = $1`, [T.orgId]);
  });
});

describe("alterar a política (org:update, AuditLog)", () => {
  const audits = async () => (await owner.query(`SELECT action, severity, "actorId", before, after, ip FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'storage.policy.update' ORDER BY at`, [T.orgId])).rows;

  it("sem org:update é recusado e nada muda", async () => {
    expect(await admin.updateStoragePolicy(deps, { ...ownerActor, role: "PRODUCER" }, form({ projectQuotaGb: "1" }), request)).toEqual({ ok: false, code: "forbidden" });
    expect((await deps.store.getPolicy(ownerActor)).values.projectQuotaBytes).toBe(20n * GB);
    expect(await audits()).toEqual([]);
  });

  it.each([
    [{ maxFileGb: "6" }, /máximo por ficheiro/i],
    [{ projectQuotaGb: "abc" }, /Quota por projecto/],
    [{ partSizeMib: "4" }, /8 e 64 MiB/],
    [{ allowedExtensions: ["mp4", "exe"] }, /lista aprovada/],
    [{ allowedExtensions: [] }, /pelo menos um tipo/],
  ] as const)("recusa %o com a razão", async (over, message) => {
    const r = await admin.updateStoragePolicy(deps, ownerActor, form(over), request);
    expect(r).toMatchObject({ ok: false, code: "invalid_input", message: expect.stringMatching(message) });
  });

  it("uma alteração válida fica gravada e auditada com o antes e o depois (só o que mudou)", async () => {
    expect(await admin.updateStoragePolicy(deps, ownerActor, form({ projectQuotaGb: "30", clientQuotaGb: "50", allowedExtensions: ["mov", "mp4"] }), request)).toEqual({ ok: true, changed: true });
    const p = (await deps.store.getPolicy(ownerActor)).values;
    expect(p).toMatchObject({ projectQuotaBytes: 30n * GB, clientQuotaBytes: 50n * GB, allowedExtensions: ["mp4", "mov"] });
    expect(await audits()).toEqual([{
      action: "storage.policy.update", severity: "WARNING", actorId: T.ownerUserId, ip: "10.1.2.3",
      before: { projectQuotaBytes: "20000000000", clientQuotaBytes: null, allowedExtensions: ["mp4", "mov", "mxf", "wav", "mp3", "m4a", "aac", "jpg", "jpeg", "png", "webp", "tiff", "heic", "pdf", "zip"] },
      after: { projectQuotaBytes: "30000000000", clientQuotaBytes: "50000000000", allowedExtensions: ["mp4", "mov"] },
    }]);
  });

  it("repetir a mesma política não escreve nem audita", async () => {
    expect(await admin.updateStoragePolicy(deps, ownerActor, form({ projectQuotaGb: "30", clientQuotaGb: "50", allowedExtensions: ["mp4", "mov"] }), request)).toEqual({ ok: true, changed: false });
    expect(await audits()).toHaveLength(1);
  });

  it("a nova quota aplica-se logo ao upload seguinte", async () => {
    await admin.updateStoragePolicy(deps, ownerActor, form({ projectQuotaGb: "3,5", clientQuotaGb: "50" }), request);
    // 3 GB ocupados (2 concluídos + 1 reservado): 0,5 GB cabem, 0,5 GB + 1 byte não.
    await file(T, { sizeBytes: (GB / 2n).toString() });
    await expect(file(T, { sizeBytes: "1" })).rejects.toMatchObject({ constraint: "storage_quota_exceeded" });
  });
});

describe("tradução da recusa da base (para a ST-5.1)", () => {
  async function createWithPrisma(sizeBytes: bigint): Promise<unknown> {
    const { withTenant } = await import("@/infra/db/tenant");
    try {
      await withTenant({ organizationId: T.orgId, userId: T.ownerUserId }, (tx) => {
        const fileId = id();
        return tx.fileObject.create({ data: { id: fileId, organizationId: T.orgId, projectId: T.projectId, clientId: T.clientId, bucket, storageKey: `org/${T.orgId}/files/${fileId}`, fileName: "x.mov", mimeType: "video/quicktime", sizeBytes } });
      });
      return null;
    } catch (error) {
      return error;
    }
  }

  it("ficheiro acima do máximo → StorageLimitError file_too_large", async () => {
    const e = infra.storageLimitError(await createWithPrisma(5n * GB + 1n));
    expect(e).toBeInstanceOf(StorageLimitError);
    expect(e).toMatchObject({ kind: "file_too_large", detail: { limitBytes: 5n * GB, requestedBytes: 5n * GB + 1n } });
  });

  it("quota cheia → StorageLimitError quota, com o âmbito e o ocupado", async () => {
    const e = infra.storageLimitError(await createWithPrisma(1n));
    expect(e).toMatchObject({ kind: "quota", detail: { scope: "PROJECT", scopeId: T.projectId, limitBytes: 3_500_000_000n, requestedBytes: 1n, occupiedBytes: 3_500_000_000n } });
  });

  it("outro erro qualquer não é traduzido", async () => {
    expect(infra.storageLimitError(new Error("outra coisa"))).toBeNull();
    expect(infra.storageLimitError({ meta: { driverAdapterError: { cause: { code: "23514", detail: "não é JSON" } } } })).toBeNull();
    expect(infra.storageLimitError({ meta: { driverAdapterError: { cause: { code: "23505", detail: '{"reason":"storage_quota_exceeded"}' } } } })).toBeNull();
  });
});

describe("reconciliação base ↔ S3 com divergências provocadas (ST-4.4)", () => {
  it("encontra objectos órfãos, objectos em falta, tamanhos diferentes, uploads abandonados e contadores errados", async () => {
    const R = await seedTenant(await connect("app"), `rec-${id().slice(0, 6)}`);
    const c = await connect("app");
    await c.query("SELECT set_config('app.organization_id', $1, false)", [R.orgId]);
    const add = async (over: Record<string, string | number | null>) => {
      const fileId = id();
      const key = `org/${R.orgId}/files/${fileId}`;
      await insert(c, "FileObject", { id: fileId, organizationId: R.orgId, projectId: R.projectId, clientId: R.clientId, bucket, storageKey: key, fileName: "m.mov", mimeType: "video/quicktime", sizeBytes: "100", uploadedById: R.ownerUserId, ...over });
      return { id: fileId, key };
    };
    try {
      const ok = await add(done);
      await putObject(ok.key, 100);
      const missing = await add(done); // concluído, sem objecto
      const wrong = await add(done);
      await putObject(wrong.key, 64); // 64 bytes em vez de 100
      const aborted = await add({ status: "ABORTED" });
      await putObject(aborted.key, 10); // cancelado, mas o objecto ficou
      const orphanKey = `org/${R.orgId}/files/${id()}`;
      await putObject(orphanKey, 7); // sem registo nenhum
      const stale = await add({ status: "UPLOADING", uploadedAt: "2026-11-01T00:00:00Z" }); // abandonado
      await add({}); // PENDING recente: normal
      await owner.query(`UPDATE "StorageUsage" SET "usedBytes" = "usedBytes" + 1 WHERE "organizationId" = $1 AND scope = 'CLIENT'`, [R.orgId]);

      const { reconcileStorage } = await import("@/application/storage/reconcile-storage");
      const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
      const { db } = await import("@/infra/db/prisma");
      const objects = new R2ObjectStorage({ endpoint: inject("s3Endpoint"), bucket, accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") });
      const results = await reconcileStorage({ store: new infra.PrismaReconcileStore(db), objects, clock: { now: () => new Date() } });
      const mine = results.find((r) => r.organizationId === R.orgId)!;
      expect(mine.divergent).toBe(true);
      expect(mine.report).toMatchObject({ objectCount: 4, objectBytes: 181n, orphanObjects: 2, missingObjects: 1, sizeMismatches: 1, staleUploads: 1, counterDrift: 1 });
      expect(mine.report.examples.missingObjects).toEqual([{ fileId: missing.id, key: missing.key, expectedBytes: "100" }]);
      expect(mine.report.examples.sizeMismatches).toEqual([{ fileId: wrong.id, key: wrong.key, expectedBytes: "100", actualBytes: "64" }]);
      expect(mine.report.examples.orphanObjects.map((e) => e.key).sort()).toEqual([aborted.key, orphanKey].sort());
      expect(mine.report.examples.staleUploads).toEqual([{ fileId: stale.id, key: stale.key }]);

      // Fica gravado (só de acrescentar) e o painel mostra a última.
      const saved = (await owner.query(`SELECT "orphanObjects", "missingObjects", "sizeMismatches", "staleUploads", "counterDrift", details FROM "StorageReconciliation" WHERE "organizationId" = $1`, [R.orgId])).rows;
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ orphanObjects: 2, missingObjects: 1, sizeMismatches: 1, staleUploads: 1, counterDrift: 1 });
      expect(JSON.stringify(saved[0].details)).not.toMatch(/m\.mov|X-Amz|https?:/);
      const panel = await admin.getStoragePanel(deps, { userId: R.ownerUserId, organizationId: R.orgId, role: "OWNER", grants: [] });
      expect(panel.lastReconciliation).toMatchObject({ orphanObjects: 2, missingObjects: 1, counterDrift: 1 });

      // Reporta e não corrige: os objectos e as linhas continuam lá.
      expect(await objects.listObjects(`org/${R.orgId}/`)).toHaveLength(4);
      expect(Number((await owner.query(`SELECT count(*) FROM "FileObject" WHERE "organizationId" = $1`, [R.orgId])).rows[0].count)).toBe(6);
    } finally {
      await c.end();
    }
  });

  it("uma organização sem divergências não é marcada", async () => {
    const R = await seedTenant(await connect("app"), `rec-ok-${id().slice(0, 6)}`);
    const { reconcileStorage } = await import("@/application/storage/reconcile-storage");
    const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
    const { db } = await import("@/infra/db/prisma");
    const objects = new R2ObjectStorage({ endpoint: inject("s3Endpoint"), bucket, accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") });
    const results = await reconcileStorage({ store: new infra.PrismaReconcileStore(db), objects, clock: { now: () => new Date() } });
    expect(results.find((r) => r.organizationId === R.orgId)).toMatchObject({ divergent: false, report: { objectCount: 0, counterDrift: 0 } });
  });

  it("a listagem recusa um prefixo que não seja de uma organização", async () => {
    const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
    const objects = new R2ObjectStorage({ endpoint: inject("s3Endpoint"), bucket, accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") });
    await expect(objects.listObjects("")).rejects.toMatchObject({ code: "invalid_request" });
    await expect(objects.listObjects("org/../")).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("insere reconciliações de A só no contexto de A (RLS)", async () => {
    const other = await seedTenant(await connect("app"), `rec-rls-${id().slice(0, 6)}`);
    await expect(insert(app, "StorageReconciliation", {
      id: id(), organizationId: other.orgId, startedAt: now(), finishedAt: now(), objectCount: 0, objectBytes: "0",
      orphanObjects: 0, missingObjects: 0, sizeMismatches: 0, counterDrift: 0, staleUploads: 0,
    })).rejects.toMatchObject({ code: "42501" });
  });
});
