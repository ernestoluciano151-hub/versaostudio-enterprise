// Casos de uso da caixa de atendimento da equipa (ADR-048, Etapas 1 e 2). Cada um autoriza com requirePermission
// (conversation:read, conversation:reply, service_request:review) e decide o âmbito 🔒 com conversationAccess: uma
// conversa que a pessoa não pode ler dá 404, como se não existisse (rbac.md §7). A base repete a regra de quem
// responde, de quem marca como lido e de quem muda o estado (migração 029).
import type { RequestContext } from "@/application/identity/ports";
import { type ConversationAccess, NO_ACCESS, canOpenInbox, conversationAccess } from "@/domain/conversations/access";
import { type ConversationKey, conversationOf, parseConversationKey } from "@/domain/conversations/links";
import { isRequestStatus, lastSeenMessage, nextStatuses, sortInbox } from "@/domain/conversations/messages";
import { CORE_SERVICES } from "@/domain/content/core-services";
import { ForbiddenError, requirePermission } from "@/domain/identity/authorization";
import type { Permission } from "@/domain/identity/permissions";
import { validateMessageBody } from "@/domain/portal/messages";
import type { RequestStatusValue } from "@/domain/portal/service-request";
import type { ConversationDeps, ConversationHeader, InboxRecord, ServiceRequestRecord, TeamActor } from "./ports";

export { canOpenInbox };

export const INBOX_LIMIT = 200;
export const MESSAGE_LIMIT = 200;
export const REQUEST_LIMIT = 200;

export type ConversationFailure =
  | { readonly ok: false; readonly code: "forbidden"; readonly message: string }
  | { readonly ok: false; readonly code: "not_found"; readonly message: string }
  | { readonly ok: false; readonly code: "invalid_input"; readonly message: string };

export type ConversationResult<T extends object = object> = ({ readonly ok: true } & T) | ConversationFailure;

const FORBIDDEN: ConversationFailure = { ok: false, code: "forbidden", message: "Não tem permissão para esta acção." };
const NOT_FOUND: ConversationFailure = { ok: false, code: "not_found", message: "Não encontrámos esta conversa." };
const REQUEST_NOT_FOUND: ConversationFailure = { ok: false, code: "not_found", message: "Não encontrámos este pedido." };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const validId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

function allowed(actor: TeamActor, permission: Permission): boolean {
  try {
    requirePermission(actor, permission);
    return true;
  } catch (error) {
    if (error instanceof ForbiddenError) return false;
    throw error;
  }
}

const serviceName = (key: string): string => CORE_SERVICES.find((s) => s.key === key)?.name ?? key;

// ── Caixa ────────────────────────────────────────────────────────────────────────────────────────

export interface InboxItem {
  readonly key: ConversationKey;
  readonly clientName: string;
  /** `null` na conversa de atendimento da empresa. */
  readonly projectCode: string | null;
  readonly projectName: string | null;
  readonly accountManagerName: string | null;
  readonly lastMessageAt: Date;
  readonly lastFromClient: boolean;
  readonly unread: number;
  readonly canReply: boolean;
}

function inboxItem(r: InboxRecord, access: ConversationAccess): InboxItem {
  return {
    key: conversationOf(r.clientId, r.projectId), clientName: r.clientName, projectCode: r.projectCode, projectName: r.projectName,
    accountManagerName: r.accountManagerName, lastMessageAt: r.lastMessageAt, lastFromClient: r.lastFromClient, unread: r.unread,
    canReply: access.reply,
  };
}

/** As conversas que a pessoa pode ler: as que têm mensagens por ler primeiro. */
export async function listInbox(deps: ConversationDeps, actor: TeamActor): Promise<ConversationResult<{ items: InboxItem[] }>> {
  if (!allowed(actor, "conversation:read")) return FORBIDDEN;
  const rows = await deps.store.inbox(actor, INBOX_LIMIT);
  const items = rows.flatMap((r) => {
    const access = conversationAccess(actor, r.facts);
    return access.read ? [inboxItem(r, access)] : [];
  });
  return { ok: true, items: sortInbox(items) };
}

/**
 * O número do menu: as conversas com mensagens do cliente por ler em que a pessoa pode responder (o que tem de
 * fazer). O administrador que só lê vê 0. Sem a permissão, 0 sem tocar na base.
 */
export async function countUnreadConversations(deps: ConversationDeps, actor: TeamActor): Promise<number> {
  if (!canOpenInbox(actor)) return 0;
  const rows = await deps.store.unreadInbox(actor);
  return rows.filter((r) => r.unread > 0 && conversationAccess(actor, r.facts).reply).length;
}

