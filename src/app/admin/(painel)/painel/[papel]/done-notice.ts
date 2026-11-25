// Os avisos de ?feito=<chave> no Centro de Comando (padrão da falha 20; ver _lib/done-notice.ts): decidir tira
// o pedido da fila e o formulário, com a sua mensagem, desaparece.
import { pickNotice } from "../../../_lib/done-notice";

export const PANEL_NOTICES = {
  aprovado: "Aprovado. Quem pediu foi avisado.",
  rejeitado: "Rejeitado. Quem pediu recebeu o seu comentário.",
  "despesa-aprovada": "Despesa aprovada. Quem a submeteu foi avisado.",
  "despesa-rejeitada": "Despesa rejeitada. Quem a submeteu recebeu o seu comentário.",
} as const;

export const doneNotice = (raw: string | string[] | undefined) => pickNotice(PANEL_NOTICES, raw);
