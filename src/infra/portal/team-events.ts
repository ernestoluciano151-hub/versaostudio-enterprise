import "server-only";
import type { ClientScope } from "@/application/portal/ports";
import { type ResolvedRecipients, type TeamEvent, teamEventProject, teamEventRecord } from "@/domain/portal/team-events";
import type { TenantClient } from "@/infra/db/tenant";

// notifyTeam (ADR-042 §4, Fase 6): o serviço único que avisa a equipa de uma acção do cliente. Escreve no outbox
// (DomainEvent) com a transacção de quem chama: se a acção falhar, o evento não fica; se o evento falhar, a acção
// também não. Os destinatários concretos resolvem-se aqui, na hora:
//   - Comercial: o gestor de conta da empresa (ClientAccountManager), se ainda for membro activo da equipa;
//   - Produtor: a equipa atribuída ao projecto (ProjectAssignment), só membros activos;
//   - Titular: o papel inteiro (Centro de Comando), sem lista de pessoas.
//
// TODO(ADR-042 fusão): ligar a TeamNotification/TeamActivity (ActivityLog/Notification) de feature/paineis-equipa
// depois da fusão. Até lá ninguém processa estes eventos: ficam no outbox com processedAt a NULL.
export async function notifyTeam(tx: TenantClient, scope: ClientScope, event: TeamEvent): Promise<void> {
  const record = teamEventRecord(event, { organizationId: scope.organizationId, clientId: scope.clientId, actorId: scope.userId }, await recipients(tx, scope, teamEventProject(event)));
  await tx.domainEvent.create({
    data: {
      organizationId: scope.organizationId,
      eventType: record.eventType,
      aggregateType: record.aggregateType,
      aggregateId: record.aggregateId,
      payload: { ...record.payload, recipients: [...record.payload.recipients], projectTeamUserIds: [...record.payload.projectTeamUserIds] },
    },
  });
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
