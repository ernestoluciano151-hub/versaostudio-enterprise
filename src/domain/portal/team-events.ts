import { CORE_SERVICES } from "@/domain/content/core-services";

// Eventos da Área do Cliente para a equipa (ADR-042 §4, Fase 6). Cada acção do cliente que a equipa tem de saber
// gera um evento de tipo fechado: aprovar ou pedir alterações, novo pedido, nova mensagem e download de uma entrega.
// Os destinatários lógicos são sempre os três da ADR: o Comercial (gestor de conta), o Produtor (a equipa do
// projecto) e o Centro de Comando do Titular.
//
// O evento leva identificadores, nunca o texto do cliente (descrição do pedido, mensagem, comentário): quem o
// mostrar lê o texto da tabela de origem, com as permissões da equipa. Sem Prisma, Next nem rede (CLAUDE.md regra 6).
//
// O aviso (teamEventNotice, migração 028) é outra coisa: a notificação de cada destinatário, que só ele lê (RLS).
// Leva um excerto do texto do cliente, porque a equipa ainda não tem um ecrã para os pedidos e as mensagens.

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
  /** Sem projecto: a conversa de atendimento da empresa (ADR-048 D2). */
  | { readonly type: "message.created"; readonly messageId: string; readonly projectId: string | null }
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

// ── Aviso à equipa (migração 028) ──────────────────────────────────────────────────────────────────

export type TeamNoticeKind = "CLIENT_REQUEST" | "CLIENT_MESSAGE" | "CLIENT_APPROVAL";

/** Limites da notificação na base (CHECK da migração 20261125210000). */
export const TEAM_NOTICE_LIMITS = { title: 200, body: 1000, excerpt: 600 } as const;

/** O que o servidor já sabe da acção, para escrever o aviso. Nada disto vem do browser sem passar pela validação. */
export interface TeamNoticeContext {
  readonly clientName: string;
  readonly project: { readonly code: string; readonly name: string } | null;
  /** Descrição do pedido, texto da mensagem ou comentário da resposta. */
  readonly text: string | null;
  /** Só no pedido: a data pretendida. */
  readonly desiredBy?: Date | null;
}

export interface TeamNotice {
  readonly kind: TeamNoticeKind;
  readonly title: string;
  readonly body: string | null;
  readonly entityType: TeamEventRecord["aggregateType"];
  readonly entityId: string;
}

function clipText(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

const serviceName = (key: string): string => CORE_SERVICES.find((s) => s.key === key)?.name ?? key;
const dayMonthYear = (d: Date): string => { const [y, m, day] = d.toISOString().slice(0, 10).split("-"); return `${day}/${m}/${y}`; };
const projectLabel = (p: TeamNoticeContext["project"]): string | null => (p ? clipText(`${p.code} · ${p.name}`, 120) : null);

/** O aviso de um evento, ou null quando o evento não avisa ninguém (o download de uma entrega fica só no outbox). */
export function teamEventNotice(event: TeamEvent, ctx: TeamNoticeContext): TeamNotice | null {
  const client = clipText(ctx.clientName, 80);
  const excerpt = ctx.text && ctx.text.trim() !== "" ? clipText(ctx.text, TEAM_NOTICE_LIMITS.excerpt) : null;
  const finish = (kind: TeamNoticeKind, title: string, parts: readonly (string | null)[], entityType: TeamNotice["entityType"], entityId: string): TeamNotice => {
    const body = parts.filter((p): p is string => p !== null && p !== "").join("\n");
    // Cada parte já vem cortada (o projecto a 120, o excerto a 600): o corte final é só uma protecção.
    const fitted = body.length <= TEAM_NOTICE_LIMITS.body ? body : `${body.slice(0, TEAM_NOTICE_LIMITS.body - 1)}…`;
    return { kind, title: clipText(title, TEAM_NOTICE_LIMITS.title), body: body === "" ? null : fitted, entityType, entityId };
  };
  const project = projectLabel(ctx.project);
  switch (event.type) {
    case "request.created":
      return finish("CLIENT_REQUEST", `Novo pedido: ${serviceName(event.serviceKey)} · ${client}`, [
        project ? `Projecto ${project}.` : "Serviço novo, sem projecto.",
        ctx.desiredBy ? `Para ${dayMonthYear(ctx.desiredBy)}.` : null,
        excerpt ? `«${excerpt}»` : null,
      ], "ClientServiceRequest", event.requestId);
    case "message.created":
      return finish("CLIENT_MESSAGE", `Mensagem de ${client}${ctx.project ? ` · ${clipText(ctx.project.code, 40)}` : ""}`, [
        project ? `Projecto ${project}.` : "Conversa de atendimento.",
        excerpt ? `«${excerpt}»` : null,
      ], "ClientProjectMessage", event.messageId);
    case "approval.approved":
    case "approval.changes_requested": {
      const proposal = `proposta ${event.number} (versão ${event.version})`;
      const title = event.type === "approval.approved" ? `Aprovada: ${proposal} · ${client}` : `Alterações pedidas: ${proposal} · ${client}`;
      return finish("CLIENT_APPROVAL", title, [excerpt ? `«${excerpt}»` : null], "Proposal", event.proposalId);
    }
    case "deliverable.downloaded":
      return null;
  }
}

/** Pessoas da equipa por papel, já só as activas. */
export interface TeamRoleMembers {
  readonly owners: readonly string[];
  /** Financeiro e comercial: recebe quando a empresa não tem gestor de conta. */
  readonly commercial: readonly string[];
}

/**
 * Quem recebe o aviso: o gestor de conta (sem ele, o Financeiro e comercial), a equipa do projecto e os titulares, cada pessoa
 * uma vez. Os três destinatários lógicos da ADR-042 §4.
 */
export function teamNoticeRecipients(recipients: ResolvedRecipients, roles: TeamRoleMembers): string[] {
  const sales = recipients.accountManagerUserId !== null ? [recipients.accountManagerUserId] : roles.commercial;
  return [...new Set([...sales, ...recipients.projectTeamUserIds, ...roles.owners])].sort();
}
