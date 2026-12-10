// Quem lê, quem responde e quem muda o estado de um pedido numa conversa com o cliente (ADR-048 §3.2 e §4). Puro:
// os factos (gestor de conta, Financeiro e comercial, equipa do projecto) chegam já resolvidos pela camada de dados,
// só com membros activos. A base repete a mesma regra (migração 029, conversation_can_reply e
// service_request_can_review): quem passar à frente da aplicação é recusado lá.
//
// É a regra dos avisos da P-26 (teamNoticeRecipients): quem recebe o aviso consegue abrir e responder.
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import type { Permission } from "@/domain/identity/permissions";

export interface ConversationFacts {
  /** O gestor de conta da empresa, se ainda for membro activo; `null` sem gestor. */
  readonly accountManagerUserId: string | null;
  /** Membros activos do Financeiro e comercial: contam como gestor de conta quando a empresa não tem um. */
  readonly commercialUserIds: readonly string[];
  /** A equipa activa do projecto (ProjectAssignment). Vazia na conversa de atendimento e nos pedidos sem projecto. */
  readonly projectTeamUserIds: readonly string[];
}

export interface ConversationAccess {
  /** Abrir a conversa (e vê-la na caixa). */
  readonly read: boolean;
  /** Responder e marcar como lidas as mensagens do cliente. Ler sem poder responder não marca nada (§3.3). */
  readonly reply: boolean;
  /** Mudar o estado dos pedidos desta empresa (service_request:review). */
  readonly review: boolean;
}

export const NO_ACCESS: ConversationAccess = { read: false, reply: false, review: false };

/** O gestor de conta da empresa ou, sem ele, o Financeiro e comercial. */
export function salesUsers(facts: ConversationFacts): readonly string[] {
  return facts.accountManagerUserId !== null ? [facts.accountManagerUserId] : facts.commercialUserIds;
}

/** As pessoas a quem a conversa está atribuída: o 🔒 de conversation:read e conversation:reply. */
export function assignedUsers(facts: ConversationFacts): ReadonlySet<string> {
  return new Set([...salesUsers(facts), ...facts.projectTeamUserIds]);
}

type ActorLike = Pick<Actor, "userId" | "role" | "grants">;

function allowed(actor: ActorLike, permission: Permission, owns: boolean): boolean {
  const scope = scopeOf(actor, permission);
  return scope === "all" || (scope === "own" && owns);
}

/** O que esta pessoa pode fazer nesta conversa. O titular tudo; o administrador lê e muda estados, e só responde onde estiver atribuído. */
export function conversationAccess(actor: ActorLike, facts: ConversationFacts): ConversationAccess {
  const assigned = assignedUsers(facts).has(actor.userId);
  const sales = salesUsers(facts).includes(actor.userId);
  const read = allowed(actor, "conversation:read", assigned);
  return {
    read,
    // Responder pressupõe ler: uma concessão pontual de conversation:reply sozinha não abre conversas.
    reply: read && allowed(actor, "conversation:reply", assigned),
    review: allowed(actor, "service_request:review", sales),
  };
}

/** Pode abrir a caixa de atendimento (as conversas que vê decidem-se uma a uma). */
export function canOpenInbox(actor: Pick<Actor, "role" | "grants">): boolean {
  return scopeOf(actor, "conversation:read") !== null;
}
