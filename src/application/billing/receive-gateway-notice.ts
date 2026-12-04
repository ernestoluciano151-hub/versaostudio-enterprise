// O aviso do gateway (webhook da AppyPay; ADR-046 §3 e proposta §7). É só um gatilho: diz «olha para este
// pagamento» e mais nada. O aviso não vem assinado, por isso nada do que traz muda um estado: o identificador
// serve para encontrar o pagamento, e quem decide é a consulta ao gateway feita pelo verificador (CLAUDE.md,
// regra 3). O que protege a rota é o cabeçalho secreto combinado no portal, o limite de pedidos e o tamanho.
//
// Ordem: limite por endereço → cabeçalho secreto → tamanho → forma → é nosso? → pagamento conhecido? → guardar →
// verificar. Sem o cabeçalho certo o corpo nem chega a ser lido e nada fica guardado.
import { createHash } from "node:crypto";
import { z } from "zod";
import { isSiteMerchantRef } from "@/domain/billing/merchant-ref";
import type { NoticeDeps } from "./ports";
import { verifyPayment, type VerifyResult } from "./verify-payment";

/** O nome do cabeçalho que se escreve no portal do gateway, ao lado do valor que o configure-payments.sh mostra. */
export const GATEWAY_NOTICE_HEADER = "x-webhook-secret";
/** Um aviso verdadeiro tem poucas centenas de bytes. */
export const NOTICE_MAX_BYTES = 16 * 1024;
export const NOTICE_RATE_LIMIT = { max: 120, windowSeconds: 60 } as const;

const noticeSchema = z.looseObject({ merchantTransactionId: z.string().min(1).max(64) });

export interface IncomingNotice {
  /** O valor do cabeçalho secreto, como veio. */
  readonly secret: string | null;
  readonly ip: string | null;
  /** Lê o corpo. Só é chamado depois do limite e do cabeçalho. */
  readonly body: () => Promise<string>;
}

export type NoticeResult =
  | { readonly outcome: "limited"; readonly retryAfterSeconds: number }
  /** Sem o cabeçalho secreto certo. Nada foi lido nem guardado. */
  | { readonly outcome: "refused" }
  | { readonly outcome: "too_large" }
  | { readonly outcome: "invalid" }
  /** Identificador de outro sistema da mesma aplicação do EasyPay (D9), ou um pagamento que o site não tem. */
  | { readonly outcome: "ignored"; readonly reason: "other_system" | "unknown_payment" }
  /** Um aviso igual já tinha sido tratado até ao fim. */
  | { readonly outcome: "repeated" }
  /** Guardado e entregue ao verificador. `verification` diz como a consulta ao gateway acabou. */
  | { readonly outcome: "received"; readonly verification: VerifyResult["outcome"] };

/** O que a rota responde. Depois de aceite, é sempre 200: o gateway não tem de repetir o que a tarefa periódica resolve. */
export function noticeHttpStatus(result: NoticeResult): 200 | 400 | 401 | 413 | 429 {
  switch (result.outcome) {
    case "limited": return 429;
    case "refused": return 401;
    case "too_large": return 413;
    case "invalid": return 400;
    case "ignored":
    case "repeated":
    case "received": return 200;
  }
}

function parseNotice(body: string): { readonly merchantRef: string; readonly payload: Readonly<Record<string, unknown>> } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  const parsed = noticeSchema.safeParse(raw);
  return parsed.success ? { merchantRef: parsed.data.merchantTransactionId, payload: parsed.data } : null;
}

export async function receiveGatewayNotice(deps: NoticeDeps, incoming: IncomingNotice): Promise<NoticeResult> {
  const hit = await deps.limiter.hit(`payments:notice:${incoming.ip ?? "unknown"}`, NOTICE_RATE_LIMIT.max, NOTICE_RATE_LIMIT.windowSeconds);
  if (!hit.allowed) return { outcome: "limited", retryAfterSeconds: hit.retryAfterSeconds };
  if (incoming.secret === null || !deps.secret.matches(incoming.secret)) return { outcome: "refused" };

  const body = await incoming.body();
  if (new TextEncoder().encode(body).length > NOTICE_MAX_BYTES) return { outcome: "too_large" };
  const notice = parseNotice(body);
  if (notice === null) return { outcome: "invalid" };
  if (!isSiteMerchantRef(notice.merchantRef)) return { outcome: "ignored", reason: "other_system" };
  const payment = await deps.store.findWatch({ merchantRef: notice.merchantRef });
  if (payment === null) return { outcome: "ignored", reason: "unknown_payment" };

  const eventId = createHash("sha256").update(body, "utf8").digest("hex");
  const receipt = await deps.notices.record(payment, { eventId, payload: notice.payload, sourceIp: incoming.ip });
  // Um aviso repetido que ficou por verificar (o gateway não respondeu) volta a pedir a verificação.
  if (receipt.repeated && receipt.processed) return { outcome: "repeated" };

  let result: VerifyResult;
  try {
    result = await verifyPayment(deps, payment, { throttle: false });
  } catch (error) {
    await deps.notices.settle(payment, eventId, { processed: false, error: "verification_error" }).catch(() => undefined);
    throw error;
  }
  await deps.notices.settle(payment, eventId, result.outcome === "checked" ? { processed: true } : { processed: false, error: result.outcome });
  return { outcome: "received", verification: result.outcome };
}
