// Aviso aos motores de busca que aceitam IndexNow (Bing, Yandex), ADR-030 §2.3. Chamado depois de cada
// deploy com mudanças no site (scripts/ops/indexnow-submit.ts) e, a partir da SP-5, pelo CMS depois de
// gravar uma página. Nunca lança: um aviso falhado não pode partir um deploy nem uma gravação.
import { indexNowPayload, type IndexNowPayload } from "@/domain/content/indexnow";

export interface IndexNowSender {
  send(payload: IndexNowPayload): Promise<{ readonly status: number }>;
}

export type NotifyResult =
  | { readonly ok: true; readonly status: number; readonly count: number }
  | { readonly ok: false; readonly reason: "not-configured" | "invalid" | "unreachable" }
  | { readonly ok: false; readonly reason: "rejected"; readonly status: number };

/** 200: recebido. 202: recebido, chave ainda por validar (o caso normal no primeiro envio). */
const ACCEPTED = new Set([200, 202]);

export async function notifySearchEngines(deps: { readonly key: string | undefined; readonly sender: IndexNowSender }, urls: readonly string[]): Promise<NotifyResult> {
  if (!deps.key) return { ok: false, reason: "not-configured" };
  let payload: IndexNowPayload;
  try {
    payload = indexNowPayload(deps.key, urls);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  let status: number;
  try {
    ({ status } = await deps.sender.send(payload));
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  return ACCEPTED.has(status) ? { ok: true, status, count: payload.urlList.length } : { ok: false, reason: "rejected", status };
}
