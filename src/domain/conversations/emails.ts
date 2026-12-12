// Os e-mails de aviso das conversas (ADR-048 §3.6, D3 e D4). Puro: quando se envia e o que diz.
//
// - Ao cliente (D3): uma resposta da equipa por ler há mais de 15 minutos.
// - À equipa (D4): uma mensagem do cliente por ler há mais de 30 minutos, ao gestor de conta (sem ele, ao Financeiro
//   e comercial).
// - No máximo um e-mail por conversa, por pessoa, por hora; uma mensagem já avisada não volta a dar e-mail.
// - Só as mensagens dos últimos 7 dias contam: uma esquecida há mais tempo não dá e-mail no primeiro dia da tarefa.
// - O e-mail nunca leva o texto da mensagem: diz que há uma mensagem nova, de quem e em que conversa, com o link.
// A base repete o limite de uma hora e o «uma vez por mensagem» (migração 030, client_conversation_email_guard).

export type ConversationEmailAudience = "CLIENT" | "TEAM";

export const CONVERSATION_EMAIL_RULES = {
  /** Minutos por ler antes do e-mail, por destinatário. */
  delayMinutes: { CLIENT: 15, TEAM: 30 },
  /** Entre dois e-mails à mesma pessoa, na mesma conversa. */
  minIntervalMinutes: 60,
  /** Mensagens mais antigas não dão e-mail (igual a app_conversation_email_orgs, migração 030). */
  horizonDays: 7,
} as const;

const MINUTE = 60_000;

export interface UnreadMessage {
  readonly id: string;
  readonly createdAt: Date;
}

/** O último e-mail a esta pessoa nesta conversa. */
export interface PreviousEmail {
  readonly sentAt: Date;
  /** Quando foi escrita a mensagem desse e-mail. */
  readonly lastMessageCreatedAt: Date;
}

/**
 * A mensagem a avisar, ou `null` se não há e-mail a enviar agora. `unread` são as mensagens do outro lado ainda por
 * ler nesta conversa. Avisa-se a mais recente das que já passaram o prazo, uma vez.
 */
export function emailDue(
  audience: ConversationEmailAudience, unread: readonly UnreadMessage[], previous: PreviousEmail | null, now: Date,
): UnreadMessage | null {
  const due = now.getTime() - CONVERSATION_EMAIL_RULES.delayMinutes[audience] * MINUTE;
  const horizon = now.getTime() - CONVERSATION_EMAIL_RULES.horizonDays * 24 * 60 * MINUTE;
  const ripe = unread.filter((m) => m.createdAt.getTime() <= due && m.createdAt.getTime() > horizon);
  if (ripe.length === 0) return null;
  const newest = ripe.reduce((a, b) => (b.createdAt.getTime() > a.createdAt.getTime() || (b.createdAt.getTime() === a.createdAt.getTime() && b.id > a.id) ? b : a));
  if (previous) {
    if (now.getTime() - previous.sentAt.getTime() < CONVERSATION_EMAIL_RULES.minIntervalMinutes * MINUTE) return null;
    if (previous.lastMessageCreatedAt.getTime() >= newest.createdAt.getTime()) return null;
  }
  return newest;
}

export interface ConversationEmailContext {
  readonly recipientName: string;
  readonly clientName: string;
  /** «PRJ-0001 · Nome do projecto», ou `null` na conversa de atendimento. */
  readonly projectLabel: string | null;
  /** Quem escreveu a mensagem avisada. */
  readonly authorName: string;
  /** Quantas mensagens estão por ler nesta conversa. */
  readonly unreadCount: number;
  /** O link completo para a conversa (Área do Cliente ou backoffice). */
  readonly link: string;
}

export interface ConversationEmailContent {
  readonly subject: string;
  readonly greeting: string;
  readonly paragraphs: readonly string[];
  readonly link: string;
  readonly linkLabel: string;
  readonly signature: string;
}

const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name.trim();
const clip = (text: string, max: number): string => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
};

/** O texto do e-mail. Só nomes e o link: nunca o texto da mensagem. */
export function conversationEmailContent(audience: ConversationEmailAudience, ctx: ConversationEmailContext): ConversationEmailContent {
  const where = ctx.projectLabel === null ? "na conversa de atendimento" : `na conversa do projecto ${clip(ctx.projectLabel, 120)}`;
  const author = clip(ctx.authorName, 80);
  const client = clip(ctx.clientName, 80);
  const more = ctx.unreadCount > 1 ? ` Tem ${ctx.unreadCount} mensagens por ler nesta conversa.` : "";
  if (audience === "CLIENT") {
    return {
      subject: "Tem uma resposta da equipa Versão Digital",
      greeting: `Olá ${clip(firstName(ctx.recipientName), 60)},`,
      paragraphs: [
        `${author}, da equipa Versão Digital, respondeu-lhe ${where} da ${client}.${more}`,
        "Por segurança, a mensagem não vem neste e-mail. Leia-a e responda na Área do Cliente.",
      ],
      link: ctx.link,
      linkLabel: "Abrir a conversa",
      signature: "Versão Digital · Luanda. Recebe este aviso porque tem conta na Área do Cliente; é uma mensagem de serviço sobre o seu pedido.",
    };
  }
  return {
    subject: `Mensagem por responder: ${client}`,
    greeting: `Olá ${clip(firstName(ctx.recipientName), 60)},`,
    paragraphs: [
      `${author}, da ${client}, escreveu ${where} há mais de ${CONVERSATION_EMAIL_RULES.delayMinutes.TEAM} minutos e ninguém da equipa leu ainda.${more}`,
      "A mensagem não vem neste e-mail. Abra a conversa no backoffice para a ler e responder.",
    ],
    link: ctx.link,
    linkLabel: "Abrir no backoffice",
    signature: "VersaoStudio · aviso automático da caixa de atendimento.",
  };
}
