import "server-only";
import type { DownloadStore, DownloadTarget, ReleaseStore, ReleaseView, StorageRequestContext } from "@/application/storage/ports";
import type { CurrencyBalance } from "@/domain/delivery/download-policy";
import type { Actor } from "@/domain/identity/authorization";
import { withTenant, type TenantClient } from "@/infra/db/tenant";

// Download (ST-6.2) e libertação (ST-6.3) no Postgres. Tudo em withTenant, com o filtro por
// organização e pela posse explícito em cada query (CLAUDE.md regra 8), além do RLS. O saldo vem só
// de app_project_balance (livro-razão); Project.balanceMinor e Project.financialStatus nunca são lidos.

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (request: StorageRequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

/** Estados em que um entregável está entregue ao cliente (com publishedAt preenchido). */
export const PUBLISHED: ReadonlySet<string> = new Set(["PUBLISHED", "CLIENT_REVIEW", "REVISION_REQUESTED", "APPROVED"]);

export async function projectBalances(tx: TenantClient, projectId: string): Promise<CurrencyBalance[]> {
  return tx.$queryRaw<CurrencyBalance[]>`SELECT "currency", "balanceMinor" FROM app_project_balance(${projectId})`;
}

/**
 * Pelo menos uma cobrança registada no projecto (ADR-046 D10): uma factura emitida e não anulada (factura ou
 * factura-recibo; nem pró-forma nem nota de crédito) ou um pedido de pagamento não cancelado. As facturas são
 * emitidas no VN INVOICE, por isso no site a cobrança é, na prática, o pedido de pagamento.
 */
export async function hasRegisteredCharge(tx: TenantClient, organizationId: string, projectId: string): Promise<boolean> {
  const invoices = await tx.invoice.count({
    where: { organizationId, projectId, type: { in: ["INVOICE", "RECEIPT"] }, status: { notIn: ["DRAFT", "VOID"] }, issuedAt: { not: null }, voidedAt: null },
  });
  if (invoices > 0) return true;
  const requests = await tx.paymentRequest.count({ where: { organizationId, projectId, status: { not: "CANCELLED" } } });
  return requests > 0;
}

export class PrismaDownloadStore implements DownloadStore {
  target(actor: Actor, fileId: string, scope: "all" | "own", audience: "team" | "client"): Promise<DownloadTarget | null> {
    const org = actor.organizationId;
    // Cliente: sempre pela ligação ClientUser, qualquer que seja o âmbito. Equipa «own»: projecto
    // atribuído. Equipa «all»: a organização inteira.
    // ADR-042 Fase 5: o actor do portal traz a empresa activa; com ela, só os ficheiros dessa empresa.
    const portalClientId = "clientId" in actor && typeof actor.clientId === "string" ? actor.clientId : null;
    const ownership = audience === "client"
      ? { project: { ...(portalClientId ? { clientId: portalClientId } : {}), client: { organizationId: org, users: { some: { userId: actor.userId } } } } }
      : scope === "own" ? { project: { assignments: { some: { organizationId: org, userId: actor.userId } } } } : {};
    return withTenant(ctx(actor), async (tx) => {
      const file = await tx.fileObject.findFirst({
        where: { organizationId: org, id: fileId, status: "COMPLETED", deletedAt: null, purgedAt: null, ...ownership },
        select: {
          id: true, storageKey: true, fileName: true, mimeType: true, sizeBytes: true, projectId: true, deliverableId: true, scanStatus: true,
          uploadedByClient: true, scanReleasedAt: true, clientShareConfirmedAt: true,
          deliverable: {
            select: {
              isProtected: true, status: true, publishedAt: true, accessType: true, expiresAt: true, purgedAt: true,
              downloadLimit: true, downloadCount: true, releasedAt: true,
            },
          },
        },
      });
      if (!file) return null;
      const { deliverable: d, ...rest } = file;
      if (audience === "team") return { file: rest, deliverable: null, balances: [], hasRegisteredCharge: false };
      return {
        file: rest,
        deliverable: d && {
          isProtected: d.isProtected,
          published: PUBLISHED.has(d.status) && d.publishedAt !== null,
          accessType: d.accessType,
          expiresAt: d.expiresAt,
          purged: d.purgedAt !== null || d.status === "PURGED",
          downloadLimit: d.downloadLimit,
          downloadCount: d.downloadCount,
          released: d.releasedAt !== null,
        },
        balances: await projectBalances(tx, file.projectId),
        hasRegisteredCharge: await hasRegisteredCharge(tx, org, file.projectId),
      };
    });
  }

  async countDownload(actor: Actor, deliverableId: string): Promise<boolean> {
    const updated = await withTenant(ctx(actor), (tx) => tx.$executeRaw`
      UPDATE "Deliverable" SET "downloadCount" = "downloadCount" + 1, "updatedAt" = now()
       WHERE "organizationId" = ${actor.organizationId} AND id = ${deliverableId}
         AND ("downloadLimit" IS NULL OR "downloadCount" < "downloadLimit")`);
    return updated === 1;
  }

  async logDownload(actor: Actor, target: DownloadTarget, request: StorageRequestContext): Promise<void> {
    await withTenant(ctx(actor), (tx) => tx.fileAccessLog.create({
      data: {
        organizationId: actor.organizationId, fileId: target.file.id, deliverableId: target.file.deliverableId, userId: actor.userId,
        action: "DOWNLOAD", bytesServed: target.file.sizeBytes, ...requestFields(request),
      },
    }));
  }

  async logDenied(actor: Actor, target: DownloadTarget, reason: string, request: StorageRequestContext): Promise<void> {
    await withTenant(ctx(actor), (tx) => tx.fileAccessLog.create({
      data: {
        organizationId: actor.organizationId, fileId: target.file.id, deliverableId: target.file.deliverableId, userId: actor.userId,
        action: "ACCESS_DENIED", reason: reason.slice(0, 200), ...requestFields(request),
      },
    }));
  }
}

export class PrismaReleaseStore implements ReleaseStore {
  find(actor: Actor, deliverableId: string): Promise<ReleaseView | null> {
    return withTenant(ctx(actor), async (tx) => {
      const d = await tx.deliverable.findFirst({
        where: { organizationId: actor.organizationId, id: deliverableId },
        select: { id: true, projectId: true, isProtected: true, releasedAt: true },
      });
      return d && { deliverableId: d.id, projectId: d.projectId, isProtected: d.isProtected, released: d.releasedAt !== null };
    });
  }

  setRelease(actor: Actor, deliverableId: string, release: { reason: string } | null, request: StorageRequestContext): Promise<boolean> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const changed = await tx.deliverable.updateMany({
        where: { organizationId: org, id: deliverableId, isProtected: true, status: { not: "PURGED" }, releasedAt: release ? null : { not: null } },
        data: release
          ? { releasedAt: new Date(), releasedById: actor.userId, releaseReason: release.reason }
          : { releasedAt: null, releasedById: null, releaseReason: null },
      });
      if (changed.count !== 1) return false;
      const d = await tx.deliverable.findFirstOrThrow({ where: { organizationId: org, id: deliverableId }, select: { projectId: true } });
      // O saldo no momento da decisão fica na auditoria; nada financeiro é alterado.
      const balances = (await projectBalances(tx, d.projectId)).map((b) => ({ currency: b.currency, balanceMinor: b.balanceMinor.toString() }));
      await tx.auditLog.create({
        data: {
          organizationId: org, actorId: actor.userId, actorType: "USER", severity: "CRITICAL",
          action: release ? "deliverable.release" : "deliverable.release.revoke",
          entityType: "Deliverable", entityId: deliverableId,
          after: { projectId: d.projectId, released: release !== null, ...(release ? { reason: release.reason } : {}), balances },
          ...requestFields(request),
        },
      });
      return true;
    });
  }
}
