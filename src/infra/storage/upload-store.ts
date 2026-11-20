import "server-only";
import type {
  NewUpload, StorageRequestContext, UploadCleanupStore, UploadOptionsView, UploadRecord, UploadStore, UploadTargetInput, VersionTarget,
} from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import type { StoragePolicyValues } from "@/domain/storage/storage-policy";
import type { PrismaClient } from "@/generated/prisma/client";
import { withTenant, type TenantClient } from "@/infra/db/tenant";
import { PrismaStorageAdminStore, storageLimitError } from "./storage-admin-store";

// Estado dos uploads no Postgres (ST-5.1, ST-5.2). Tudo em withTenant, com o filtro por organização
// e por autor explícito em cada query (CLAUDE.md regra 8). Cada mudança de estado é condicional ao
// estado anterior (updateMany … where status), por isso dois pedidos ao mesmo tempo nunca concluem
// nem cancelam o mesmo upload duas vezes. A quota é acertada pelo trigger de FileObject (migração 004).

const OPEN = ["PENDING", "UPLOADING"] as const;

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });

const SELECT = {
  id: true, projectId: true, storageKey: true, fileName: true, sizeBytes: true, status: true, multipartUploadId: true,
  partSizeBytes: true, etag: true, mimeType: true, uploadedAt: true,
} as const;

type Row = {
  id: string; projectId: string; storageKey: string; fileName: string; sizeBytes: bigint; status: UploadRecord["status"];
  multipartUploadId: string | null; partSizeBytes: number | null; etag: string | null; mimeType: string; uploadedAt: Date;
};

const toRecord = (r: Row): UploadRecord => ({ ...r, partSizeBytes: r.partSizeBytes === null ? null : BigInt(r.partSizeBytes) });

