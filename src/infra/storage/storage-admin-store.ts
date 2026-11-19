import "server-only";
import type {
  CategoryUsageRow, PolicyRecord, ReconcileStore, ReconciliationSummary, StorageAdminStore, StorageRequestContext, UsageRow,
} from "@/application/storage/ports";
import { StorageLimitError } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import type { ReconcileFile, ReconcileReport } from "@/domain/storage/reconcile";
import { type StoragePolicyValues, isAllowedExtension } from "@/domain/storage/storage-policy";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { withTenant } from "@/infra/db/tenant";

// Quotas, consumo e reconciliação no Postgres (migração 004). Tudo corre em withTenant: a RLS limita
// cada leitura à organização, e o filtro por organizationId fica explícito em cada query (CLAUDE.md
// regra 8). O consumo (StorageUsage) só é lido: quem o escreve é o trigger de FileObject.

type UsageSql = { scopeId: string; name: string | null; usedBytes: bigint; reservedBytes: bigint; fileCount: number };

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });

function toPolicy(p: {
  maxFileBytes: bigint; projectQuotaBytes: bigint | null; clientQuotaBytes: bigint | null; organizationQuotaBytes: bigint | null;
  alertBytes: bigint; allowedExtensions: string[]; partSizeBytes: number; multipartThresholdBytes: bigint;
}): StoragePolicyValues {
  return {
    maxFileBytes: p.maxFileBytes,
    projectQuotaBytes: p.projectQuotaBytes,
    clientQuotaBytes: p.clientQuotaBytes,
    organizationQuotaBytes: p.organizationQuotaBytes,
    alertBytes: p.alertBytes,
    // A base só aceita tipos da lista aprovada (CHECK); o filtro mantém o tipo exacto.
    allowedExtensions: p.allowedExtensions.filter(isAllowedExtension),
    partSizeBytes: BigInt(p.partSizeBytes),
    multipartThresholdBytes: p.multipartThresholdBytes,
  };
}

export class PrismaStorageAdminStore implements StorageAdminStore {
  getPolicy(actor: Actor): Promise<PolicyRecord> {
    return withTenant(ctx(actor), async (tx) => {
      const p = await tx.storagePolicy.findUniqueOrThrow({ where: { organizationId: actor.organizationId } });
      return { values: toPolicy(p), updatedAt: p.updatedAt };
    });
  }

  usage(actor: Actor, limit: number): Promise<{ organization: UsageRow; clients: UsageRow[]; projects: UsageRow[] }> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const organization = await tx.storageUsage.findUnique({ where: { organizationId_scope_scopeId: { organizationId: org, scope: "ORGANIZATION", scopeId: org } } });
      const clients = await tx.$queryRaw<UsageSql[]>`
        SELECT u."scopeId", c."name", u."usedBytes", u."reservedBytes", u."fileCount"
          FROM "StorageUsage" u LEFT JOIN "Client" c ON c."organizationId" = u."organizationId" AND c."id" = u."scopeId"
         WHERE u."organizationId" = ${org} AND u."scope" = 'CLIENT' AND u."usedBytes" + u."reservedBytes" > 0
         ORDER BY u."usedBytes" + u."reservedBytes" DESC, u."scopeId" LIMIT ${limit}`;
      const projects = await tx.$queryRaw<UsageSql[]>`
        SELECT u."scopeId", p."code" || ' · ' || p."name" AS "name", u."usedBytes", u."reservedBytes", u."fileCount"
          FROM "StorageUsage" u LEFT JOIN "Project" p ON p."organizationId" = u."organizationId" AND p."id" = u."scopeId"
         WHERE u."organizationId" = ${org} AND u."scope" = 'PROJECT' AND u."usedBytes" + u."reservedBytes" > 0
         ORDER BY u."usedBytes" + u."reservedBytes" DESC, u."scopeId" LIMIT ${limit}`;
      return {
        organization: { scopeId: org, name: null, usedBytes: organization?.usedBytes ?? 0n, reservedBytes: organization?.reservedBytes ?? 0n, fileCount: organization?.fileCount ?? 0 },
        clients,
        projects,
      };
    });
  }

  categoryUsage(actor: Actor): Promise<CategoryUsageRow[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), (tx) => tx.$queryRaw<CategoryUsageRow[]>`
      SELECT f."categoryId", c."name", sum(f."sizeBytes")::bigint AS "bytes", count(*)::int AS "fileCount"
        FROM "FileObject" f LEFT JOIN "FileCategory" c ON c."organizationId" = f."organizationId" AND c."id" = f."categoryId"
       WHERE f."organizationId" = ${org} AND f."status" = 'COMPLETED' AND f."purgedAt" IS NULL
       GROUP BY f."categoryId", c."name" ORDER BY "bytes" DESC`);
  }

  lastReconciliation(actor: Actor): Promise<ReconciliationSummary | null> {
    return withTenant(ctx(actor), (tx) => tx.storageReconciliation.findFirst({
      where: { organizationId: actor.organizationId },
      orderBy: { startedAt: "desc" },
      select: {
        startedAt: true, finishedAt: true, objectCount: true, objectBytes: true, orphanObjects: true, missingObjects: true,
        sizeMismatches: true, counterDrift: true, staleUploads: true,
      },
    }));
  }

  updatePolicy(actor: Actor, next: StoragePolicyValues, audit: { before: Record<string, unknown>; after: Record<string, unknown> }, request: StorageRequestContext): Promise<void> {
    return withTenant(ctx(actor), async (tx) => {
      await tx.storagePolicy.update({
        where: { organizationId: actor.organizationId },
        data: {
          maxFileBytes: next.maxFileBytes,
          projectQuotaBytes: next.projectQuotaBytes,
          clientQuotaBytes: next.clientQuotaBytes,
          organizationQuotaBytes: next.organizationQuotaBytes,
          alertBytes: next.alertBytes,
          allowedExtensions: [...next.allowedExtensions],
          partSizeBytes: Number(next.partSizeBytes),
          multipartThresholdBytes: next.multipartThresholdBytes,
          updatedById: actor.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action: "storage.policy.update",
          entityType: "StoragePolicy", entityId: actor.organizationId, severity: "WARNING",
          before: audit.before as Prisma.InputJsonValue, after: audit.after as Prisma.InputJsonValue,
          ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null,
        },
      });
    });
  }
}

