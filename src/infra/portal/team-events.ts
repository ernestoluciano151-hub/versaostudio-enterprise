import "server-only";
import type { ClientScope } from "@/application/portal/ports";
import {
  type ResolvedRecipients, type TeamEvent, type TeamRoleMembers, teamEventNotice, teamEventProject, teamEventRecord, teamNoticeRecipients,
} from "@/domain/portal/team-events";
import type { TenantClient } from "@/infra/db/tenant";

// notifyTeam (ADR-042 §4, Fase 6): o serviço único que avisa a equipa de uma acção do cliente. Escreve no outbox
// (DomainEvent) com a transacção de quem chama: se a acção falhar, o evento não fica; se o evento falhar, a acção
// também não. Os destinatários concretos resolvem-se aqui, na hora:
//   - Comercial: o gestor de conta da empresa (ClientAccountManager), se ainda for membro activo da equipa;
//   - Produtor: a equipa atribuída ao projecto (ProjectAssignment), só membros activos;
//   - Titular: o papel inteiro (Centro de Comando), sem lista de pessoas.
//
// Migração 028 (07/12): além do evento, o aviso a cada destinatário (TeamNotification), na mesma transacção, que
// aparece no painel de cada um («Trabalho») e acorda os painéis abertos (panel_change). Antes ninguém processava o
// outbox e a equipa não sabia dos pedidos. Destinatários do aviso: o gestor de conta (sem ele, o Financeiro e
// comercial), a equipa do projecto e os titulares. O download de uma entrega não avisa.
// O outbox continua igual (processedAt a NULL), para um consumidor futuro (e-mail, TeamActivity).
export interface TeamEventDetail {
  /** Descrição do pedido, texto da mensagem ou comentário, já validados. */
  readonly text?: string | null;
  readonly desiredBy?: Date | null;
}

export async function notifyTeam(tx: TenantClient, scope: ClientScope, event: TeamEvent, detail: TeamEventDetail = {}): Promise<void> {
  const projectId = teamEventProject(event);
  const resolved = await recipients(tx, scope, projectId);
  const record = teamEventRecord(event, { organizationId: scope.organizationId, clientId: scope.clientId, actorId: scope.userId }, resolved);
  await tx.domainEvent.create({
    data: {
      organizationId: scope.organizationId,
      eventType: record.eventType,
      aggregateType: record.aggregateType,
      aggregateId: record.aggregateId,
      payload: { ...record.payload, recipients: [...record.payload.recipients], projectTeamUserIds: [...record.payload.projectTeamUserIds] },
    },
  });
  await noticeTeam(tx, scope, event, resolved, projectId, detail);
}

async function noticeTeam(
  tx: TenantClient, scope: ClientScope, event: TeamEvent, resolved: ResolvedRecipients, projectId: string | null, detail: TeamEventDetail,
): Promise<void> {
  if (event.type === "deliverable.downloaded") return;
  const org = scope.organizationId;
  const [client, project, roles] = await Promise.all([
    tx.client.findFirstOrThrow({ where: { organizationId: org, id: scope.clientId }, select: { name: true } }),
    projectId === null ? Promise.resolve(null) : tx.project.findFirst({ where: { organizationId: org, id: projectId, clientId: scope.clientId }, select: { code: true, name: true } }),
    roleMembers(tx, org, resolved.accountManagerUserId === null),
  ]);
  const notice = teamEventNotice(event, { clientName: client.name, project, text: detail.text ?? null, desiredBy: detail.desiredBy ?? null });
  const to = teamNoticeRecipients(resolved, roles);
  if (notice === null || to.length === 0) return;
  await tx.teamNotification.createMany({
    data: to.map((recipientId) => ({
      organizationId: org, recipientId, actorId: scope.userId, kind: notice.kind, title: notice.title, body: notice.body,
      entityType: notice.entityType, entityId: notice.entityId,
    })),
  });
}

/** Titulares activos e, quando a empresa não tem gestor de conta, o Financeiro e comercial (o papel SALES saiu a 30/11). */
async function roleMembers(tx: TenantClient, organizationId: string, withCommercial: boolean): Promise<TeamRoleMembers> {
  const rows = await tx.membership.findMany({
    where: { organizationId, isActive: true, user: { deletedAt: null }, role: { in: withCommercial ? ["OWNER", "FINANCE_MANAGER"] : ["OWNER"] } },
    select: { userId: true, role: true },
  });
  return {
    owners: rows.filter((r) => r.role === "OWNER").map((r) => r.userId),
    commercial: rows.filter((r) => r.role !== "OWNER").map((r) => r.userId),
  };
}

async function recipients(tx: TenantClient, scope: ClientScope, projectId: string | null): Promise<ResolvedRecipients> {
  const org = scope.organizationId;
  const [manager, assigned] = await Promise.all([
    tx.clientAccountManager.findFirst({ where: { organizationId: org, clientId: scope.clientId }, select: { userId: true } }),
    projectId === null
      ? Promise.resolve([])
      : tx.projectAssignment.findMany({ where: { organizationId: org, projectId, project: { clientId: scope.clientId } }, select: { userId: true } }),
  ]);
  const candidates = [...new Set([...(manager ? [manager.userId] : []), ...assigned.map((a) => a.userId)])];
  const active = candidates.length === 0 ? new Set<string>() : new Set((await tx.membership.findMany({
    where: { organizationId: org, userId: { in: candidates }, isActive: true, user: { deletedAt: null } },
    select: { userId: true },
  })).map((m) => m.userId));
  return {
    accountManagerUserId: manager && active.has(manager.userId) ? manager.userId : null,
    projectTeamUserIds: assigned.map((a) => a.userId).filter((u) => active.has(u)),
  };
}