const requestFields = (request: StorageRequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

export class PrismaUploadStore implements UploadStore {
  constructor(private readonly bucket: string) {}

  async policy(actor: Actor): Promise<StoragePolicyValues> {
    return (await new PrismaStorageAdminStore().getPolicy(actor)).values;
  }

  uploadTarget(actor: Actor, input: UploadTargetInput, scope: "all" | "own"): Promise<{ projectId: string; clientId: string } | null> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const project = await tx.project.findFirst({
        where: { organizationId: org, id: input.projectId, ...(scope === "own" ? { assignments: { some: { organizationId: org, userId: actor.userId } } } : {}) },
        select: { id: true, clientId: true },
      });
      if (!project) return null;
      if (input.deliverableId) {
        const deliverable = await tx.deliverable.findFirst({ where: { organizationId: org, id: input.deliverableId, projectId: project.id }, select: { id: true } });
        if (!deliverable) return null;
      }
      if (input.categoryId) {
        const category = await tx.fileCategory.findFirst({ where: { organizationId: org, id: input.categoryId, isActive: true }, select: { id: true } });
        if (!category) return null;
      }
      return { projectId: project.id, clientId: project.clientId };
    });
  }

  versionTarget(actor: Actor, fileId: string, scope: "all" | "own"): Promise<VersionTarget | null> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const f = await tx.fileObject.findFirst({
        where: {
          organizationId: org, id: fileId, status: "COMPLETED", deletedAt: null, purgedAt: null,
          ...(scope === "own" ? { project: { assignments: { some: { organizationId: org, userId: actor.userId } } } } : {}),
        },
        select: { id: true, versionOfId: true, projectId: true, clientId: true, categoryId: true },
      });
      return f && { rootId: f.versionOfId ?? f.id, projectId: f.projectId, clientId: f.clientId, categoryId: f.categoryId };
    });
  }

  async createPending(actor: Actor, u: NewUpload, request: StorageRequestContext): Promise<void> {
    const org = actor.organizationId;
    try {
      await withTenant(ctx(actor), async (tx) => {
        // Nova versão: o número seguinte do grupo, com a primeira versão bloqueada até ao fim da
        // transacção (dois envios ao mesmo tempo não recebem o mesmo número; o único na base
        // recusaria o segundo). Conta todas as linhas, também as canceladas: um número nunca volta.
        let version = 1;
        if (u.versionOfId) {
          await tx.$queryRaw`SELECT 1 FROM "FileObject" WHERE "organizationId" = ${org} AND "id" = ${u.versionOfId} FOR UPDATE`;
          const [{ next }] = await tx.$queryRaw<[{ next: number }]>`
            SELECT (coalesce(max("version"), 1) + 1)::int AS "next" FROM "FileObject"
             WHERE "organizationId" = ${org} AND ("id" = ${u.versionOfId} OR "versionOfId" = ${u.versionOfId})`;
          version = next;
        }
        await tx.fileObject.create({
          data: {
            versionOfId: u.versionOfId, version,
            id: u.id, organizationId: org, projectId: u.projectId, clientId: u.clientId, deliverableId: u.deliverableId, categoryId: u.categoryId,
            bucket: this.bucket, storageKey: u.storageKey, fileName: u.fileName, mimeType: u.mimeType, kind: u.kind, sizeBytes: u.sizeBytes,
            partSizeBytes: u.partSizeBytes === null ? null : Number(u.partSizeBytes), uploadedById: actor.userId,
          },
        });
        await tx.fileAccessLog.create({ data: { organizationId: org, fileId: u.id, deliverableId: u.deliverableId, userId: actor.userId, action: "UPLOAD_STARTED", ...requestFields(request) } });
        await audit(tx, actor, u.id, "file.upload.start", "INFO", request, {
          projectId: u.projectId, fileName: u.fileName, sizeBytes: u.sizeBytes.toString(), mode: u.partSizeBytes === null ? "single" : "multipart",
          ...(u.versionOfId ? { versionOf: u.versionOfId, version: String(version) } : {}),
        });
      });
    } catch (error) {
      throw storageLimitError(error) ?? error;
    }
  }

  async setMultipartUploadId(actor: Actor, fileId: string, uploadId: string): Promise<void> {
    await withTenant(ctx(actor), (tx) => tx.fileObject.updateMany({
      where: { organizationId: actor.organizationId, id: fileId, uploadedById: actor.userId, multipartUploadId: null },
      data: { multipartUploadId: uploadId },
    }));
  }

  find(actor: Actor, fileId: string): Promise<UploadRecord | null> {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.fileObject.findFirst({ where: { organizationId: actor.organizationId, id: fileId, uploadedById: actor.userId }, select: SELECT });
      return r ? toRecord(r) : null;
    });
  }

  async markUploading(actor: Actor, fileId: string): Promise<void> {
    await withTenant(ctx(actor), (tx) => tx.fileObject.updateMany({
      where: { organizationId: actor.organizationId, id: fileId, uploadedById: actor.userId, status: "PENDING" },
      data: { status: "UPLOADING" },
    }));
  }

  complete(actor: Actor, fileId: string, result: { etag: string; sha256: string; mimeType: string; kind: NewUpload["kind"] }, request: StorageRequestContext): Promise<boolean> {
    return withTenant(ctx(actor), async (tx) => {
      const { count } = await tx.fileObject.updateMany({
        where: { organizationId: actor.organizationId, id: fileId, uploadedById: actor.userId, status: { in: [...OPEN] } },
        data: { status: "COMPLETED", etag: result.etag, checksumSha256: result.sha256, completedAt: new Date(), mimeType: result.mimeType, kind: result.kind },
      });
      if (count !== 1) return false;
      await log(tx, actor.organizationId, fileId, actor.userId, "UPLOAD_COMPLETED", null, request);
      await audit(tx, actor, fileId, "file.upload.complete", "INFO", request, { etag: result.etag, mimeType: result.mimeType });
      const f = await tx.fileObject.findFirstOrThrow({ where: { organizationId: actor.organizationId, id: fileId }, select: { versionOfId: true, version: true } });
      if (f.versionOfId) await log(tx, actor.organizationId, fileId, actor.userId, "VERSION_ADDED", `versão ${f.version}`, request);
      return true;
    });
  }

  async reject(actor: Actor, fileId: string, reason: string, request: StorageRequestContext): Promise<void> {
    await withTenant(ctx(actor), async (tx) => {
      const { count } = await tx.fileObject.updateMany({
        where: { organizationId: actor.organizationId, id: fileId, uploadedById: actor.userId, status: { in: [...OPEN] } },
        data: { status: "FAILED" },
      });
      if (count !== 1) return;
      await log(tx, actor.organizationId, fileId, actor.userId, "UPLOAD_REJECTED", reason, request);
      await audit(tx, actor, fileId, "file.upload.reject", "WARNING", request, { reason });
    });
  }

  abort(actor: Actor, fileId: string, request: StorageRequestContext): Promise<boolean> {
    return withTenant(ctx(actor), async (tx) => {
      const { count } = await tx.fileObject.updateMany({
        where: { organizationId: actor.organizationId, id: fileId, uploadedById: actor.userId, status: { in: [...OPEN] } },
        data: { status: "ABORTED" },
      });
      if (count !== 1) return false;
      await log(tx, actor.organizationId, fileId, actor.userId, "UPLOAD_ABORTED", "cancelado por quem enviava", request);
      await audit(tx, actor, fileId, "file.upload.abort", "INFO", request, {});
      return true;
    });
  }

  uploadOptions(actor: Actor, scope: "all" | "own", limit: number): Promise<UploadOptionsView> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const projects = await tx.project.findMany({
        where: {
          organizationId: org,
          ...(scope === "own" ? { assignments: { some: { organizationId: org, userId: actor.userId } } } : {}),
        },
        orderBy: [{ updatedAt: "desc" }], take: 200,
        select: { id: true, code: true, name: true, client: { select: { name: true } } },
      });
      const categories = await tx.fileCategory.findMany({ where: { organizationId: org, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
      const recent = await tx.fileObject.findMany({
        where: { organizationId: org, uploadedById: actor.userId, status: "COMPLETED", deletedAt: null },
        orderBy: { completedAt: "desc" }, take: limit,
        select: { id: true, fileName: true, sizeBytes: true, completedAt: true, project: { select: { code: true } } },
      });
      return {
        projects: projects.map((p) => ({ id: p.id, code: p.code, name: p.name, clientName: p.client.name })),
        categories,
        recent: recent.map((f) => ({ id: f.id, fileName: f.fileName, sizeBytes: f.sizeBytes, completedAt: f.completedAt!, projectCode: f.project.code })),
      };
    });
  }

  openUploads(actor: Actor, limit: number): Promise<UploadRecord[]> {
    return withTenant(ctx(actor), async (tx) => (await tx.fileObject.findMany({
      where: { organizationId: actor.organizationId, uploadedById: actor.userId, status: { in: [...OPEN] } },
      orderBy: { uploadedAt: "desc" }, take: limit, select: SELECT,
    })).map(toRecord));
  }
}

