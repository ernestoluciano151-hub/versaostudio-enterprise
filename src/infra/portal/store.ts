import "server-only";
import type { RequestContext } from "@/application/identity/ports";
import type {
  AccountManagerRecord, ClientScope, CompanyUserRecord, DeliverableRecord, DocumentKind, RespondOutcome, StoredDocument, InvoiceRecord, MessageRecord, PaymentRequestRecord, PortalStore, ProjectRecord, ProposalRecord,
  ServiceRequestRecord, ThreadRecord,
} from "@/application/portal/ports";
import { CORE_SERVICES } from "@/domain/content/core-services";
import { requestMessageBody } from "@/domain/conversations/request-message";
import type { ValidResponse } from "@/domain/portal/responses";
import type { ValidRequest } from "@/domain/portal/service-request";
import { safeFileName } from "@/domain/storage/download-name";
import { awaitingPayment, type PaymentLockFacts } from "@/domain/delivery/download-policy";
import type { PostMetrics } from "@/domain/portal/social-report";
import { withTenant, type TenantClient } from "@/infra/db/tenant";
import { hasRegisteredCharge, projectBalances } from "@/infra/storage/download-store";
import { notifyTeam } from "./team-events";

// Dados da Área do Cliente no Postgres (ADR-042 Fase 4). Tudo dentro de withTenant (RLS pela organização) e com
// organizationId E clientId no where de cada consulta (CLAUDE.md regra 8): a RLS separa organizações, o where
// separa empresas da mesma organização. Os select escolhem só as colunas que o portal mostra; nada de custos,
// saldos, notas, chaves de ficheiros nem atribuições sai daqui.

const VISIBLE_PROPOSAL = ["SENT", "VIEWED", "ACCEPTED", "REJECTED", "EXPIRED"] as const;
const VISIBLE_DELIVERABLE = ["PUBLISHED", "CLIENT_REVIEW", "REVISION_REQUESTED", "APPROVED"] as const;
const MESSAGE_PAGE = 200;

/** Código do Postgres de um erro vindo do adaptador do Prisma (23505 único, 23514 guarda/CHECK). */
// O SQLSTATE da recusa. Nas violações que o Prisma reconhece (índice único → P2002), o adaptador põe-no em
// `originalCode`; nas outras (CHECK, erro levantado por um trigger), em `code` (como em deletion-store.ts).
function pgCode(error: unknown): string | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { code?: unknown; originalCode?: unknown } } } })?.meta?.driverAdapterError?.cause;
  const code = cause?.originalCode ?? cause?.code;
  return typeof code === "string" ? code : null;
}

