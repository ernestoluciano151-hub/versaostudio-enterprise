// As conversas com o cliente e os seus endereços (ADR-048 §3.1 e §6). Puro: a página de destino volta a decidir se a
// pessoa a pode abrir (404 se não puder).
//
// Uma conversa é a de um projecto ou a de atendimento da empresa (D2, sem projecto). Na equipa, a de projecto abre
// em /admin/atendimento/projecto/<projectId> e a de atendimento em /admin/atendimento/empresa/<clientId>. Na Área do
// Cliente, a empresa é a da sessão: /cliente/mensagens/<projectId> ou /cliente/mensagens/atendimento.

export type ConversationKey =
  | { readonly kind: "project"; readonly projectId: string }
  | { readonly kind: "service"; readonly clientId: string };

/** A conversa de uma mensagem ou de um pedido: a do projecto, ou a de atendimento da empresa. */
export function conversationOf(clientId: string, projectId: string | null): ConversationKey {
  return projectId === null ? { kind: "service", clientId } : { kind: "project", projectId };
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** «p:<projectId>» ou «c:<clientId>»: o valor escondido no formulário de resposta. */
export function conversationKeyToString(key: ConversationKey): string {
  return key.kind === "project" ? `p:${key.projectId}` : `c:${key.clientId}`;
}

export function parseConversationKey(raw: unknown): ConversationKey | null {
  if (typeof raw !== "string") return null;
  const [prefix, id, ...rest] = raw.split(":");
  if (rest.length > 0 || id === undefined || !ID.test(id)) return null;
  if (prefix === "p") return { kind: "project", projectId: id };
  if (prefix === "c") return { kind: "service", clientId: id };
  return null;
}

/** A conversa no backoffice. */
export function teamConversationHref(key: ConversationKey): string {
  return key.kind === "project"
    ? `/admin/atendimento/projecto/${encodeURIComponent(key.projectId)}`
    : `/admin/atendimento/empresa/${encodeURIComponent(key.clientId)}`;
}

/** O segmento da conversa de atendimento na Área do Cliente (um projecto nunca tem este id: os ids são cuid). */
export const CLIENT_SERVICE_CONVERSATION = "atendimento";

/** A conversa na Área do Cliente (a empresa é a da sessão). */
export function clientConversationHref(projectId: string | null): string {
  return `/cliente/mensagens/${projectId === null ? CLIENT_SERVICE_CONVERSATION : encodeURIComponent(projectId)}`;
}

/** O endereço no backoffice do registo de um aviso, ou `null` quando ainda não há ecrã para ele. */
export function noticeHref(entityType: string | null, entityId: string | null): string | null {
  if (entityId === null || entityId === "") return null;
  const id = encodeURIComponent(entityId);
  switch (entityType) {
    case "ClientServiceRequest": return `/admin/atendimento/pedidos/${id}`;
    case "ClientProjectMessage": return `/admin/atendimento/mensagem/${id}`;
    default: return null;
  }
}
