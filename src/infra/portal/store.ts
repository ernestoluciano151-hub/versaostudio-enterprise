import "server-only";
import type { RequestContext } from "@/application/identity/ports";
import type {
  AccountManagerRecord, ClientScope, DeliverableRecord, InvoiceRecord, MessageRecord, PortalStore, ProjectRecord, ProposalRecord,
  ServiceRequestRecord, ThreadRecord,
} from "@/application/portal/ports";
import type { ValidRequest } from "@/domain/portal/service-request";
import type { PostMetrics } from "@/domain/portal/social-report";
import { withTenant, type TenantClient } from "@/infra/db/tenant";

// Dados da Área do Cliente no Postgres (ADR-036 Fase 4). Tudo dentro de withTenant (RLS pela organização) e com
// organizationId E clientId no where de cada consulta (CLAUDE.md regra 8): a RLS separa organizações, o where
// separa empresas da mesma organização. Os select escolhem só as colunas que o portal mostra; nada de custos,
// saldos, notas, chaves de ficheiros nem atribuições sai daqui.

const VISIBLE_PROPOSAL = ["SENT", "VIEWED", "ACCEPTED", "REJECTED", "EXPIRED"] as const;
const VISIBLE_DELIVERABLE = ["PUBLISHED", "CLIENT_REVIEW", "REVISION_REQUESTED", "APPROVED"] as const;
const MESSAGE_PAGE = 200;