/** Reconciliação: tarefa de sistema, sem utilizador (TenantContext.userId = null, por decisão explícita). */
export class PrismaReconcileStore implements ReconcileStore {
  constructor(private readonly prisma: () => PrismaClient) {}

  async organizations(): Promise<string[]> {
    const rows = await this.prisma().$queryRaw<{ id: string }[]>`SELECT app_storage_organizations() AS "id"`;
    return rows.map((r) => r.id);
  }

  files(organizationId: string): Promise<ReconcileFile[]> {
    return withTenant({ organizationId, userId: null }, async (tx) => {
      const rows = await tx.fileObject.findMany({
        where: { organizationId },
        select: { id: true, storageKey: true, status: true, sizeBytes: true, uploadedAt: true, completedAt: true, purgedAt: true },
      });
      return rows.map((r) => ({
        id: r.id, storageKey: r.storageKey, status: r.status, sizeBytes: r.sizeBytes, uploadedAt: r.uploadedAt, completedAt: r.completedAt, purged: r.purgedAt !== null,
      }));
    });
  }

  counterDrift(organizationId: string): Promise<number> {
    return withTenant({ organizationId, userId: null }, async (tx) => {
      const r = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS "n" FROM app_storage_usage_drift()`;
      return r[0]?.n ?? 0;
    });
  }

  save(organizationId: string, startedAt: Date, finishedAt: Date, report: ReconcileReport): Promise<void> {
    return withTenant({ organizationId, userId: null }, async (tx) => {
      await tx.storageReconciliation.create({
        data: {
          organizationId, startedAt, finishedAt, objectCount: report.objectCount, objectBytes: report.objectBytes,
          orphanObjects: report.orphanObjects, missingObjects: report.missingObjects, sizeMismatches: report.sizeMismatches,
          counterDrift: report.counterDrift, staleUploads: report.staleUploads,
          details: JSON.parse(JSON.stringify(report.examples)) as Prisma.InputJsonValue,
        },
      });
    });
  }
}

/**
 * Traduz a recusa da base (migração 004) para StorageLimitError. O adaptador do Prisma passa o
 * código (23514) e o DETAIL, não o nome da constraint: o DETAIL leva o motivo em «reason».
 * Devolve null para qualquer outro erro, que quem chama volta a lançar.
 */
export function storageLimitError(error: unknown): StorageLimitError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { code?: unknown; detail?: unknown } } } })?.meta?.driverAdapterError?.cause;
  if (!cause || cause.code !== "23514" || typeof cause.detail !== "string") return null;
  let detail: Record<string, unknown>;
  try {
    detail = JSON.parse(cause.detail) as Record<string, unknown>;
  } catch {
    return null;
  }
  const big = (v: unknown): bigint | null => (typeof v === "string" && /^\d{1,20}$/.test(v) ? BigInt(v) : null);
  if (detail.reason === "storage_file_too_large") {
    const limitBytes = big(detail.maxFileBytes);
    const requestedBytes = big(detail.requestedBytes);
    return limitBytes !== null && requestedBytes !== null ? new StorageLimitError("file_too_large", { limitBytes, requestedBytes }) : null;
  }
  if (detail.reason === "storage_quota_exceeded") {
    const scope = detail.scope;
    const limitBytes = big(detail.quotaBytes);
    const requestedBytes = big(detail.requestedBytes);
    const used = big(detail.usedBytes);
    const reserved = big(detail.reservedBytes);
    if ((scope !== "PROJECT" && scope !== "CLIENT" && scope !== "ORGANIZATION") || limitBytes === null || requestedBytes === null) return null;
    return new StorageLimitError("quota", {
      scope, scopeId: typeof detail.scopeId === "string" ? detail.scopeId : undefined, limitBytes, requestedBytes,
      occupiedBytes: used !== null && reserved !== null ? used + reserved : undefined,
    });
  }
  return null;
}
