// Para onde leva o aviso de uma acção do cliente (P-26, ADR-048 §6): o pedido ou a conversa da mensagem. Puro: a
// página de destino volta a decidir se a pessoa a pode abrir (404 se não puder).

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