const tenantOf = (scope: ClientScope) => ({ organizationId: scope.organizationId, userId: scope.userId });
const meta = (request: RequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

/**
 * A conversa existe para a empresa: a de atendimento (`null`) sempre; a de um projecto, se o projecto for da empresa e
 * não estiver cancelado.
 */
async function ownedConversation(tx: TenantClient, scope: ClientScope, projectId: string | null): Promise<boolean> {
  return projectId === null || (await ownedProject(tx, scope, projectId)) !== null;
}

/** As mensagens que a empresa vê: as de atendimento e as dos projectos não cancelados. */
const visibleMessages = { OR: [{ projectId: null }, { project: { status: { not: "CANCELLED" as const } } }] };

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
          totalMinor: true, validUntil: true, sentAt: true, respondedAt: true, pdfKey: true,
          portalResponse: {
            where: { organizationId: scope.organizationId, clientId: scope.clientId },
            select: { decision: true, comment: true, createdAt: true },
            take: 1,
          },
        },
        orderBy: [{ number: "asc" }, { version: "desc" }],
      });
      // Só a versão mais recente de cada proposta (as anteriores foram substituídas).
      const latest = new Map<string, (typeof rows)[number]>();
      for (const row of rows) if (!latest.has(row.number)) latest.set(row.number, row);
      return [...latest.values()]
        .map(({ pdfKey, portalResponse, ...r }): ProposalRecord => ({
          ...r, status: r.status as ProposalRecord["status"], hasPdf: pdfKey !== null, response: portalResponse[0] ?? null,
        }))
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

  paymentRequests(scope: ClientScope, limit: number): Promise<PaymentRequestRecord[]> {
    return withTenant(tenantOf(scope), async (tx) => {
      const rows = await tx.paymentRequest.findMany({
        where: { organizationId: scope.organizationId, clientId: scope.clientId, status: { in: ["OPEN", "PAID"] } },
        select: {
          id: true, description: true, amountMinor: true, currency: true, status: true, projectId: true, createdAt: true, paidAt: true,
          project: { select: { name: true, status: true } },
          payments: {
            where: { organizationId: scope.organizationId, clientId: scope.clientId },
            orderBy: [{ initiatedAt: "desc" }, { id: "desc" }], take: 1,
            select: { status: true, expiresAt: true, emisReference: { select: { entityCode: true, reference: true, expiresAt: true } } },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: limit,
      });
      return rows.map((r) => {
        const last = r.payments[0] ?? null;
        const ref = last?.emisReference ?? null;
        return {
          id: r.id, description: r.description, amountMinor: r.amountMinor, currency: r.currency, status: r.status === "PAID" ? "PAID" : "OPEN",
          // Um projecto cancelado não aparece no portal: o pedido fica, sem o nome do projecto.
          projectId: r.project && r.project.status !== "CANCELLED" ? r.projectId : null,
          projectName: r.project && r.project.status !== "CANCELLED" ? r.project.name : null,
          createdAt: r.createdAt, paidAt: r.paidAt,
          lastPayment: last === null ? null : {
            status: last.status, expiresAt: last.expiresAt,
            reference: ref === null || ref.entityCode === null ? null : { entity: ref.entityCode, reference: ref.reference, expiresAt: ref.expiresAt },
          },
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
          id: true, title: true, description: true, status: true, publishedAt: true, projectId: true, isProtected: true, releasedAt: true,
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
      // O mesmo fecho de caixa do download (ADR-046 D10), uma vez por projecto e só onde há um protegido por libertar.
      const locked = new Map<string, PaymentLockFacts>();
      for (const projectId of new Set(rows.filter((r) => r.isProtected && r.releasedAt === null).map((r) => r.projectId))) {
        locked.set(projectId, {
          isProtected: true, released: false,
          balances: await projectBalances(tx, projectId), hasRegisteredCharge: await hasRegisteredCharge(tx, scope.organizationId, projectId),
        });
      }
      return rows.map((r) => ({
        id: r.id, title: r.title, description: r.description, projectId: r.projectId, projectName: r.project.name,
        status: r.status as DeliverableRecord["status"], publishedAt: r.publishedAt!,
        awaitingPayment: r.isProtected && r.releasedAt === null && awaitingPayment(locked.get(r.projectId)!),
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
      const projectIds = last.flatMap((l) => (l.projectId === null ? [] : [l.projectId]));
      const projects = projectIds.length === 0 ? [] : await tx.project.findMany({
        where: { id: { in: projectIds }, organizationId: scope.organizationId, clientId: scope.clientId, status: { not: "CANCELLED" } },
        select: { id: true, name: true },
      });
      const names = new Map(projects.map((p) => [p.id, p.name]));
      const unreadBy = new Map(unread.map((u) => [u.projectId, u._count._all]));
      // A conversa de atendimento (projectId vazio) conta sempre; a de um projecto cancelado, não.
      return last
        .filter((l) => (l.projectId === null || names.has(l.projectId)) && l._max.createdAt !== null)
        .map((l) => ({
          projectId: l.projectId, projectName: l.projectId === null ? null : names.get(l.projectId)!,
          lastMessageAt: l._max.createdAt!, unread: unreadBy.get(l.projectId) ?? 0,
        }))
        .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime());
    });
  }

  projectMessages(scope: ClientScope, projectId: string | null): Promise<MessageRecord[] | null> {
    return withTenant(tenantOf(scope), async (tx) => {
      if (!(await ownedConversation(tx, scope, projectId))) return null;
      const rows = await tx.clientProjectMessage.findMany({
        where: { organizationId: scope.organizationId, clientId: scope.clientId, projectId },
        select: { id: true, body: true, fromClient: true, authorId: true, readAt: true, createdAt: true, requestId: true },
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
        where: { organizationId: scope.organizationId, clientId: scope.clientId, fromClient: false, readAt: null, ...visibleMessages },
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
      // ADR-048 §3.1: o pedido abre (ou continua) a conversa certa, como mensagem do cliente ligada ao pedido. Não
      // avisa outra vez: o aviso do pedido já leva o excerto e abre o pedido.
      const serviceName = CORE_SERVICES.find((s) => s.key === input.serviceKey)?.name ?? input.serviceKey;
      const message = await tx.clientProjectMessage.create({
        data: {
          organizationId: scope.organizationId, clientId: scope.clientId, projectId: input.projectId, authorId: scope.userId, requestId: created.id,
          body: requestMessageBody({ serviceName, desiredBy: input.desiredBy, description: input.description }),
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: scope.organizationId, actorId: scope.userId, action: "portal.message_posted",
          entityType: "ClientProjectMessage", entityId: message.id,
          after: { clientId: scope.clientId, projectId: input.projectId, requestId: created.id }, ...meta(request),
        },
      });
      await notifyTeam(tx, scope, { type: "request.created", requestId: created.id, serviceKey: input.serviceKey, projectId: input.projectId }, { text: input.description, desiredBy: input.desiredBy });
      return created;
    });
  }

  postProjectMessage(scope: ClientScope, projectId: string | null, body: string, request: RequestContext): Promise<{ id: string } | null> {
    return withTenant(tenantOf(scope), async (tx) => {
      if (!(await ownedConversation(tx, scope, projectId))) return null;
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
      await notifyTeam(tx, scope, { type: "message.created", messageId: created.id, projectId }, { text: body });
      return created;
    });
  }

  markProjectMessagesRead(scope: ClientScope, projectId: string | null): Promise<number | null> {
    return withTenant(tenantOf(scope), async (tx) => {
      if (!(await ownedConversation(tx, scope, projectId))) return null;
      // A hora da base, não a do servidor da aplicação: readAt nunca fica antes de createdAt (CHECK na migração).
      const count = await tx.$executeRaw`UPDATE "ClientProjectMessage" SET "readAt" = now()
        WHERE "organizationId" = ${scope.organizationId} AND "clientId" = ${scope.clientId} AND "projectId" IS NOT DISTINCT FROM ${projectId}::text
          AND NOT "fromClient" AND "readAt" IS NULL`;
      // Escrita em dados do cliente (CLAUDE.md regra 16), registada só quando muda algo: abrir a conversa outra vez
      // não enche a auditoria.
      if (count > 0) {
        await tx.auditLog.create({
          data: {
            organizationId: scope.organizationId, actorId: scope.userId, action: "portal.messages_read",
            // A conversa de atendimento não tem projecto: o registo fica na empresa.
            entityType: projectId === null ? "Client" : "Project", entityId: projectId ?? scope.clientId, after: { clientId: scope.clientId, projectId, count },
          },
        });
      }
      return count;
    });
  }

  async respondToProposal(scope: ClientScope, proposalId: string, response: ValidResponse, request: RequestContext): Promise<RespondOutcome> {
    try {
      return await withTenant(tenantOf(scope), async (tx) => {
        const p = await tx.proposal.findFirst({
          where: { id: proposalId, organizationId: scope.organizationId, clientId: scope.clientId, status: { in: [...VISIBLE_PROPOSAL] } },
          select: { id: true, number: true, version: true, status: true, validUntil: true },
        });
        if (!p) return "not_found" as const;
        const [answered, newer] = await Promise.all([
          tx.clientProposalResponse.count({ where: { organizationId: scope.organizationId, clientId: scope.clientId, proposalId: p.id } }),
          tx.proposal.count({ where: { organizationId: scope.organizationId, number: p.number, version: { gt: p.version }, status: { not: "DRAFT" } } }),
        ]);
        // A base repete estas regras (guarda da migração 023); aqui só para responder sem erro no caso normal.
        if (answered > 0 || newer > 0 || (p.status !== "SENT" && p.status !== "VIEWED") || p.validUntil.getTime() <= Date.now()) return "closed" as const;
        const created = await tx.clientProposalResponse.create({
          data: {
            organizationId: scope.organizationId, clientId: scope.clientId, proposalId: p.id, authorId: scope.userId,
            decision: response.decision === "approve" ? "APPROVED" : "CHANGES_REQUESTED", comment: response.comment,
          },
          select: { id: true },
        });
        // O comentário fica na resposta; a auditoria regista o facto e o tamanho, não o texto.
        await tx.auditLog.create({
          data: {
            organizationId: scope.organizationId, actorId: scope.userId,
            action: response.decision === "approve" ? "portal.proposal_approved" : "portal.proposal_changes_requested",
            entityType: "Proposal", entityId: p.id,
            before: { status: p.status },
            after: {
              clientId: scope.clientId, responseId: created.id, number: p.number, version: p.version,
              status: response.decision === "approve" ? "ACCEPTED" : p.status, commentLength: response.comment?.length ?? 0,
            },
            ...meta(request),
          },
        });
        await notifyTeam(tx, scope, {
          type: response.decision === "approve" ? "approval.approved" : "approval.changes_requested",
          proposalId: p.id, responseId: created.id, number: p.number, version: p.version, hasComment: response.comment !== null,
        }, { text: response.comment });
        return "ok" as const;
      });
    } catch (error) {
      // Duas respostas ao mesmo tempo, ou a proposta mudou entre a verificação e a escrita: a base recusou.
      const code = pgCode(error);
      if (code === "23505" || code === "23514") return "closed";
      throw error;
    }
  }

  document(scope: ClientScope, kind: DocumentKind, id: string): Promise<StoredDocument | null> {
    return withTenant(tenantOf(scope), async (tx) => {
      if (kind === "proposal") {
        const p = await tx.proposal.findFirst({
          where: { id, organizationId: scope.organizationId, clientId: scope.clientId, status: { in: [...VISIBLE_PROPOSAL] }, pdfKey: { not: null } },
          select: { number: true, version: true, pdfKey: true },
        });
        return p?.pdfKey ? { key: p.pdfKey, fileName: safeFileName(`Proposta ${p.number} v${p.version}.pdf`) } : null;
      }
      const i = await tx.invoice.findFirst({
        where: {
          id, organizationId: scope.organizationId, clientId: scope.clientId,
          status: { notIn: ["DRAFT", "VOID"] }, number: { not: null }, issuedAt: { not: null }, pdfKey: { not: null },
        },
        select: { number: true, pdfKey: true },
      });
      return i?.pdfKey && i.number ? { key: i.pdfKey, fileName: safeFileName(`${i.number.replace(/[\\/]/g, "-")}.pdf`) } : null;
    });
  }

  logDocumentDownload(scope: ClientScope, kind: DocumentKind, id: string, request: RequestContext): Promise<void> {
    return withTenant(tenantOf(scope), async (tx) => {
      await tx.auditLog.create({
        data: {
          organizationId: scope.organizationId, actorId: scope.userId, action: "portal.document_downloaded",
          entityType: kind === "proposal" ? "Proposal" : "Invoice", entityId: id,
          after: { clientId: scope.clientId, kind }, ...meta(request),
        },
      });
    });
  }

  recordDeliverableDownload(scope: ClientScope, fileId: string): Promise<boolean> {
    return withTenant(tenantOf(scope), async (tx) => {
      // Só um ficheiro de um entregável visível, de um projecto da empresa (o mesmo que o cliente pode descarregar).
      const file = await tx.fileObject.findFirst({
        where: {
          id: fileId, organizationId: scope.organizationId, deletedAt: null,
          project: { organizationId: scope.organizationId, clientId: scope.clientId },
          deliverable: { organizationId: scope.organizationId, status: { in: [...VISIBLE_DELIVERABLE] } },
        },
        select: { projectId: true, deliverableId: true },
      });
      if (!file?.projectId || !file.deliverableId) return false;
      await notifyTeam(tx, scope, { type: "deliverable.downloaded", fileId, deliverableId: file.deliverableId, projectId: file.projectId });
      return true;
    });
  }

  companyUsers(scope: ClientScope): Promise<CompanyUserRecord[]> {
    return withTenant(tenantOf(scope), async (tx) => {
      const rows = await tx.clientUser.findMany({
        where: { organizationId: scope.organizationId, clientId: scope.clientId, user: { deletedAt: null } },
        select: { isPrimary: true, user: { select: { id: true, name: true, email: true, twoFactorEnabled: true, lastLoginAt: true } } },
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      });
      return rows.map((r) => ({
        userId: r.user.id, name: r.user.name, email: r.user.email, isPrimary: r.isPrimary,
        twoFactorEnabled: r.user.twoFactorEnabled === true, lastLoginAt: r.user.lastLoginAt,
      }));
    });
  }
}