// ── Uma conversa ─────────────────────────────────────────────────────────────────────────────────

export interface ConversationMessage {
  readonly id: string;
  readonly body: string;
  readonly fromClient: boolean;
  readonly mine: boolean;
  readonly authorName: string;
  readonly createdAt: Date;
  /** Só na última mensagem da equipa que o cliente já leu: a hora em que a leu. */
  readonly seenAt: Date | null;
  /** A mensagem que abriu um pedido de serviço: o pedido. */
  readonly requestId: string | null;
}

export interface RequestItem {
  readonly id: string;
  readonly clientName: string;
  readonly serviceName: string;
  readonly description: string;
  readonly desiredBy: Date | null;
  readonly status: RequestStatusValue;
  readonly projectId: string | null;
  readonly projectCode: string | null;
  readonly projectName: string | null;
  readonly attachmentCount: number;
  readonly authorName: string;
  readonly accountManagerName: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** Pode mudar o estado (service_request:review), e para quais. */
  readonly canReview: boolean;
  readonly nextStatuses: readonly RequestStatusValue[];
  /** A conversa do pedido (a do projecto, ou a de atendimento da empresa), se a pessoa a puder ler. */
  readonly conversation: ConversationKey | null;
}

export interface ConversationView {
  readonly key: ConversationKey;
  readonly clientName: string;
  /** `null` na conversa de atendimento da empresa. */
  readonly projectCode: string | null;
  readonly projectName: string | null;
  readonly accountManagerName: string | null;
  readonly access: ConversationAccess;
  readonly messages: readonly ConversationMessage[];
  /** Mensagens do cliente marcadas como lidas ao abrir. */
  readonly markedRead: number;
  readonly requests: readonly RequestItem[];
}

function requestItem(actor: TeamActor, r: ServiceRequestRecord): RequestItem {
  const access = conversationAccess(actor, r.facts);
  return {
    id: r.id, clientName: r.clientName, serviceName: serviceName(r.serviceKey), description: r.description, desiredBy: r.desiredBy,
    status: r.status, projectId: r.projectId, projectCode: r.projectCode, projectName: r.projectName, attachmentCount: r.attachmentCount,
    authorName: r.authorName, accountManagerName: r.accountManagerName, createdAt: r.createdAt, updatedAt: r.updatedAt,
    canReview: access.review, nextStatuses: access.review ? nextStatuses(r.status) : [],
    conversation: access.read ? conversationOf(r.clientId, r.projectId) : null,
  };
}

/** A conversa pedida: um ConversationKey já construído pela página, ou o texto «p:<id>»/«c:<id>» do formulário. */
function keyOf(raw: unknown): ConversationKey | null {
  if (typeof raw === "string") return parseConversationKey(raw);
  if (typeof raw !== "object" || raw === null) return null;
  const k = raw as Partial<Record<"kind" | "projectId" | "clientId", unknown>>;
  if (k.kind === "project" && validId(k.projectId)) return { kind: "project", projectId: k.projectId };
  if (k.kind === "service" && validId(k.clientId)) return { kind: "service", clientId: k.clientId };
  return null;
}

async function readable(deps: ConversationDeps, actor: TeamActor, raw: unknown): Promise<{ header: ConversationHeader; access: ConversationAccess } | null> {
  const key = keyOf(raw);
  if (key === null) return null;
  const header = await deps.store.conversation(actor, key);
  if (!header) return null;
  const access = conversationAccess(actor, header.facts);
  return access.read ? { header, access } : null;
}

/**
 * Abre a conversa de um projecto ou a de atendimento de uma empresa. Quem pode responder marca como lidas as mensagens do cliente (§3.3); quem só lê
 * (o administrador fora das suas conversas) não marca nada, para o «Visto» do cliente querer dizer alguma coisa.
 */
