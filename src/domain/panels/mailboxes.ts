// A caixa de cada papel da equipa (ADR-044 D7, aprovado a 01/12): o remetente sugerido quando a pessoa escreve
// a um cliente e o contacto a dar ao cliente. A lista do pedido era anterior ao ADR-040 (10 papéis); esta é a
// correspondência para os 5 papéis unificados.
import type { MailboxKey, PublicMailboxKey } from "../content/contacts";
import type { StaffRole } from "../identity/permissions";

export interface RoleMailboxes {
  /** Caixas de onde a pessoa escreve, a principal primeiro. */
  readonly senders: readonly MailboxKey[];
  /** A caixa a dar ao cliente. Nunca a da direcção. */
  readonly clientFacing: PublicMailboxKey;
}

export const ROLE_MAILBOXES: Readonly<Record<StaffRole, RoleMailboxes>> = {
  OWNER: { senders: ["direccao"], clientFacing: "geral" },
  ADMIN: { senders: ["operacoes", "suporte"], clientFacing: "operacoes" },
  FINANCE_MANAGER: { senders: ["financas", "comercial"], clientFacing: "financas" },
  PRODUCER: { senders: ["video", "studio", "operacoes"], clientFacing: "video" },
  CONTENT_MANAGER: { senders: ["fotografia", "marketing", "geral"], clientFacing: "fotografia" },
};

/**
 * As caixas a mostrar no painel de um papel. A da direcção só aparece ao próprio Titular: quem vê o painel de
 * outra pessoa (supervisão) nunca a recebe, e o Titular fica com a caixa que se dá ao cliente.
 */
export function panelMailboxes(role: StaffRole, viewer: { readonly own: boolean }): RoleMailboxes {
  const entry = ROLE_MAILBOXES[role];
  if (viewer.own) return entry;
  const senders = entry.senders.filter((key) => key !== "direccao");
  return { senders: senders.length > 0 ? senders : [entry.clientFacing], clientFacing: entry.clientFacing };
}
