// Os avisos de ?feito=<chave> nos painéis (Centro de Comando, produção e negócio) (padrão da falha 20; ver _lib/done-notice.ts): decidir tira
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
  // Fase 7 (negócio).
  "conta-registada": "Conta a pagar registada. Entra no fluxo de caixa pelo vencimento.",
  "conta-paga": "Conta marcada como paga.",
  "conta-cancelada": "Conta cancelada.",
  "negocio-movido": "Etapa do negócio guardada.",
  "negocio-ganho": "Negócio marcado como ganho.",
  "negocio-perdido": "Negócio marcado como perdido.",
  "pedido-assumido": "Pedido assumido. Já está no seu pipeline.",
  "follow-up-concluido": "Follow-up concluído.",
  "ideia-criada": "Ideia guardada.",
  "peca-agendada": "Publicação agendada.",
  "publicacao-movida": "Etapa da publicação guardada.",
  "publicacao-publicada": "Publicação marcada como publicada. Pode escrever as métricas em «Métricas».",
  "publicacao-arquivada": "Publicação arquivada.",
  // ADR-039 (salários).
  "salarios-autorizados": "Salários autorizados. O gestor financeiro recebeu a tarefa de os creditar.",
  "salarios-autorizados-sem-tarefa": "Salários autorizados. Estão em «Contas a pagar»; não havia gestor financeiro activo para receber a tarefa.",
  // Fase 8 (fluxo entre painéis).
  "passado-producao": "Projecto criado em Briefing. O Produtor e o Titular foram avisados.",
  "fase-mudada": "Fase do projecto guardada.",
  "projecto-entregue": "Projecto em Entrega. O Gestor financeiro foi avisado: pronto a facturar.",
  "projecto-entregue-sem-aviso": "Projecto em Entrega. Fica em «Prontos a facturar»; não havia ninguém para avisar.",
} as const;

export const doneNotice = (raw: string | string[] | undefined) => pickNotice(PANEL_NOTICES, raw);
