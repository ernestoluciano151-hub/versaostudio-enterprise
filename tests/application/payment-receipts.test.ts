// O comprovativo de pagamento ao cliente (ADR-046 D6): a tarefa envia o que está na fila, uma tentativa de cada vez,
// desiste ao fim de RECEIPT_MAX_ATTEMPTS e nunca envia para um endereço sem forma de e-mail.
import { beforeEach, describe, expect, it } from "vitest";
import {
  RECEIPT_MAX_ATTEMPTS, readReceiptFacts, sendPaymentReceipts, type ClaimedReceipt, type QueuedReceipt, type ReceiptFailure,
  type ReceiptMailer, type ReceiptQueue,
} from "@/application/billing/payment-receipts";
import type { ReceiptFacts } from "@/domain/billing/payment-receipt";

const PAYLOAD = {
  paymentRequestId: "req-1", clientName: "Ana Maria Ferreira", description: "Sessão de fotos", amountMinor: "650000", currency: "AOA",
  capturedAt: "2026-12-04T14:20:00.000Z", receiptNumber: "VD0123456789ABC", entity: "11620", reference: "123456789",
};

interface Row {
  id: string; organizationId: string; recipient: string; payload: unknown; status: "QUEUED" | "SENDING" | "SENT" | "FAILED" | "SUPPRESSED";
  attempts: number; error: ReceiptFailure | null; audited: boolean;
}

class MemoryQueue implements ReceiptQueue {
  readonly rows: Row[] = [];
  add(recipient: string, payload: unknown = PAYLOAD, status: Row["status"] = "QUEUED"): Row {
    const row: Row = { id: `n-${this.rows.length + 1}`, organizationId: "org-1", recipient, payload, status, attempts: 0, error: null, audited: false };
    this.rows.push(row);
    return row;
  }
  async listDue(limit: number): Promise<readonly QueuedReceipt[]> {
    return this.rows.filter((r) => r.status === "QUEUED" || r.status === "SENDING").slice(0, limit).map(({ id, organizationId }) => ({ id, organizationId }));
  }
  async claim(item: QueuedReceipt): Promise<ClaimedReceipt | null> {
    const row = this.rows.find((r) => r.id === item.id);
    if (row === undefined || (row.status !== "QUEUED" && row.status !== "SENDING")) return null;
    row.status = "SENDING";
    row.attempts += 1;
    return { ...item, paymentId: "pay-1", recipient: row.recipient, attempts: row.attempts, payload: row.payload };
  }
  async markSent(receipt: ClaimedReceipt): Promise<void> {
    this.rows.find((r) => r.id === receipt.id)!.status = "SENT";
  }
  async markFailed(receipt: ClaimedReceipt, failure: ReceiptFailure, final: boolean): Promise<void> {
    const row = this.rows.find((r) => r.id === receipt.id)!;
    row.status = !final ? "QUEUED" : failure === "invalid_recipient" ? "SUPPRESSED" : "FAILED";
    row.error = failure;
    row.audited = final;
  }
}

let queue: MemoryQueue;
let sent: { to: string; facts: ReceiptFacts }[];
let failNext: number;
const mailer: ReceiptMailer = {
  configured: true,
  async sendReceipt(to, facts) {
    if (failNext > 0) {
      failNext -= 1;
      throw new Error("resend_503");
    }
    sent.push({ to, facts });
  },
};

beforeEach(() => {
  queue = new MemoryQueue();
  sent = [];
  failNext = 0;
});