/** Limpeza dos abandonados: tarefa de sistema (TenantContext.userId = null, por decisão explícita). */
export class PrismaUploadCleanupStore implements UploadCleanupStore {
  constructor(private readonly prisma: () => PrismaClient) {}

  async organizations(): Promise<string[]> {
    const rows = await this.prisma().$queryRaw<{ id: string }[]>`SELECT app_storage_organizations() AS "id"`;
    return rows.map((r) => r.id);
  }

  stale(organizationId: string, startedBefore: Date, limit: number): Promise<UploadRecord[]> {
    return withTenant({ organizationId, userId: null }, async (tx) => (await tx.fileObject.findMany({
      where: { organizationId, status: { in: [...OPEN] }, uploadedAt: { lt: startedBefore } },
      orderBy: { uploadedAt: "asc" }, take: limit, select: SELECT,
    })).map(toRecord));
  }

  markAbandoned(organizationId: string, fileId: string, reason: string): Promise<boolean> {
    return withTenant({ organizationId, userId: null }, async (tx) => {
      const { count } = await tx.fileObject.updateMany({ where: { organizationId, id: fileId, status: { in: [...OPEN] } }, data: { status: "ABORTED" } });
      if (count !== 1) return false;
      await tx.fileAccessLog.create({ data: { organizationId, fileId, userId: null, action: "UPLOAD_ABORTED", reason } });
      await tx.auditLog.create({
        data: { organizationId, actorId: null, actorType: "CRON", action: "file.upload.abandon", entityType: "FileObject", entityId: fileId, severity: "INFO", after: { reason } },
      });
      return true;
    });
  }
}

type FileLogAction = "UPLOAD_COMPLETED" | "UPLOAD_REJECTED" | "UPLOAD_ABORTED" | "VERSION_ADDED";

async function log(tx: TenantClient, organizationId: string, fileId: string, userId: string, action: FileLogAction, reason: string | null, request: StorageRequestContext): Promise<void> {
  await tx.fileAccessLog.create({ data: { organizationId, fileId, userId, action, reason, ...requestFields(request) } });
}

async function audit(
  tx: TenantClient, actor: Actor, fileId: string, action: string, severity: "INFO" | "WARNING", request: StorageRequestContext, after: Record<string, string>,
): Promise<void> {
  await tx.auditLog.create({
    data: { organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action, entityType: "FileObject", entityId: fileId, severity, after, ...requestFields(request) },
  });
}
