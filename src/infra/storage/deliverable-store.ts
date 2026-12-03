import "server-only";
import type {
  DeliverableChangeOutcome, DeliverableDetail, DeliverableFilters, DeliverableFinance, DeliverableListing, DeliverableOptions,
  DeliverableRow, DeliverableScope, DeliverableStore,
} from "@/application/delivery/ports";
import type { DeletionApproval } from "@/application/governance/deletions";
import type { StorageRequestContext } from "@/application/storage/ports";
import { type DeleteMode, canDetachFile, deleteConfirmed, deleteMode, isClientFacing } from "@/domain/delivery/deliverable-admin";
import type { Actor } from "@/domain/identity/authorization";
import { Prisma } from "@/generated/prisma/client";
import { withTenant, type TenantClient } from "@/infra/db/tenant";
import { DeletionNotAuthorized, authorizeDeletion } from "@/infra/governance/deletion-store";
import { hasRegisteredCharge, projectBalances } from "./download-store";

// Entregáveis no backoffice (ADR-027). Tudo em withTenant, com o filtro por organização (e, no
// âmbito «own», pelos projectos atribuídos) explícito em cada query (CLAUDE.md regra 8), além do RLS.
// Cada alteração é condicional ao estado lido dentro da transacção e grava AuditLog na mesma
// transacção; os ficheiros tocados ganham também uma linha no seu histórico (FileAccessLog).
// FileAccessLog e AuditLog nunca se apagam: um entregável com registos de acesso nunca é apagado
// (a FK é RESTRICT), passa a PURGED (D2).

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (request: StorageRequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

const own = (actor: Actor, scope: DeliverableScope) =>
  scope === "own" ? { project: { assignments: { some: { organizationId: actor.organizationId, userId: actor.userId } } } } : {};

const rowSelect = {
  id: true, title: true, status: true, isProtected: true, projectId: true, publishedAt: true, createdAt: true, purgeAt: true,
  project: { select: { code: true, name: true, clientId: true, client: { select: { name: true } } } },
  _count: { select: { files: { where: { status: "COMPLETED", deletedAt: null, purgedAt: null } } } },
} satisfies Prisma.DeliverableSelect;

type RowData = Prisma.DeliverableGetPayload<{ select: typeof rowSelect }>;

const toRow = (d: RowData): DeliverableRow => ({
  id: d.id, title: d.title, status: d.status, isProtected: d.isProtected, projectId: d.projectId,
  projectCode: d.project.code, projectName: d.project.name, clientId: d.project.clientId, clientName: d.project.client.name,
  publishedAt: d.publishedAt, createdAt: d.createdAt, fileCount: d._count.files, purgeAt: d.purgeAt,
});

async function audit(
  tx: TenantClient, actor: Actor, entityId: string, action: string, severity: "INFO" | "WARNING" | "CRITICAL", request: StorageRequestContext,
  before: Record<string, string | number | null>, after: Record<string, string | number | null | string[]>, entityType = "Deliverable",
): Promise<void> {
  await tx.auditLog.create({
    data: { organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action, entityType, entityId, severity, before, after, ...requestFields(request) },
  });
}

/** O entregável, bloqueado e lido dentro da transacção: as alterações decidem a partir desta leitura. */
async function lockDeliverable(tx: TenantClient, actor: Actor, scope: DeliverableScope, id: string) {
  await tx.$executeRaw`SELECT 1 FROM "Deliverable" WHERE "organizationId" = ${actor.organizationId} AND id = ${id} FOR UPDATE`;
  return tx.deliverable.findFirst({
    where: { organizationId: actor.organizationId, id, ...own(actor, scope) },
    select: { id: true, title: true, status: true, publishedAt: true, projectId: true, purgeAt: true },
  });
}

/** Desfaz a transacção inteira quando uma escrita condicional não apanha a linha. */
class Conflict extends Error {}

export class PrismaDeliverableStore implements DeliverableStore {
  list(actor: Actor, scope: DeliverableScope, filters: DeliverableFilters, cursor: { createdAt: Date; id: string } | null, limit: number): Promise<DeliverableListing> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const project: Prisma.ProjectWhereInput = {
        ...(filters.clientId ? { clientId: filters.clientId } : {}),
        ...(scope === "own" ? { assignments: { some: { organizationId: org, userId: actor.userId } } } : {}),
      };
      const where: Prisma.DeliverableWhereInput = {
        organizationId: org,
        ...(Object.keys(project).length > 0 ? { project } : {}),
        // Sem filtro de estado, os eliminados não aparecem (vêem-se com estado = «Eliminado»).
        status: filters.status ?? { not: "PURGED" },
        ...(filters.projectId ? { projectId: filters.projectId } : {}),
        // Retenção vencida (ADR-028): a data passou. Os eliminados já saem pelo filtro do estado
        // (parseDeliverableQuery não junta «vencida» com «Eliminado»).
        ...(filters.retention === "due" ? { purgeAt: { lte: new Date() } } : {}),
        ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}),
      };
      const rows = await tx.deliverable.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1, select: rowSelect });
      return { rows: rows.slice(0, limit).map(toRow), hasMore: rows.length > limit };
    });
  }

  options(actor: Actor, scope: DeliverableScope): Promise<DeliverableOptions> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const projects = await tx.project.findMany({
        where: { organizationId: org, ...(scope === "own" ? { assignments: { some: { organizationId: org, userId: actor.userId } } } : {}) },
        orderBy: [{ updatedAt: "desc" }], take: 500,
        select: { id: true, code: true, name: true, clientId: true, client: { select: { name: true } } },
      });
      const clients = new Map<string, string>();
      for (const p of projects) clients.set(p.clientId, p.client.name);
      return {
        clients: [...clients].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "pt")),
        projects: projects.map((p) => ({ id: p.id, code: p.code, name: p.name, clientId: p.clientId })),
      };
    });
  }

  find(actor: Actor, scope: DeliverableScope, id: string): Promise<DeliverableDetail | null> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const d = await tx.deliverable.findFirst({
        where: { organizationId: org, id, ...own(actor, scope) },
        select: {
          ...rowSelect, description: true, accessType: true, expiresAt: true, approvedAt: true, purgedAt: true, downloadLimit: true, downloadCount: true,
          releasedAt: true, releaseReason: true,
          files: {
            where: { organizationId: org, status: "COMPLETED", purgedAt: null },
            orderBy: [{ uploadedAt: "desc" }, { id: "desc" }], take: 500,
            select: {
              id: true, fileName: true, sizeBytes: true, uploadedAt: true, deletedAt: true, scanStatus: true, scanResult: true, uploadedByClient: true,
              scanReleasedAt: true, clientShareConfirmedAt: true,
            },
          },
        },
      });
      if (!d) return null;
      const logs = await tx.fileAccessLog.count({ where: { organizationId: org, deliverableId: id } });
      return {
        ...toRow(d), description: d.description, accessType: d.accessType, expiresAt: d.expiresAt, approvedAt: d.approvedAt, purgedAt: d.purgedAt,
        downloadLimit: d.downloadLimit, downloadCount: d.downloadCount, releasedAt: d.releasedAt, releaseReason: d.releaseReason,
        hasAccessLogs: logs > 0, files: d.files,
      };
    });
  }

  finance(actor: Actor, projectId: string): Promise<DeliverableFinance> {
    return withTenant(ctx(actor), async (tx) => ({
      balances: await projectBalances(tx, projectId),
      hasRegisteredCharge: await hasRegisteredCharge(tx, actor.organizationId, projectId),
    }));
  }

  withdraw(actor: Actor, scope: DeliverableScope, id: string, request: StorageRequestContext): Promise<DeliverableChangeOutcome> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const d = await lockDeliverable(tx, actor, scope, id);
      if (!d) return "not_found";
      if (!isClientFacing(d)) return "not_allowed";
      const { count } = await tx.deliverable.updateMany({
        where: { organizationId: org, id, status: d.status, publishedAt: { not: null } },
        data: { status: "ARCHIVED" },
      });
      if (count !== 1) return "conflict";
      await audit(tx, actor, id, "deliverable.withdraw", "WARNING", request, { status: d.status }, { status: "ARCHIVED", title: d.title, projectId: d.projectId });
      return "ok";
    });
  }

  detachFile(actor: Actor, scope: DeliverableScope, id: string, fileId: string, request: StorageRequestContext): Promise<DeliverableChangeOutcome> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const d = await lockDeliverable(tx, actor, scope, id);
      if (!d) return "not_found";
      if (!canDetachFile(d)) return "not_allowed";
      const f = await tx.fileObject.findFirst({ where: { organizationId: org, id: fileId, deliverableId: id }, select: { fileName: true } });
      if (!f) return "not_found";
      const { count } = await tx.fileObject.updateMany({ where: { organizationId: org, id: fileId, deliverableId: id }, data: { deliverableId: null } });
      if (count !== 1) return "conflict";
      // Sem deliverableId no registo: o histórico é do ficheiro e não conta como acesso ao entregável.
      await tx.fileAccessLog.create({
        data: { organizationId: org, fileId, userId: actor.userId, action: "MOVED", reason: `retirado do entregável «${d.title}»`.slice(0, 200), ...requestFields(request) },
      });
      await audit(tx, actor, id, "deliverable.file.detach", "WARNING", request, { deliverableId: id }, { fileId, fileName: f.fileName, deliverableId: null });
      return "ok";
    });
  }

  setRetention(actor: Actor, scope: DeliverableScope, id: string, purgeAt: Date | null, request: StorageRequestContext): Promise<DeliverableChangeOutcome> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const d = await lockDeliverable(tx, actor, scope, id);
      if (!d) return "not_found";
      if (d.status === "PURGED") return "not_allowed";
      const { count } = await tx.deliverable.updateMany({ where: { organizationId: org, id, status: { not: "PURGED" } }, data: { purgeAt } });
      if (count !== 1) return "conflict";
      await audit(tx, actor, id, "deliverable.retention.set", "WARNING", request,
        { purgeAt: d.purgeAt?.toISOString() ?? null }, { purgeAt: purgeAt?.toISOString() ?? null, title: d.title, projectId: d.projectId });
      return "ok";
    });
  }

  /** `title` null: aprovação de um pedido (ADR-033), cujo título foi confirmado por quem pediu. */
  remove(actor: Actor, scope: DeliverableScope, id: string, title: string | null, filePurgeAt: Date, approval: DeletionApproval, request: StorageRequestContext) {
    const org = actor.organizationId;
    type Result = { outcome: "ok"; mode: DeleteMode; files: number } | { outcome: "not_found" | "not_allowed" | "conflict" | "confirmation_mismatch" };
    return withTenant(ctx(actor), async (tx): Promise<Result> => {
      const d = await lockDeliverable(tx, actor, scope, id);
      if (!d) return { outcome: "not_found" };
      if (title !== null && !deleteConfirmed(d.title, title)) return { outcome: "confirmation_mismatch" };
      const logs = await tx.fileAccessLog.count({ where: { organizationId: org, deliverableId: id } });
      const mode = deleteMode(d, logs > 0);
      if (mode === null) return { outcome: "not_allowed" };
      // ADR-033: a autorização entra antes de qualquer alteração (o trigger da eliminação confirma-a).
      const authorization = await authorizeDeletion(tx, actor, "DELIVERABLE", id, approval, request);

      // Todos os ficheiros saem do entregável (a FK é RESTRICT), seja qual for o estado do envio.
      const files = await tx.fileObject.findMany({ where: { organizationId: org, deliverableId: id }, select: { id: true, fileName: true, status: true, deletedAt: true } });
      if (mode === "purge") {
        const { count } = await tx.deliverable.updateMany({ where: { organizationId: org, id, status: d.status }, data: { status: "PURGED", purgedAt: new Date() } });
        if (count !== 1) throw new Conflict();
      }
      await tx.fileObject.updateMany({ where: { organizationId: org, deliverableId: id }, data: { deliverableId: null } });
      const deleted: string[] = [];
      for (const f of files) {
        // D2: num entregável que esteve com o cliente, os ficheiros ficam eliminados na biblioteca,
        // com 30 dias de restauro (ADR-021). Num que nunca saiu, ficam na biblioteca como estão.
        if (mode === "purge" && f.status === "COMPLETED" && f.deletedAt === null) {
          const { count } = await tx.fileObject.updateMany({ where: { organizationId: org, id: f.id, deletedAt: null }, data: { deletedAt: new Date(), purgeAt: filePurgeAt } });
          if (count === 1) {
            deleted.push(f.id);
            await tx.fileAccessLog.create({
              data: {
                organizationId: org, fileId: f.id, userId: actor.userId, action: "DELETE",
                reason: `entregável «${d.title}» eliminado; restaura-se até ${filePurgeAt.toISOString().slice(0, 10)}`.slice(0, 200), ...requestFields(request),
              },
            });
            continue;
          }
        }
        await tx.fileAccessLog.create({
          data: { organizationId: org, fileId: f.id, userId: actor.userId, action: "MOVED", reason: `entregável «${d.title}» eliminado`.slice(0, 200), ...requestFields(request) },
        });
      }
      if (mode === "hard") {
        const { count } = await tx.deliverable.deleteMany({ where: { organizationId: org, id, status: d.status, publishedAt: null } });
        if (count !== 1) throw new Conflict();
      }
      await audit(tx, actor, id, mode === "hard" ? "deliverable.delete" : "deliverable.purge", "CRITICAL", request,
        { status: d.status, publishedAt: d.publishedAt?.toISOString() ?? null },
        { title: d.title, projectId: d.projectId, mode, files: files.map((f) => f.id), deletedFiles: deleted, filePurgeAt: mode === "purge" ? filePurgeAt.toISOString() : null, authorization });
      return { outcome: "ok", mode, files: files.length };
    }).catch((error: unknown): Result => {
      if (error instanceof Conflict || error instanceof DeletionNotAuthorized) return { outcome: "conflict" };
      throw error;
    });
  }
}
