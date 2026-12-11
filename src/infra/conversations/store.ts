import "server-only";
import type {
  ConversationHeader, ConversationMessageRecord, ConversationStore, InboxRecord, ServiceRequestRecord, StatusChangeOutcome, TeamActor,
} from "@/application/conversations/ports";
import type { RequestContext } from "@/application/identity/ports";
import type { ConversationFacts } from "@/domain/conversations/access";
import type { ConversationKey } from "@/domain/conversations/links";
import type { RequestStatusValue } from "@/domain/portal/service-request";
import { withTenant, type TenantClient } from "@/infra/db/tenant";

// Caixa de atendimento da equipa no Postgres (ADR-048, Etapas 1 e 2). Uma conversa é a de um projecto ou a de
// atendimento da empresa (projectId vazio, migração 030). Tudo dentro de withTenant (RLS pela organização,
// com o utilizador da sessão: a guarda da migração 029 sabe quem escreve) e com organizationId no where de cada
// consulta (CLAUDE.md regra 8).
//
// Os factos de cada conversa (gestor de conta, Financeiro e comercial, equipa do projecto) resolvem-se como nos
// avisos da P-26 (src/infra/portal/team-events.ts): só membros activos, com o utilizador por apagar. Quem decide o
// acesso é o caso de uso; a caixa só lê contagens e datas, e os textos só depois dessa decisão.

