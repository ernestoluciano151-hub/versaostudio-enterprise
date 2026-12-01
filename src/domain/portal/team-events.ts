// Eventos da Área do Cliente para a equipa (ADR-036 §4, Fase 6). Cada acção do cliente que a equipa tem de saber
// gera um evento de tipo fechado: aprovar ou pedir alterações, novo pedido, nova mensagem e download de uma entrega.
// Os destinatários lógicos são sempre os três da ADR: o Comercial (gestor de conta), o Produtor (a equipa do
// projecto) e o Centro de Comando do Titular.
//
// O evento leva identificadores, nunca o texto do cliente (descrição do pedido, mensagem, comentário): quem o
// mostrar lê o texto da tabela de origem, com as permissões da equipa. Sem Prisma, Next nem rede (CLAUDE.md regra 6).

export const TEAM_EVENT_TYPES = [
  "approval.approved",
  "approval.changes_requested",
  "request.created",
  "message.created",
  "deliverable.downloaded",
] as const;

export type TeamEventType = (typeof TEAM_EVENT_TYPES)[number];

export const TEAM_RECIPIENTS = ["ACCOUNT_MANAGER", "PRODUCER", "OWNER"] as const;
export type TeamRecipient = (typeof TEAM_RECIPIENTS)[number];

export type TeamEvent =
  | {
      readonly type: "approval.approved" | "approval.changes_requested";
      readonly proposalId: string;
      readonly responseId: string;
      readonly number: string;
      readonly version: number;
      readonly hasComment: boolean;
    }
  | { readonly type: "request.created"; readonly requestId: string; readonly serviceKey: string; readonly projectId: string | null }
  | { readonly type: "message.created"; readonly messageId: string; readonly projectId: string }
  | { readonly type: "deliverable.downloaded"; readonly fileId: string; readonly deliverableId: string; readonly projectId: string };

/** Quem fez e de que empresa: vem sempre do actor no servidor, nunca do pedido. */
export interface TeamEventOrigin {
  readonly organizationId: string;
  readonly clientId: string;
  readonly actorId: string;
}

/** Pessoas concretas já conhecidas para os destinatários lógicos (o Titular é sempre o papel inteiro). */
export interface ResolvedRecipients {
  readonly accountManagerUserId: string | null;
  readonly projectTeamUserIds: readonly string[];
}

/** O que fica gravado no outbox (DomainEvent). */
export interface TeamEventRecord {
  readonly eventType: `portal.${TeamEventType}`;
  readonly aggregateType: "Proposal" | "ClientServiceRequest" | "ClientProjectMessage" | "FileObject";
  readonly aggregateId: string;
  readonly payload: {
    readonly type: TeamEventType;
    readonly clientId: string;
    readonly actorId: string;
    readonly projectId: string | null;
    readonly recipients: readonly TeamRecipient[];
    readonly accountManagerUserId: string | null;
    readonly projectTeamUserIds: readonly string[];
    readonly subject: Readonly<Record<string, string | number | boolean | null>>;
  };
}

export const isTeamEventType = (value: unknown): value is TeamEventType =>
  typeof value === "string" && (TEAM_EVENT_TYPES as readonly string[]).includes(value);

/** O projecto do evento, quando há um (as propostas não estão ligadas a projectos). */
export function teamEventProject(event: TeamEvent): string | null {
  switch (event.type) {
    case "approval.approved":
    case "approval.changes_requested":
      return null;
    case "request.created":
      return event.projectId;
    case "message.created":
    case "deliverable.downloaded":
      return event.projectId;
  }
}

function aggregateOf(event: TeamEvent): Pick<TeamEventRecord, "aggregateType" | "aggregateId"> & { subject: TeamEventRecord["payload"]["subject"] } {
  switch (event.type) {
    case "approval.approved":
    case "approval.changes_requested":
      return {
        aggregateType: "Proposal", aggregateId: event.proposalId,
        subject: { responseId: event.responseId, number: event.number, version: event.version, hasComment: event.hasComment },
      };
    case "request.created":
      return { aggregateType: "ClientServiceRequest", aggregateId: event.requestId, subject: { serviceKey: event.serviceKey } };
    case "message.created":
      return { aggregateType: "ClientProjectMessage", aggregateId: event.messageId, subject: {} };
    case "deliverable.downloaded":
      return { aggregateType: "FileObject", aggregateId: event.fileId, subject: { deliverableId: event.deliverableId } };
  }
}

/** O registo do outbox para um evento. Puro: os destinatários concretos chegam já resolvidos. */
export function teamEventRecord(event: TeamEvent, origin: TeamEventOrigin, recipients: ResolvedRecipients): TeamEventRecord {
  const { aggregateType, aggregateId, subject } = aggregateOf(event);
  return {
    eventType: `portal.${event.type}`,
    aggregateType,
    aggregateId,
    payload: {
      type: event.type,
      clientId: origin.clientId,
      actorId: origin.actorId,
      projectId: teamEventProject(event),
      recipients: TEAM_RECIPIENTS,
      accountManagerUserId: recipients.accountManagerUserId,
      projectTeamUserIds: [...new Set(recipients.projectTeamUserIds)].sort(),
      subject,
    },
  };
}