const tenantOf = (scope: ClientScope) => ({ organizationId: scope.organizationId, userId: scope.userId });
const meta = (request: RequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

/** O projecto, se for da empresa e não estiver cancelado. */
async function ownedProject(tx: TenantClient, scope: ClientScope, projectId: string): Promise<{ id: string; name: string } | null> {
  if (typeof projectId !== "string" || projectId.length === 0 || projectId.length > 64) return null;
  return tx.project.findFirst({
    where: { id: projectId, organizationId: scope.organizationId, clientId: scope.clientId, status: { not: "CANCELLED" } },
    select: { id: true, name: true },
  });
}

async function userNames(tx: TenantClient, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const users = await tx.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

const projectSelect = {
  id: true, code: true, name: true, type: true, status: true, startDate: true, targetDate: true,
  milestones: { select: { title: true, dueAt: true, completedAt: true } },
} as const;

type ProjectRow = {
  id: string; code: string; name: string; type: ProjectRecord["type"]; status: ProjectRecord["status"]; startDate: Date | null; targetDate: Date | null;
  milestones: { title: string; dueAt: Date | null; completedAt: Date | null }[];
};

function toProjectRecord(row: ProjectRow): ProjectRecord {
  const open = row.milestones
    .filter((m): m is { title: string; dueAt: Date; completedAt: null } => m.completedAt === null && m.dueAt !== null)
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  return {
    id: row.id, code: row.code, name: row.name, type: row.type, status: row.status, startDate: row.startDate, targetDate: row.targetDate,
    milestonesTotal: row.milestones.length, milestonesDone: row.milestones.filter((m) => m.completedAt !== null).length,
    nextMilestone: open[0] ? { title: open[0].title, dueAt: open[0].dueAt } : null,
  };
}

export class PrismaPortalStore implements PortalStore {
  projects(scope: ClientScope): Promise<ProjectRecord[]> {
    return withTenant(tenantOf(scope), async (tx) => {
      const rows = await tx.project.findMany({
        where: { organizationId: scope.organizationId, clientId: scope.clientId, status: { not: "CANCELLED" } },
        select: projectSelect,
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      });
      return rows.map(toProjectRecord);
    });
  }

  project(scope: ClientScope, projectId: string): Promise<ProjectRecord | null> {
    if (typeof projectId !== "string" || projectId.length === 0 || projectId.length > 64) return Promise.resolve(null);
    return withTenant(tenantOf(scope), async (tx) => {
      const row = await tx.project.findFirst({
        where: { id: projectId, organizationId: scope.organizationId, clientId: scope.clientId, status: { not: "CANCELLED" } },
        select: projectSelect,
      });
      return row ? toProjectRecord(row) : null;
    });
  }

  proposals(scope: ClientScope): Promise<ProposalRecord[]> {
    return withTenant(tenantOf(scope), async (tx) => {
      const rows = await tx.proposal.findMany({
        where: { organizationId: scope.organizationId, clientId: scope.clientId, status: { in: [...VISIBLE_PROPOSAL] } },
        select: {
          id: true, number: true, version: true, title: true, status: true, currency: true, subtotalMinor: true, taxMinor: true,
          totalMinor: true, validUntil: true, sentAt: true, respondedAt: true,
        },
        orderBy: [{ number: "asc" }, { version: "desc" }],
      });
      // Só a versão mais recente de cada proposta (as anteriores foram substituídas).
      const latest = new Map<string, (typeof rows)[number]>();
      for (const row of rows) if (!latest.has(row.number)) latest.set(row.number, row);
      return [...latest.values()]
        .map((r) => ({ ...r, status: r.status as ProposalRecord["status"] }))
        .sort((a, b) => (b.sentAt?.getTime() ?? 0) - (a.sentAt?.getTime() ?? 0));
    });
  }

  invoices(scope: ClientScope, now: Date): Promise<InvoiceRecord[]> {
    return withTenant(tenantOf(scope), async (tx) => {
      const rows = await tx.invoice.findMany({
        where: {
          organizationId: scope.organizationId, clientId: scope.clientId,
          status: { notIn: ["DRAFT", "VOID"] }, number: { not: null }, issuedAt: { not: null },
        },
        select: {
          id: true, number: true, type: true, status: true, currency: true, totalMinor: true, dueMinor: true, issuedAt: true, dueAt: true,
          paidAt: true, pdfKey: true,
          project: { select: { name: true } },
          payments: {
            where: { organizationId: scope.organizationId, status: { in: ["INITIATED", "PENDING"] }, emisReference: { isNot: null } },
            select: { emisReference: { select: { reference: true, entityCode: true, expiresAt: true } } },
            orderBy: { initiatedAt: "desc" },
            take: 1,
          },
        },
        orderBy: [{ issuedAt: "desc" }, { id: "asc" }],
      });
      return rows.map((r) => {
        const ref = r.payments[0]?.emisReference ?? null;
        return {
          id: r.id, number: r.number!, type: r.type, status: r.status, currency: r.currency, totalMinor: r.totalMinor, dueMinor: r.dueMinor,
          issuedAt: r.issuedAt!, dueAt: r.dueAt, paidAt: r.paidAt, projectName: r.project?.name ?? null, hasPdf: r.pdfKey !== null,
          paymentReference: ref && ref.expiresAt.getTime() > now.getTime() ? { entity: ref.entityCode, reference: ref.reference, expiresAt: ref.expiresAt } : null,
        };
      });
    });
  }

  deliverables(scope: ClientScope, now: Date): Promise<DeliverableRecord[]> {
    return withTenant(tenantOf(scope), async (tx) => {
      const rows = await tx.deliverable.findMany({
        where: {
          organizationId: scope.organizationId,
          project: { organizationId: scope.organizationId, clientId: scope.clientId, status: { not: "CANCELLED" } },
          status: { in: [...VISIBLE_DELIVERABLE] }, publishedAt: { not: null }, purgedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        select: {
          id: true, title: true, description: true, status: true, publishedAt: true, projectId: true,
          project: { select: { name: true } },
          // As mesmas condições do download (ADR-016, ADR-022, ADR-024, ADR-025): concluído, activo e verificado, ou
          // «não analisado» já confirmado por quem o partilhou. O download continua a decidir (posse + fecho de caixa).
          files: {
            where: {
              organizationId: scope.organizationId, clientId: scope.clientId, status: "COMPLETED",
              deletedAt: null, purgeRequestedAt: null, purgedAt: null,
              OR: [
                { scanStatus: "CLEAN" },
                { scanStatus: "NOT_SCANNED", uploadedByClient: false, clientShareConfirmedAt: { not: null } },
                { scanStatus: "NOT_SCANNED", uploadedByClient: true, scanReleasedAt: { not: null } },
              ],
            },
            select: { id: true, fileName: true, kind: true, sizeBytes: true, completedAt: true },
            orderBy: [{ fileName: "asc" }, { id: "asc" }],
          },
        },
        orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
      });
      return rows.map((r) => ({
        id: r.id, title: r.title, description: r.description, projectId: r.projectId, projectName: r.project.name,
        status: r.status as DeliverableRecord["status"], publishedAt: r.publishedAt!,
        files: r.files.map((f) => ({ id: f.id, name: f.fileName, kind: f.kind, sizeBytes: f.sizeBytes, completedAt: f.completedAt! })),
      }));
    });
  }

  serviceRequests(scope: ClientScope): Promise<ServiceRequestRecord[]> {
    return withTenant(tenantOf(scope), async (tx) => {
      const rows = await tx.clientServiceRequest.findMany({
        where: { organizationId: scope.organizationId, clientId: scope.clientId },
        select: {
          id: true, serviceKey: true, description: true, desiredBy: true, status: true, projectId: true, createdAt: true,
          project: { select: { name: true } }, _count: { select: { files: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      });
      return rows.map((r) => ({
        id: r.id, serviceKey: r.serviceKey, description: r.description, desiredBy: r.desiredBy, status: r.status,
        projectId: r.projectId, projectName: r.project?.name ?? null, attachmentCount: r._count.files, createdAt: r.createdAt,
      }));
    });
  }

  threads(scope: ClientScope): Promise<ThreadRecord[]> {
    return withTenant(tenantOf(scope), async (tx) => {
      const where = { organizationId: scope.organizationId, clientId: scope.clientId };
      const [last, unread] = await Promise.all([
        tx.clientProjectMessage.groupBy({ by: ["projectId"], where, _max: { createdAt: true } }),
        tx.clientProjectMessage.groupBy({ by: ["projectId"], where: { ...where, fromClient: false, readAt: null }, _count: { _all: true } }),
      ]);
      if (last.length === 0) return [];
      const projects = await tx.project.findMany({
        where: { id: { in: last.map((l) => l.projectId) }, organizationId: scope.organizationId, clientId: scope.clientId, status: { not: "CANCELLED" } },
        select: { id: true, name: true },
      });
      const names = new Map(projects.map((p) => [p.id, p.name]));
      const unreadBy = new Map(unread.map((u) => [u.projectId, u._count._all]));
      return last
        .filter((l) => names.has(l.projectId) && l._max.createdAt !== null)
        .map((l) => ({ projectId: l.projectId, projectName: names.get(l.projectId)!, lastMessageAt: l._max.createdAt!, unread: unreadBy.get(l.projectId) ?? 0 }))
        .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime());
    });
  }

  projectMessages(scope: ClientScope, projectId: string): Promise<MessageRecord[] | null> {
    return withTenant(tenantOf(scope), async (tx) => {
      if (!(await ownedProject(tx, scope, projectId))) return null;
      const rows = await tx.clientProjectMessage.findMany({
        where: { organizationId: scope.organizationId, clientId: scope.clientId, projectId },
        select: { id: true, body: true, fromClient: true, authorId: true, readAt: true, createdAt: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: MESSAGE_PAGE,
      });
      const names = await userNames(tx, rows.map((r) => r.authorId));
      return rows.reverse().map((r) => ({ ...r, authorName: names.get(r.authorId) ?? (r.fromClient ? "Cliente" : "Equipa Versão Digital") }));
    });
  }

  unreadMessages(scope: ClientScope): Promise<number> {
    return withTenant(tenantOf(scope), (tx) =>
      tx.clientProjectMessage.count({
        where: { organizationId: scope.organizationId, clientId: scope.clientId, fromClient: false, readAt: null, project: { status: { not: "CANCELLED" } } },
      }),
    );
  }

  accountManager(scope: ClientScope): Promise<AccountManagerRecord | null> {
    return withTenant(tenantOf(scope), async (tx) => {
      const row = await tx.clientAccountManager.findFirst({
        where: { organizationId: scope.organizationId, clientId: scope.clientId },
        select: { userId: true },
      });
      if (!row) return null;
      // O gestor tem de continuar na equipa (a guarda confirmou-o só quando foi escolhido).
      const member = await tx.membership.findFirst({
        where: { organizationId: scope.organizationId, userId: row.userId, isActive: true },
        select: { user: { select: { name: true, deletedAt: true } } },
      });
      return member && member.user.deletedAt === null ? { name: member.user.name } : null;
    });
  }

  socialPosts(scope: ClientScope, range: { start: Date; end: Date }): Promise<PostMetrics[]> {
    return withTenant(tenantOf(scope), (tx) =>
      tx.socialMediaPost.findMany({
        where: { organizationId: scope.organizationId, clientId: scope.clientId, status: "PUBLISHED", publishedAt: { gte: range.start, lt: range.end } },
        select: { platform: true, impressions: true, reach: true, engagements: true, clicks: true, shares: true, saves: true },
      }),
    );
  }

  hasSocialManagement(scope: ClientScope): Promise<boolean> {
    return withTenant(tenantOf(scope), async (tx) =>
      (await tx.socialMediaPost.findFirst({
        where: { organizationId: scope.organizationId, clientId: scope.clientId, status: "PUBLISHED" },
        select: { id: true },
      })) !== null,
    );
  }

  createServiceRequest(scope: ClientScope, input: ValidRequest, request: RequestContext): Promise<{ id: string } | null> {
    return withTenant(tenantOf(scope), async (tx) => {
      if (input.projectId !== null && !(await ownedProject(tx, scope, input.projectId))) return null;
      const created = await tx.clientServiceRequest.create({
        data: {
          organizationId: scope.organizationId, clientId: scope.clientId, projectId: input.projectId,
          serviceKey: input.serviceKey, description: input.description, desiredBy: input.desiredBy, createdById: scope.userId,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: scope.organizationId, actorId: scope.userId, action: "portal.service_request_created",
          entityType: "ClientServiceRequest", entityId: created.id,
          after: { clientId: scope.clientId, serviceKey: input.serviceKey, projectId: input.projectId, desiredBy: input.desiredBy?.toISOString().slice(0, 10) ?? null },
          ...meta(request),
        },
      });
      return created;
    });
  }

  postProjectMessage(scope: ClientScope, projectId: string, body: string, request: RequestContext): Promise<{ id: string } | null> {
    return withTenant(tenantOf(scope), async (tx) => {
      if (!(await ownedProject(tx, scope, projectId))) return null;
      const created = await tx.clientProjectMessage.create({
        data: { organizationId: scope.organizationId, clientId: scope.clientId, projectId, authorId: scope.userId, body },
        select: { id: true },
      });
      // O texto fica na mensagem; a auditoria regista o facto, não o conteúdo.
      await tx.auditLog.create({
        data: {
          organizationId: scope.organizationId, actorId: scope.userId, action: "portal.message_posted",
          entityType: "ClientProjectMessage", entityId: created.id,
          after: { clientId: scope.clientId, projectId, length: body.length }, ...meta(request),
        },
      });
      return created;
    });
  }

  markProjectMessagesRead(scope: ClientScope, projectId: string): Promise<number | null> {
    return withTenant(tenantOf(scope), async (tx) => {
      if (!(await ownedProject(tx, scope, projectId))) return null;
      // A hora da base, não a do servidor da aplicação: readAt nunca fica antes de createdAt (CHECK na migração).
      return tx.$executeRaw`UPDATE "ClientProjectMessage" SET "readAt" = now()
        WHERE "organizationId" = ${scope.organizationId} AND "clientId" = ${scope.clientId} AND "projectId" = ${projectId}
          AND NOT "fromClient" AND "readAt" IS NULL`;
    });
  }
}
