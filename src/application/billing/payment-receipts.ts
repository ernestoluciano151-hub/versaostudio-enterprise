// Envio do comprovativo de pagamento ao cliente (ADR-046 D6). O comprovativo entra na fila (NotificationEvent) na
// mesma transacção em que o pagamento é confirmado; aqui a tarefa periódica envia o que está na fila. Corre uma
// tarefa de cada vez (flock no deploy/payments-reconcile.sh): um e-mail que ficou «a enviar» quando a anterior
// parou volta a ser tentado, e pode chegar duas vezes. Perder um comprovativo seria pior.
import { z } from "zod";
import { isSendableEmail, type ReceiptFacts } from "@/domain/billing/payment-receipt";

/** Tentativas antes de desistir de um comprovativo (a tarefa corre de 5 em 5 minutos: cerca de 25 minutos). */
export const RECEIPT_MAX_ATTEMPTS = 5;
export const RECEIPT_BATCH = 50;

export interface QueuedReceipt {
  readonly id: string;
  readonly organizationId: string;
}

/** Um comprovativo já reservado para envio (estado «a enviar», mais uma tentativa contada). */
export interface ClaimedReceipt extends QueuedReceipt {
  readonly paymentId: string | null;
  readonly recipient: string;
  /** Tentativas, contando com esta. */
  readonly attempts: number;
  /** Como ficou gravado: valida-se aqui antes de usar. */
  readonly payload: unknown;
}

export type ReceiptFailure =
  /** O endereço do cliente não tem forma de e-mail: não se envia. */
  | "invalid_recipient"
  /** O que ficou gravado não se lê. */
  | "bad_payload"
  /** O fornecedor do e-mail recusou ou não respondeu. */
  | "send_failed";

export interface ReceiptQueue {
  /** Os comprovativos por enviar, de todas as organizações, do mais antigo para o mais recente. */
  listDue(limit: number): Promise<readonly QueuedReceipt[]>;
  /** Passa a «a enviar» e conta a tentativa. `null` se já não estava por enviar. */
  claim(receipt: QueuedReceipt): Promise<ClaimedReceipt | null>;
  markSent(receipt: ClaimedReceipt): Promise<void>;
  /**
   * Com `final`, desiste: «falhado» (ou «suprimido» num endereço inválido) e um alerta na auditoria. Sem `final`,
   * volta à fila para a tarefa seguinte. `code` nunca leva o endereço nem a resposta do fornecedor.
   */
  markFailed(receipt: ClaimedReceipt, failure: ReceiptFailure, final: boolean): Promise<void>;
}

export interface ReceiptMailer {
  /** Sem chave nem remetente, não há envio: os comprovativos ficam na fila. */
  readonly configured: boolean;
  sendReceipt(to: string, facts: ReceiptFacts): Promise<void>;
}

export interface ReceiptDeps {
  readonly queue: ReceiptQueue;
  readonly mailer: ReceiptMailer;
}

const factsSchema = z.object({
  clientName: z.string().max(300),
  description: z.string().min(1).max(500),
  amountMinor: z.string().regex(/^[1-9][0-9]{0,17}$/).transform((value) => BigInt(value)),
  currency: z.string().regex(/^[A-Z]{3}$/),
  capturedAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  receiptNumber: z.string().regex(/^[A-Za-z0-9]{1,40}$/),
  entity: z.string().regex(/^[0-9]{3,10}$/).nullable(),
  reference: z.string().regex(/^[0-9]{3,20}$/).nullable(),
  // ADR-049. Os comprovativos gravados antes não trazem estes campos: são por referência.
  method: z.enum(["REFERENCE", "CASH", "POS_TERMINAL"]).default("REFERENCE"),
  slip: z.string().regex(/^[0-9A-Z/-]{3,30}$/).nullable().default(null),
});

/** Lê o que ficou gravado na fila. `null` quando não tem a forma esperada. */
export function readReceiptFacts(payload: unknown): ReceiptFacts | null {
  const parsed = factsSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
}

export interface ReceiptSummary {
  readonly sent: number;
  /** Voltaram à fila: a tarefa seguinte tenta outra vez. */
  readonly retrying: number;
  /** Desistiu-se deles: ficam com alerta na auditoria. */
  readonly failed: number;
  /** Sem envio de e-mail configurado: quantos ficaram por enviar. */
  readonly waitingForEmail: number;
}

export async function sendPaymentReceipts(deps: ReceiptDeps, limit: number = RECEIPT_BATCH): Promise<ReceiptSummary> {
  const due = await deps.queue.listDue(limit);
  if (!deps.mailer.configured) return { sent: 0, retrying: 0, failed: 0, waitingForEmail: due.length };
  let sent = 0;
  let retrying = 0;
  let failed = 0;
  for (const item of due) {
    const receipt = await deps.queue.claim(item);
    if (receipt === null) continue;
    const recipient = receipt.recipient.trim();
    if (!isSendableEmail(recipient)) {
      await deps.queue.markFailed(receipt, "invalid_recipient", true);
      failed += 1;
      continue;
    }
    const facts = readReceiptFacts(receipt.payload);
    if (facts === null) {
      await deps.queue.markFailed(receipt, "bad_payload", true);
      failed += 1;
      continue;
    }
    try {
      await deps.mailer.sendReceipt(recipient, facts);
    } catch {
      const final = receipt.attempts >= RECEIPT_MAX_ATTEMPTS;
      await deps.queue.markFailed(receipt, "send_failed", final);
      if (final) failed += 1;
      else retrying += 1;
      continue;
    }
    await deps.queue.markSent(receipt);
    sent += 1;
  }
  return { sent, retrying, failed, waitingForEmail: 0 };
}
