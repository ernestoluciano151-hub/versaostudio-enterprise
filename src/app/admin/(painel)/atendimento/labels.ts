// Textos da caixa de atendimento (ADR-048, Etapa 1). Puro, para testar sem browser. O estado vai sempre em texto; a
// cor só acompanha.
import { type ConversationKey, teamConversationHref } from "@/domain/conversations/links";
import { REQUEST_STATUS_LABELS, type RequestStatusValue } from "@/domain/portal/service-request";
import type { Tone } from "../../_components/panel/primitives";

export const INBOX_PATH = "/admin/atendimento";
export const REQUESTS_PATH = "/admin/atendimento/pedidos";

export const conversationHref = (key: ConversationKey) => teamConversationHref(key);

/** O nome da conversa: o projecto, ou «Atendimento» na conversa da empresa sem projecto. */
export const conversationLabel = (c: { readonly projectCode: string | null; readonly projectName: string | null }): string =>
  c.projectCode === null ? "Atendimento" : `${c.projectCode} · ${c.projectName ?? ""}`;
export const requestHref = (requestId: string) => `/admin/atendimento/pedidos/${encodeURIComponent(requestId)}`;

/** Os mesmos nomes que o cliente vê na Área do Cliente. */
export const REQUEST_STATUS: Readonly<Record<RequestStatusValue, { readonly label: string; readonly tone: Tone }>> = {
  RECEIVED: { label: REQUEST_STATUS_LABELS.RECEIVED, tone: "accent" },
  IN_REVIEW: { label: REQUEST_STATUS_LABELS.IN_REVIEW, tone: "warning" },
  ACCEPTED: { label: REQUEST_STATUS_LABELS.ACCEPTED, tone: "success" },
  DECLINED: { label: REQUEST_STATUS_LABELS.DECLINED, tone: "neutral" },
};

export const REQUEST_FILTERS: readonly { readonly key: RequestStatusValue | ""; readonly label: string }[] = [
  { key: "", label: "Todos" },
  { key: "RECEIVED", label: "Recebidos" },
  { key: "IN_REVIEW", label: "Em análise" },
  { key: "ACCEPTED", label: "Aceites" },
  { key: "DECLINED", label: "Não avançaram" },
];

export function requestFilterHref(key: RequestStatusValue | ""): string {
  return key === "" ? REQUESTS_PATH : `${REQUESTS_PATH}?estado=${key}`;
}

/** O filtro pedido no endereço, se for um dos conhecidos. */
export function currentRequestFilter(raw: string | string[] | undefined): RequestStatusValue | "" {
  return REQUEST_FILTERS.find((f) => f.key !== "" && f.key === raw)?.key ?? "";
}

export const TABS = [
  { href: INBOX_PATH, label: "Conversas" },
  { href: REQUESTS_PATH, label: "Pedidos de serviço" },
] as const;

/** O separador «Conversas» com o número das que esperam por resposta. */
export function inboxTabs(unread: number) {
  return TABS.map((t) => (t.href === INBOX_PATH && unread > 0 ? { ...t, count: unread } : t));
}

/** «3 conversas por ler» para o leitor de ecrã e para a descrição da página. */
export function unreadLabel(n: number): string {
  return n === 1 ? "1 conversa por ler" : `${n} conversas por ler`;
}
