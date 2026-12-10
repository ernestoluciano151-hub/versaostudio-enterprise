// Regras puras da conversa com o cliente (ADR-048 §3.3 e §6): o «Visto», a ordem da caixa e os estados de um pedido.
// Sem Prisma, Next nem rede (CLAUDE.md regra 6).
import { formatDateTime, formatShortDate } from "@/domain/portal/format";
import type { RequestStatusValue } from "@/domain/portal/service-request";

export interface SeenCandidate {
  readonly id: string;
  /** A mensagem é deste lado da conversa (as do cliente, para o cliente; as da equipa, para a equipa). */
  readonly ownSide: boolean;
  readonly readAt: Date | null;
}

/**
 * A mensagem por baixo da qual aparece «Visto»: a última deste lado já lida pelo outro lado. Uma só, como nas
 * aplicações de mensagens, para a conversa não se encher de «Visto».
 */
export function lastSeenMessage(messages: readonly SeenCandidate[]): { readonly id: string; readonly readAt: Date } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.ownSide && m.readAt !== null) return { id: m.id, readAt: m.readAt };
  }
  return null;
}

/** «Visto às 14:32» no próprio dia de Luanda; «Visto a 09/12/26 às 14:32» noutro dia. */
export function seenLabel(readAt: Date, now: Date): string {
  const time = formatDateTime(readAt).slice(-5);
  return formatShortDate(readAt) === formatShortDate(now) ? `Visto às ${time}` : `Visto a ${formatShortDate(readAt)} às ${time}`;
}

export interface InboxOrderItem {
  readonly unread: number;
  readonly lastMessageAt: Date;
}

/** A caixa: primeiro as conversas com mensagens por ler, depois o último movimento, o mais recente primeiro. */
export function sortInbox<T extends InboxOrderItem>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || b.lastMessageAt.getTime() - a.lastMessageAt.getTime());
}

export const REVIEW_STATUSES: readonly RequestStatusValue[] = ["RECEIVED", "IN_REVIEW", "ACCEPTED", "DECLINED"];

export function isRequestStatus(value: unknown): value is RequestStatusValue {
  return typeof value === "string" && (REVIEW_STATUSES as readonly string[]).includes(value);
}

/**
 * Os estados para onde um pedido pode passar. Qualquer outro dos quatro: o titular pode reabrir um pedido que não
 * avançou, e cada mudança fica no AuditLog.
 */
export function nextStatuses(current: RequestStatusValue): RequestStatusValue[] {
  return REVIEW_STATUSES.filter((s) => s !== current);
}
