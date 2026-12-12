// Portas da caixa de atendimento da equipa (ADR-048, Etapa 1). A implementação Prisma está em
// src/infra/conversations/; aqui só os contratos. Cada método recebe o actor da equipa e a implementação põe
// organizationId no where (CLAUDE.md regra 8), dentro de withTenant (RLS).
//
// A camada de dados devolve os factos de cada conversa (gestor de conta, Financeiro e comercial, equipa do projecto),
// e o caso de uso decide com conversationAccess (src/domain/conversations/access.ts) o que a pessoa vê. Os textos
// das mensagens só se lêem depois dessa decisão.
//
// Uma conversa é a de um projecto ou a de atendimento da empresa (sem projecto, ADR-048 D2, migração 030).
import type { RequestContext } from "@/application/identity/ports";
import type { ConversationFacts } from "@/domain/conversations/access";
import type { ConversationKey } from "@/domain/conversations/links";
import type { Actor } from "@/domain/identity/authorization";
import type { RequestStatusValue } from "@/domain/portal/service-request";

export type TeamActor = Pick<Actor, "userId" | "organizationId" | "role" | "grants">;

/** A empresa e o projecto de uma conversa (sem projecto: a de atendimento), com quem a acompanha. */
export interface ConversationHeader {
  readonly clientId: string;
  readonly clientName: string;
  readonly projectId: string | null;
  readonly projectCode: string | null;
  readonly projectName: string | null;
  /** Nome do gestor de conta activo, se houver. */
  readonly accountManagerName: string | null;
  readonly facts: ConversationFacts;
}

/** Uma conversa na caixa: só contagens e datas, nunca o texto. */
export interface InboxRecord extends ConversationHeader {
  readonly lastMessageAt: Date;
  /** A última mensagem é do cliente (está à espera de resposta). */
  readonly lastFromClient: boolean;
  /** Mensagens do cliente que ninguém da equipa com direito a responder leu ainda. */
  readonly unread: number;
}

export interface ConversationMessageRecord {
  readonly id: string;
  readonly body: string;
  readonly fromClient: boolean;
  readonly authorId: string;
  readonly authorName: string;
  readonly readAt: Date | null;
  readonly createdAt: Date;
  /** O pedido de serviço que abriu a mensagem (a primeira da conversa do pedido). */
  readonly requestId: string | null;
}

export interface ServiceRequestRecord {
  readonly id: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly serviceKey: string;
  readonly description: string;
  readonly desiredBy: Date | null;
  readonly status: RequestStatusValue;
  readonly projectId: string | null;
  readonly projectCode: string | null;
  readonly projectName: string | null;
  readonly attachmentCount: number;
  readonly authorName: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly accountManagerName: string | null;
  readonly facts: ConversationFacts;
}

export type StatusChangeOutcome = "ok" | "not_found" | "unchanged";

/** Dados da caixa no Postgres. As escritas gravam o AuditLog na mesma transacção (CLAUDE.md regra 16). */
export interface ConversationStore {
  /** As conversas com mensagens, as mais recentes primeiro (até `limit`). */
  inbox(actor: TeamActor, limit: number): Promise<InboxRecord[]>;
  /** Só as conversas com mensagens do cliente por ler: para o contador do menu. */
  unreadInbox(actor: TeamActor): Promise<InboxRecord[]>;
  /** A conversa de um projecto ou a de atendimento de uma empresa; `null` se o projecto ou a empresa não forem da organização. */
  conversation(actor: TeamActor, key: ConversationKey): Promise<ConversationHeader | null>;
  /** As últimas `limit` mensagens da conversa, da mais antiga para a mais recente. */
  messages(actor: TeamActor, header: ConversationHeader, limit: number): Promise<ConversationMessageRecord[]>;
  /** Escreve a resposta em nome do actor. A base volta a verificar quem pode (migração 029). */
  postReply(actor: TeamActor, header: ConversationHeader, body: string, request: RequestContext): Promise<{ readonly id: string }>;
  /** Marca como lidas as mensagens do cliente nesta conversa. Devolve quantas mudaram. */
  markClientMessagesRead(actor: TeamActor, header: ConversationHeader, request: RequestContext): Promise<number>;
  /** A conversa de uma mensagem (para o link do aviso da P-26); `null` se não for da organização. */
  messageConversation(actor: TeamActor, messageId: string): Promise<{ readonly clientId: string; readonly projectId: string | null } | null>;

  /** Os pedidos de serviço da organização, os mais recentes primeiro (até `limit`). */
  /** Com `conversation`, só os pedidos dessa conversa (os do projecto, ou os sem projecto da empresa). */
  serviceRequests(actor: TeamActor, filter: { readonly status: RequestStatusValue | null; readonly conversation?: ConversationKey }, limit: number): Promise<ServiceRequestRecord[]>;
  serviceRequest(actor: TeamActor, requestId: string): Promise<ServiceRequestRecord | null>;
  /** Muda o estado; `unchanged` se já estava nesse estado. A base volta a verificar quem pode (migração 029). */
  changeRequestStatus(actor: TeamActor, requestId: string, status: RequestStatusValue, request: RequestContext): Promise<StatusChangeOutcome>;
}

export interface ConversationDeps {
  readonly store: ConversationStore;
}