const tenantOf = (actor: TeamActor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const meta = (request: RequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

interface FactsIndex {
  forClient(clientId: string, projectId: string | null): { facts: ConversationFacts; accountManagerName: string | null };
}

/** Gestores de conta, Financeiro e comercial e equipas dos projectos, de uma vez, só com membros activos. */
async function factsIndex(tx: TenantClient, organizationId: string, clientIds: readonly string[], projectIds: readonly string[]): Promise<FactsIndex> {
  const managers = clientIds.length === 0 ? [] : await tx.clientAccountManager.findMany({
    where: { organizationId, clientId: { in: [...new Set(clientIds)] } }, select: { clientId: true, userId: true },
  });
  const assignments = projectIds.length === 0 ? [] : await tx.projectAssignment.findMany({
    where: { organizationId, projectId: { in: [...new Set(projectIds)] } }, select: { projectId: true, userId: true },
  });
  // Os membros activos da organização (com o utilizador por apagar): os gestores e as equipas têm de estar aqui.
  const members = await tx.membership.findMany({
    where: { organizationId, isActive: true, user: { deletedAt: null } },
    select: { userId: true, role: true, user: { select: { name: true } } },
  });
  const active = new Map(members.map((m) => [m.userId, m]));
  const commercial = members.filter((m) => m.role === "FINANCE_MANAGER").map((m) => m.userId).sort();
  const managerOf = new Map(managers.filter((m) => active.has(m.userId)).map((m) => [m.clientId, m.userId]));
  const teamOf = new Map<string, string[]>();
  for (const a of assignments) {
    if (!active.has(a.userId)) continue;
    teamOf.set(a.projectId, [...(teamOf.get(a.projectId) ?? []), a.userId]);
  }
  return {
    forClient(clientId, projectId) {
      const manager = managerOf.get(clientId) ?? null;
      return {
        facts: { accountManagerUserId: manager, commercialUserIds: commercial, projectTeamUserIds: projectId === null ? [] : [...new Set(teamOf.get(projectId) ?? [])].sort() },
        accountManagerName: manager === null ? null : active.get(manager)!.user.name,
      };
    },
  };
}

async function userNames(tx: TenantClient, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const users = await tx.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

interface Thread { readonly clientId: string; readonly projectId: string | null; readonly lastMessageAt: Date }

const threadKey = (clientId: string, projectId: string | null) => `${clientId}/${projectId ?? ""}`;

/** Junta a cada conversa o projecto (ou só a empresa), os factos, as mensagens por ler e quem escreveu por último. */
async function inboxRecords(tx: TenantClient, organizationId: string, threads: readonly Thread[]): Promise<InboxRecord[]> {
  if (threads.length === 0) return [];
  const projectIds = threads.flatMap((t) => (t.projectId === null ? [] : [t.projectId]));
  const clientIds = [...new Set(threads.map((t) => t.clientId))];
  const [projects, clients] = await Promise.all([
    projectIds.length === 0 ? [] : tx.project.findMany({ where: { organizationId, id: { in: projectIds } }, select: { id: true, code: true, name: true, clientId: true } }),
    tx.client.findMany({ where: { organizationId, id: { in: clientIds } }, select: { id: true, name: true } }),
  ]);
  const inThreads = { organizationId, clientId: { in: clientIds } };
  const unread = await tx.clientProjectMessage.groupBy({
    by: ["clientId", "projectId"], where: { ...inThreads, fromClient: true, readAt: null }, _count: { _all: true },
  });
  const bySide = await tx.clientProjectMessage.groupBy({
    by: ["clientId", "projectId", "fromClient"], where: inThreads, _max: { createdAt: true },
  });
  const index = await factsIndex(tx, organizationId, clientIds, projectIds);
  const project = new Map(projects.map((p) => [p.id, p]));
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const unreadOf = new Map(unread.map((u) => [threadKey(u.clientId, u.projectId), u._count._all]));
  const lastOf = (t: Thread, fromClient: boolean) =>
    bySide.find((s) => s.clientId === t.clientId && s.projectId === t.projectId && s.fromClient === fromClient)?._max.createdAt?.getTime() ?? -1;
  return threads.flatMap((t) => {
    const name = clientName.get(t.clientId);
    const p = t.projectId === null ? null : project.get(t.projectId);
    // A mensagem e o projecto têm a mesma empresa (chave estrangeira da 022); a verificação é só uma protecção.
    if (name === undefined || (t.projectId !== null && (!p || p.clientId !== t.clientId))) return [];
    const { facts, accountManagerName } = index.forClient(t.clientId, t.projectId);
    return [{
      clientId: t.clientId, clientName: name, projectId: t.projectId, projectCode: p?.code ?? null, projectName: p?.name ?? null, accountManagerName, facts,
      lastMessageAt: t.lastMessageAt, lastFromClient: lastOf(t, true) >= lastOf(t, false), unread: unreadOf.get(threadKey(t.clientId, t.projectId)) ?? 0,
    }];
  });
}

const requestSelect = {
  id: true, clientId: true, serviceKey: true, description: true, desiredBy: true, status: true, projectId: true, createdById: true,
  createdAt: true, updatedAt: true, client: { select: { name: true } }, project: { select: { code: true, name: true } }, _count: { select: { files: true } },
} as const;

export class PrismaConversationStore implements ConversationStore {
  inbox(actor: TeamActor, limit: number): Promise<InboxRecord[]> {
    return withTenant(tenantOf(actor), async (tx) => {
      const groups = await tx.clientProjectMessage.groupBy({
        by: ["clientId", "projectId"], where: { organizationId: actor.organizationId }, _max: { createdAt: true },
        orderBy: { _max: { createdAt: "desc" } }, take: limit,
      });
      const threads = groups.flatMap((g) => (g._max.createdAt ? [{ clientId: g.clientId, projectId: g.projectId, lastMessageAt: g._max.createdAt }] : []));
      return inboxRecords(tx, actor.organizationId, threads);
    });
  }

  unreadInbox(actor: TeamActor): Promise<InboxRecord[]> {
    return withTenant(tenantOf(actor), async (tx) => {
      const groups = await tx.clientProjectMessage.groupBy({
        by: ["clientId", "projectId"], where: { organizationId: actor.organizationId, fromClient: true, readAt: null }, _max: { createdAt: true },
      });
      const threads = groups.flatMap((g) => (g._max.createdAt ? [{ clientId: g.clientId, projectId: g.projectId, lastMessageAt: g._max.createdAt }] : []));
      return inboxRecords(tx, actor.organizationId, threads);
    });
  }

  conversation(actor: TeamActor, key: ConversationKey): Promise<ConversationHeader | null> {
    return withTenant(tenantOf(actor), async (tx) => {
      if (key.kind === "service") {
        const c = await tx.client.findFirst({ where: { organizationId: actor.organizationId, id: key.clientId }, select: { id: true, name: true } });
        if (!c) return null;
        const { facts, accountManagerName } = (await factsIndex(tx, actor.organizationId, [c.id], [])).forClient(c.id, null);
        return { clientId: c.id, clientName: c.name, projectId: null, projectCode: null, projectName: null, accountManagerName, facts };
      }
      const projectId = key.projectId;
      const p = await tx.project.findFirst({
        where: { organizationId: actor.organizationId, id: projectId },
        select: { id: true, code: true, name: true, clientId: true, client: { select: { name: true } } },
      });
      if (!p) return null;
      const { facts, accountManagerName } = (await factsIndex(tx, actor.organizationId, [p.clientId], [p.id])).forClient(p.clientId, p.id);
      return { clientId: p.clientId, clientName: p.client.name, projectId: p.id, projectCode: p.code, projectName: p.name, accountManagerName, facts };
    });
  }

  messages(actor: TeamActor, header: ConversationHeader, limit: number): Promise<ConversationMessageRecord[]> {
    return withTenant(tenantOf(actor), async (tx) => {
      const rows = await tx.clientProjectMessage.findMany({
        where: { organizationId: actor.organizationId, clientId: header.clientId, projectId: header.projectId },
        select: { id: true, body: true, fromClient: true, authorId: true, readAt: true, createdAt: true, requestId: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
      });
      const names = await userNames(tx, rows.map((r) => r.authorId));
      return rows.reverse().map((r) => ({ ...r, authorName: names.get(r.authorId) ?? (r.fromClient ? "Cliente" : "Equipa Versão Digital") }));
    });
  }

  postReply(actor: TeamActor, header: ConversationHeader, body: string, request: RequestContext): Promise<{ id: string }> {
    return withTenant(tenantOf(actor), async (tx) => {
      const created = await tx.clientProjectMessage.create({
        data: { organizationId: actor.organizationId, clientId: header.clientId, projectId: header.projectId, authorId: actor.userId, body },
        select: { id: true },
      });
      // O texto fica na mensagem; a auditoria regista o facto, não o conteúdo (como portal.message_posted).
      await tx.auditLog.create({
        data: {
          organizationId: actor.organizationId, actorId: actor.userId, action: "conversation.reply_posted",
          entityType: "ClientProjectMessage", entityId: created.id,
          after: { clientId: header.clientId, projectId: header.projectId, length: body.length }, ...meta(request),
        },
      });
      return created;
    });
  }

  markClientMessagesRead(actor: TeamActor, header: ConversationHeader, request: RequestContext): Promise<number> {
    return withTenant(tenantOf(actor), async (tx) => {
      // A hora da base: readAt nunca fica antes de createdAt.
      const count = await tx.$executeRaw`UPDATE "ClientProjectMessage" SET "readAt" = now()
        WHERE "organizationId" = ${actor.organizationId} AND "clientId" = ${header.clientId} AND "projectId" IS NOT DISTINCT FROM ${header.projectId}::text
          AND "fromClient" AND "readAt" IS NULL`;
      // Só quando muda algo: abrir a conversa outra vez não enche a auditoria.
      if (count > 0) {
        await tx.auditLog.create({
          data: {
            organizationId: actor.organizationId, actorId: actor.userId, action: "conversation.messages_read",
            // A conversa de atendimento não tem projecto: o registo fica na empresa.
            entityType: header.projectId === null ? "Client" : "Project", entityId: header.projectId ?? header.clientId,
            after: { clientId: header.clientId, projectId: header.projectId, count }, ...meta(request),
          },
        });
      }
      return count;
    });
  }

  messageConversation(actor: TeamActor, messageId: string): Promise<{ clientId: string; projectId: string | null } | null> {
    return withTenant(tenantOf(actor), (tx) =>
      tx.clientProjectMessage.findFirst({ where: { organizationId: actor.organizationId, id: messageId }, select: { clientId: true, projectId: true } }));
  }

  serviceRequests(actor: TeamActor, filter: { readonly status: RequestStatusValue | null; readonly conversation?: ConversationKey }, limit: number): Promise<ServiceRequestRecord[]> {
    return withTenant(tenantOf(actor), async (tx) => {
      const c = filter.conversation;
      const rows = await tx.clientServiceRequest.findMany({
        where: {
          organizationId: actor.organizationId,
          ...(filter.status ? { status: filter.status } : {}),
          ...(c?.kind === "project" ? { projectId: c.projectId } : c?.kind === "service" ? { clientId: c.clientId, projectId: null } : {}),
        },
        select: requestSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
      });
      return toRequestRecords(tx, actor.organizationId, rows);
    });
  }

  serviceRequest(actor: TeamActor, requestId: string): Promise<ServiceRequestRecord | null> {
    return withTenant(tenantOf(actor), async (tx) => {
      const row = await tx.clientServiceRequest.findFirst({ where: { organizationId: actor.organizationId, id: requestId }, select: requestSelect });
      return row ? (await toRequestRecords(tx, actor.organizationId, [row]))[0]! : null;
    });
  }

  changeRequestStatus(actor: TeamActor, requestId: string, status: RequestStatusValue, request: RequestContext): Promise<StatusChangeOutcome> {
    return withTenant(tenantOf(actor), async (tx) => {
      const before = await tx.clientServiceRequest.findFirst({
        where: { organizationId: actor.organizationId, id: requestId }, select: { status: true, clientId: true },
      });
      if (!before) return "not_found";
      if (before.status === status) return "unchanged";
      // A condição no estado anterior: dois cliques ao mesmo tempo não escrevem duas mudanças a partir do mesmo estado.
      const changed = await tx.clientServiceRequest.updateMany({
        where: { organizationId: actor.organizationId, id: requestId, status: before.status }, data: { status },
      });
      if (changed.count === 0) return "unchanged";
      await tx.auditLog.create({
        data: {
          organizationId: actor.organizationId, actorId: actor.userId, action: "service_request.status_changed",
          entityType: "ClientServiceRequest", entityId: requestId,
          before: { status: before.status }, after: { status, clientId: before.clientId }, ...meta(request),
        },
      });
      return "ok";
    });
  }
}

type RequestRow = {
  id: string; clientId: string; serviceKey: string; description: string; desiredBy: Date | null; status: RequestStatusValue; projectId: string | null;
  createdById: string; createdAt: Date; updatedAt: Date; client: { name: string }; project: { code: string; name: string } | null; _count: { files: number };
};

async function toRequestRecords(tx: TenantClient, organizationId: string, rows: readonly RequestRow[]): Promise<ServiceRequestRecord[]> {
  if (rows.length === 0) return [];
  const index = await factsIndex(tx, organizationId, rows.map((r) => r.clientId), rows.flatMap((r) => (r.projectId ? [r.projectId] : [])));
  const names = await userNames(tx, rows.map((r) => r.createdById));
  return rows.map((r) => {
    const { facts, accountManagerName } = index.forClient(r.clientId, r.projectId);
    return {
      id: r.id, clientId: r.clientId, clientName: r.client.name, serviceKey: r.serviceKey, description: r.description, desiredBy: r.desiredBy,
      status: r.status, projectId: r.projectId, projectCode: r.project?.code ?? null, projectName: r.project?.name ?? null,
      attachmentCount: r._count.files, authorName: names.get(r.createdById) ?? "Cliente", createdAt: r.createdAt, updatedAt: r.updatedAt,
      accountManagerName, facts,
    };
  });
}
