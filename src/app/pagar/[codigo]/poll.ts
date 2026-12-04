// Quando voltar a perguntar o estado (ADR-046 §3). Puro, para testar sem browser: o componente só aplica.
import { PUBLIC_STATUS_POLL_SECONDS } from "@/domain/billing/payment-request";

export type PayState = "open" | "paid" | "cancelled";
export type PayReferenceState = "active" | "expired" | "none";

export interface PayStatus {
  readonly state: PayState;
  readonly referenceState: PayReferenceState;
}

/** O que a resposta pede ao ecrã: recarregar os dados, esperar e voltar a perguntar, ou parar. */
export type PollStep =
  | { readonly kind: "refresh" }
  | { readonly kind: "wait"; readonly ms: number }
  | { readonly kind: "stop" };

const POLL_MS = PUBLIC_STATUS_POLL_SECONDS * 1000;
/** Rede instável (3G) ou servidor ocupado: espera mais antes de voltar a tentar. */
const ERROR_MS = 15_000;
/** Ao fim deste tempo com a página aberta sem mudanças, pára; volta quando o separador volta a ficar visível. */
export const POLL_IDLE_LIMIT_MS = 15 * 60 * 1000;

const STATES: readonly PayState[] = ["open", "paid", "cancelled"];
const REFERENCE_STATES: readonly PayReferenceState[] = ["active", "expired", "none"];

/** Só aceita o que a rota devolve; outra coisa conta como erro (não se confia no corpo). */
export function parseStatus(body: unknown): PayStatus | null {
  if (typeof body !== "object" || body === null) return null;
  const { state, referenceState } = body as Record<string, unknown>;
  const s = STATES.find((v) => v === state);
  const r = REFERENCE_STATES.find((v) => v === referenceState);
  return s !== undefined && r !== undefined ? { state: s, referenceState: r } : null;
}

/** Segundos do Retry-After em milissegundos, entre 5 s e 5 min. Sem valor legível, 60 s. */
export function retryAfterMs(header: string | null): number {
  const seconds = Number(header);
  if (header === null || !Number.isFinite(seconds) || seconds <= 0) return 60_000;
  return Math.min(300, Math.max(PUBLIC_STATUS_POLL_SECONDS, Math.ceil(seconds))) * 1000;
}

/**
 * O passo seguinte, dada a resposta e o que a página mostra. Mudou: recarrega (o servidor volta a ler tudo). Pago
 * ou cancelado e igual ao que se mostra: pára. 404: o pedido já não existe para este código; pára.
 */
export function nextStep(shown: PayStatus, response: { readonly status: number; readonly retryAfter: string | null; readonly body: unknown }): PollStep {
  if (response.status === 404) return { kind: "stop" };
  if (response.status === 429 || response.status === 503) return { kind: "wait", ms: retryAfterMs(response.retryAfter) };
  if (response.status !== 200) return { kind: "wait", ms: ERROR_MS };
  const status = parseStatus(response.body);
  if (status === null) return { kind: "wait", ms: ERROR_MS };
  if (status.state !== shown.state || status.referenceState !== shown.referenceState) return { kind: "refresh" };
  return shown.state === "open" ? { kind: "wait", ms: POLL_MS } : { kind: "stop" };
}

export const FIRST_POLL_MS = POLL_MS;
export const NETWORK_ERROR_MS = ERROR_MS;
