// Os e-mails de aviso das conversas (ADR-048 §3.6, D3 e D4). Corre pela tarefa periódica (deploy/conversation-notify.sh,
// de 5 em 5 minutos, uma de cada vez). Para cada conversa com mensagens por ler, decide com emailDue (domínio) quem
// recebe um e-mail agora, envia-o e grava-o. A base repete o limite de uma hora e o «uma vez por mensagem»
// (migração 030): um segundo e-mail recusado lá conta como «recusado», nunca como enviado.
//
// Envia primeiro e grava depois: se o Resend falhar, nada fica gravado e a execução seguinte tenta de novo, sem passar
// o limite (o limite conta a partir do último e-mail gravado). O resumo tem só contagens; nunca endereços nem textos.
import { type ConversationEmailAudience, type ConversationEmailContent, type PreviousEmail, conversationEmailContent, emailDue } from "@/domain/conversations/emails";

export interface PendingRecipient {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  /** O último e-mail a esta pessoa nesta conversa, se houver. */
  readonly previous: PreviousEmail | null;
}

export interface PendingMessage {
  readonly id: string;
  readonly createdAt: Date;
  readonly authorName: string;
}

/** Uma conversa com mensagens de um lado por ler, e quem do outro lado recebe o aviso. */
export interface PendingConversation {
  readonly organizationId: string;
  readonly clientId: string;
  readonly clientName: string;
  /** `null` na conversa de atendimento. */
  readonly projectId: string | null;
  readonly projectLabel: string | null;
  readonly audience: ConversationEmailAudience;
  readonly unread: readonly PendingMessage[];
  readonly recipients: readonly PendingRecipient[];
  /** O link completo para a conversa, do lado de quem recebe. */
  readonly link: string;
}

export interface SentEmail {
  readonly organizationId: string;
  readonly clientId: string;
  readonly projectId: string | null;
  readonly recipientId: string;
  readonly audience: ConversationEmailAudience;
  readonly lastMessageId: string;
}

export interface ConversationEmailStore {
  /** As organizações com mensagens por ler há mais de 15 minutos (app_conversation_email_orgs). */
  organizations(): Promise<readonly string[]>;
  /** As conversas com mensagens por ler nesta organização, com os destinatários de cada uma. */
  pending(organizationId: string, now: Date): Promise<readonly PendingConversation[]>;
  /** Grava o e-mail enviado. `refused` = a base recusou-o (limite de uma hora ou mensagem já avisada). */
  record(email: SentEmail): Promise<"ok" | "refused">;
}

export interface ConversationMailer {
  /** Sem chave nem remetente do e-mail, nada se envia e nada se grava. */
  readonly configured: boolean;
  send(to: string, content: ConversationEmailContent): Promise<void>;
}

export interface ConversationNotifyDeps {
  readonly store: ConversationEmailStore;
  readonly mailer: ConversationMailer;
  readonly clock: { now(): Date };
}

export interface ConversationNotifySummary {
  readonly conversations: number;
  readonly sent: number;
  /** Por enviar porque o e-mail não está configurado. */
  readonly waiting: number;
  readonly failed: number;
  readonly refused: number;
  readonly errors: number;
}

export async function notifyUnreadConversations(deps: ConversationNotifyDeps): Promise<ConversationNotifySummary> {
  const now = deps.clock.now();
  const totals = { conversations: 0, sent: 0, waiting: 0, failed: 0, refused: 0, errors: 0 };
  for (const organizationId of await deps.store.organizations()) {
    let pending: readonly PendingConversation[];
    try {
      pending = await deps.store.pending(organizationId, now);
    } catch {
      totals.errors++;
      continue;
    }
    for (const c of pending) {
      totals.conversations++;
      for (const r of c.recipients) {
        const due = emailDue(c.audience, c.unread, r.previous, now);
        if (due === null) continue;
        if (!deps.mailer.configured) {
          totals.waiting++;
          continue;
        }
        const message = c.unread.find((m) => m.id === due.id)!;
        const content = conversationEmailContent(c.audience, {
          recipientName: r.name, clientName: c.clientName, projectLabel: c.projectLabel, authorName: message.authorName,
          unreadCount: c.unread.length, link: c.link,
        });
        try {
          await deps.mailer.send(r.email, content);
        } catch {
          totals.failed++;
          continue;
        }
        try {
          const outcome = await deps.store.record({
            organizationId: c.organizationId, clientId: c.clientId, projectId: c.projectId, recipientId: r.userId, audience: c.audience, lastMessageId: due.id,
          });
          if (outcome === "ok") totals.sent++;
          else totals.refused++;
        } catch {
          totals.errors++;
        }
      }
    }
  }
  return totals;
}