describe("comprovativo de pagamento (D6)", () => {
  it("envia o que está na fila, com os dados gravados ao confirmar, e marca como enviado", async () => {
    const row = queue.add("ana@empresa.co.ao");
    expect(await sendPaymentReceipts({ queue, mailer })).toEqual({ sent: 1, retrying: 0, failed: 0, waitingForEmail: 0 });
    expect(row).toMatchObject({ status: "SENT", attempts: 1 });
    expect(sent).toEqual([{
      to: "ana@empresa.co.ao",
      facts: {
        clientName: "Ana Maria Ferreira", description: "Sessão de fotos", amountMinor: 650_000n, currency: "AOA",
        capturedAt: new Date("2026-12-04T14:20:00.000Z"), receiptNumber: "VD0123456789ABC", entity: "11620", reference: "123456789",
        method: "REFERENCE", slip: null,
      },
    }]);
    // Nada fica por enviar: a tarefa seguinte não volta a ele.
    expect(await sendPaymentReceipts({ queue, mailer })).toEqual({ sent: 0, retrying: 0, failed: 0, waitingForEmail: 0 });
  });

  it("o que ficou «a enviar» quando a tarefa anterior parou volta a ser tentado", async () => {
    const row = queue.add("ana@empresa.co.ao", PAYLOAD, "SENDING");
    await sendPaymentReceipts({ queue, mailer });
    expect(row.status).toBe("SENT");
  });

  it("o fornecedor falha: volta à fila e desiste à tentativa máxima, com alerta", async () => {
    const row = queue.add("ana@empresa.co.ao");
    failNext = RECEIPT_MAX_ATTEMPTS;
    for (let i = 1; i < RECEIPT_MAX_ATTEMPTS; i += 1) {
      expect(await sendPaymentReceipts({ queue, mailer })).toEqual({ sent: 0, retrying: 1, failed: 0, waitingForEmail: 0 });
      expect(row).toMatchObject({ status: "QUEUED", error: "send_failed", audited: false });
    }
    expect(await sendPaymentReceipts({ queue, mailer })).toEqual({ sent: 0, retrying: 0, failed: 1, waitingForEmail: 0 });
    expect(row).toMatchObject({ status: "FAILED", attempts: RECEIPT_MAX_ATTEMPTS, audited: true });
    expect(sent).toEqual([]);
  });

  it("um endereço sem forma de e-mail não se envia: fica suprimido, com alerta", async () => {
    const row = queue.add("sem-email");
    queue.add("ana@empresa.co.ao\nBcc: outro@x.com");
    expect(await sendPaymentReceipts({ queue, mailer })).toMatchObject({ sent: 0, failed: 2 });
    expect(row).toMatchObject({ status: "SUPPRESSED", error: "invalid_recipient", audited: true });
    expect(sent).toEqual([]);
  });

  it("o que foi gravado e não se lê não se envia", async () => {
    const row = queue.add("ana@empresa.co.ao", { ...PAYLOAD, amountMinor: "-5" });
    expect(await sendPaymentReceipts({ queue, mailer })).toMatchObject({ failed: 1 });
    expect(row).toMatchObject({ status: "FAILED", error: "bad_payload" });
  });

  it("sem envio de e-mail configurado: nada se reserva, e a tarefa diz quantos esperam", async () => {
    const row = queue.add("ana@empresa.co.ao");
    const off: ReceiptMailer = { configured: false, sendReceipt: async () => { throw new Error("off"); } };
    expect(await sendPaymentReceipts({ queue, mailer: off })).toEqual({ sent: 0, retrying: 0, failed: 0, waitingForEmail: 1 });
    expect(row).toMatchObject({ status: "QUEUED", attempts: 0 });
  });

  it("lê só o que tem a forma gravada pela confirmação", () => {
    expect(readReceiptFacts(PAYLOAD)).not.toBeNull();
    expect(readReceiptFacts({ ...PAYLOAD, entity: null, reference: null })).toMatchObject({ entity: null, reference: null });
    // ADR-049: os gravados antes não trazem a forma (são por referência); cash e TPA trazem-na, o TPA com o talão.
    expect(readReceiptFacts(PAYLOAD)).toMatchObject({ method: "REFERENCE", slip: null });
    expect(readReceiptFacts({ ...PAYLOAD, entity: null, reference: null, method: "POS_TERMINAL", slip: "AB12-3" })).toMatchObject({ method: "POS_TERMINAL", slip: "AB12-3" });
    expect(readReceiptFacts({ ...PAYLOAD, method: "STRIPE" })).toBeNull();
    expect(readReceiptFacts({ ...PAYLOAD, method: "POS_TERMINAL", slip: "<b>" })).toBeNull();
    for (const bad of [null, "x", { ...PAYLOAD, currency: "aoa" }, { ...PAYLOAD, receiptNumber: "VD-1" }, { ...PAYLOAD, capturedAt: "ontem" }, { ...PAYLOAD, description: "" }]) {
      expect(readReceiptFacts(bad)).toBeNull();
    }
  });
});
