// Os avisos de ?feito=<chave> nos painéis (Centro de Comando e produção) (padrão da falha 20; ver _lib/done-notice.ts): decidir tira
// o pedido da fila e o formulário, com a sua mensagem, desaparece.
import { pickNotice } from "../../../_lib/done-notice";

export const PANEL_NOTICES = {
  aprovado: "Aprovado. Quem pediu foi avisado.",
  rejeitado: "Rejeitado. Quem pediu recebeu o seu comentário.",
  "despesa-aprovada": "Despesa aprovada. Quem a submeteu foi avisado.",
  "despesa-rejeitada": "Despesa rejeitada. Quem a submeteu recebeu o seu comentário.",
  // Fase 6 (produção).
  "sessao-criada": "Folha de produção criada. A equipa foi avisada.",
  "sessao-avancada": "Estado da sessão guardado.",
  "sessao-cancelada": "Sessão cancelada. A equipa foi avisada.",
  "enviado-edicao": "Enviado para a fila de edição.",
  "edicao-criada": "Trabalho posto na fila de edição.",
  "edicao-avancada": "Estado da edição guardado.",
  "edicao-cancelada": "Edição cancelada.",
  "enviado-conteudo": "Versão aprovada enviada. O gestor de conteúdo foi avisado.",
  "enviado-conteudo-sem-gestor": "Versão aprovada marcada como enviada. Ainda não há gestor de conteúdo activo para avisar.",
  "pedido-aprovado": "Pedido aprovado. Quem pediu foi avisado.",
  "pedido-recusado": "Pedido recusado. Quem pediu recebeu o motivo.",
} as const;

export const doneNotice = (raw: string | string[] | undefined) => pickNotice(PANEL_NOTICES, raw);