export async function openConversation(
  deps: ConversationDeps, actor: TeamActor, conversation: unknown, request: RequestContext,
): Promise<ConversationResult<{ view: ConversationView }>> {
  if (!allowed(actor, "conversation:read")) return FORBIDDEN;
  const found = await readable(deps, actor, conversation);
  if (!found) return NOT_FOUND;
  const { header, access } = found;
  const records = await deps.store.messages(actor, header, MESSAGE_LIMIT);
  const markedRead = access.reply && records.some((m) => m.fromClient && m.readAt === null)
    ? await deps.store.markClientMessagesRead(actor, header, request)
    : 0;
  const seen = lastSeenMessage(records.map((m) => ({ id: m.id, ownSide: !m.fromClient, readAt: m.readAt })));
  const key = conversationOf(header.clientId, header.projectId);
  const requests = await deps.store.serviceRequests(actor, { status: null, conversation: key }, REQUEST_LIMIT);
  return {
    ok: true,
    view: {
      key, clientName: header.clientName, projectCode: header.projectCode, projectName: header.projectName,
      accountManagerName: header.accountManagerName, access, markedRead,
      messages: records.map((m) => ({
        id: m.id, body: m.body, fromClient: m.fromClient, mine: m.authorId === actor.userId, authorName: m.authorName, createdAt: m.createdAt,
        seenAt: seen?.id === m.id ? seen.readAt : null, requestId: m.requestId,
      })),
      requests: requests.map((r) => requestItem(actor, r)),
    },
  };
}

/** Responder ao cliente. Só quem pode responder nesta conversa; a base volta a verificar. */
export async function replyToConversation(
  deps: ConversationDeps, actor: TeamActor, conversation: unknown, body: unknown, request: RequestContext,
): Promise<ConversationResult<{ id: string }>> {
  if (!allowed(actor, "conversation:reply")) return FORBIDDEN;
  const found = await readable(deps, actor, conversation);
  if (!found) return NOT_FOUND;
  if (!found.access.reply) return { ok: false, code: "forbidden", message: "Pode ler esta conversa, mas só responde o gestor de conta, a equipa do projecto ou o titular." };
  const v = validateMessageBody(typeof body === "string" ? body : "");
  if (!v.ok) return { ok: false, code: "invalid_input", message: v.error };
  const created = await deps.store.postReply(actor, found.header, v.body, request);
  return { ok: true, id: created.id };
}

/** O link do aviso da P-26 para uma mensagem: a conversa dela, se a pessoa a puder ler. */
export async function locateMessage(deps: ConversationDeps, actor: TeamActor, messageId: unknown): Promise<ConversationKey | null> {
  if (!canOpenInbox(actor) || !validId(messageId)) return null;
  const at = await deps.store.messageConversation(actor, messageId);
  if (!at) return null;
  const key = conversationOf(at.clientId, at.projectId);
  return (await readable(deps, actor, key)) ? key : null;
}

// ── Pedidos de serviço ───────────────────────────────────────────────────────────────────────────

/** Os pedidos que a pessoa pode ver (os das conversas que lê), com filtro por estado. */
export async function listServiceRequests(
  deps: ConversationDeps, actor: TeamActor, status: RequestStatusValue | null,
): Promise<ConversationResult<{ items: RequestItem[] }>> {
  if (!allowed(actor, "conversation:read")) return FORBIDDEN;
  const rows = await deps.store.serviceRequests(actor, { status }, REQUEST_LIMIT);
  return { ok: true, items: rows.filter((r) => conversationAccess(actor, r.facts).read).map((r) => requestItem(actor, r)) };
}

export async function openServiceRequest(deps: ConversationDeps, actor: TeamActor, requestId: unknown): Promise<ConversationResult<{ item: RequestItem }>> {
  if (!allowed(actor, "conversation:read")) return FORBIDDEN;
  if (!validId(requestId)) return REQUEST_NOT_FOUND;
  const r = await deps.store.serviceRequest(actor, requestId);
  if (!r || !conversationAccess(actor, r.facts).read) return REQUEST_NOT_FOUND;
  return { ok: true, item: requestItem(actor, r) };
}

/** Mudar o estado de um pedido (Recebido, Em análise, Aceite, Não avançou). AuditLog na mesma transacção. */
export async function changeServiceRequestStatus(
  deps: ConversationDeps, actor: TeamActor, requestId: unknown, status: unknown, request: RequestContext,
): Promise<ConversationResult<{ changed: boolean }>> {
  if (!allowed(actor, "service_request:review")) return FORBIDDEN;
  if (!isRequestStatus(status)) return { ok: false, code: "invalid_input", message: "Escolha um dos estados." };
  if (!validId(requestId)) return REQUEST_NOT_FOUND;
  const r = await deps.store.serviceRequest(actor, requestId);
  const access = r ? conversationAccess(actor, r.facts) : NO_ACCESS;
  if (!r || !access.read) return REQUEST_NOT_FOUND;
  if (!access.review) return { ok: false, code: "forbidden", message: "Só o titular, o administrador ou o gestor de conta desta empresa mudam o estado." };
  const outcome = await deps.store.changeRequestStatus(actor, r.id, status, request);
  if (outcome === "not_found") return REQUEST_NOT_FOUND;
  return { ok: true, changed: outcome === "ok" };
}
