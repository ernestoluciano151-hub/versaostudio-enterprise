import "server-only";
import type { ClaimedReceipt, QueuedReceipt, ReceiptFailure, ReceiptMailer, ReceiptQueue } from "@/application/billing/payment-receipts";
import { RECEIPT_EVENT } from "@/domain/billing/payment-request";
import { receiptContent, type ReceiptFacts } from "@/domain/billing/payment-receipt";
import { db } from "@/infra/db/prisma";
import { withTenant } from "@/infra/db/tenant";
import type { EmailMessage, ResendEmailSender } from "@/infra/email/resend";

// O comprovativo de pagamento (ADR-046 D6): a fila na base (NotificationEvent, migração 027) e o e-mail pelo
// Resend. A lista de todas as organizações vem de app_queued_emails; cada comprovativo lê-se e muda-se dentro da
// sua organização. Os registos e a auditoria nunca levam o endereço do cliente.

const system = (organizationId: string) => ({ organizationId, userId: null });

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function paymentReceiptMessage(facts: ReceiptFacts): EmailMessage {
  const c = receiptContent(facts);
  const text = [
    c.greeting, "", c.intro, "",
    ...c.rows.map(([label, value]) => `${label}: ${value}`), "",
    ...c.notes, "",
    c.signature,
  ].join("\n");
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#2b1d12;max-width:560px">',
    `<p>${escapeHtml(c.greeting)}</p>`,
    `<p>${escapeHtml(c.intro)}</p>`,
    '<table style="border-collapse:collapse">',
    ...c.rows.map(([label, value]) => `<tr><td style="padding:2px 12px 2px 0;color:#7a6a5a;vertical-align:top">${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`),
    "</table>",
    ...c.notes.map((note) => `<p>${escapeHtml(note)}</p>`),
    `<p style="color:#7a6a5a;font-size:13px">${escapeHtml(c.signature)}</p>`,
    "</div>",
  ].join("");
  return { subject: c.subject, text, html };
}

export class ResendReceiptMailer implements ReceiptMailer {
  readonly configured = true;
  constructor(private readonly sender: Pick<ResendEmailSender, "send">) {}

  sendReceipt(to: string, facts: ReceiptFacts): Promise<void> {
    return this.sender.send(to, paymentReceiptMessage(facts));
  }
}

/** Sem chave nem remetente do e-mail: os comprovativos ficam na fila até haver envio. */
export const disabledReceiptMailer: ReceiptMailer = {
  configured: false,
  async sendReceipt() {
    throw new Error("Envio de e-mail não configurado.");
  },
};

export class PrismaReceiptQueue implements ReceiptQueue {
  async listDue(limit: number): Promise<readonly QueuedReceipt[]> {
    return db().$queryRaw<QueuedReceipt[]>`SELECT "id", "organizationId" FROM app_queued_emails(${RECEIPT_EVENT}, ${limit}::integer)`;
  }

  claim(receipt: QueuedReceipt): Promise<ClaimedReceipt | null> {
    return withTenant(system(receipt.organizationId), async (tx) => {
      const where = { id: receipt.id, organizationId: receipt.organizationId, eventType: RECEIPT_EVENT, channel: "EMAIL" as const };
      const claimed = await tx.notificationEvent.updateMany({
        where: { ...where, status: { in: ["QUEUED", "SENDING"] } },
        data: { status: "SENDING", attempts: { increment: 1 } },
      });
      if (claimed.count !== 1) return null;
      const row = await tx.notificationEvent.findFirstOrThrow({ where, select: { entityId: true, recipient: true, attempts: true, payload: true } });
      return { ...receipt, paymentId: row.entityId, recipient: row.recipient, attempts: row.attempts, payload: row.payload };
    });
  }

  async markSent(receipt: ClaimedReceipt): Promise<void> {
    await withTenant(system(receipt.organizationId), (tx) =>
      tx.notificationEvent.updateMany({
        where: { id: receipt.id, organizationId: receipt.organizationId, status: "SENDING" },
        data: { status: "SENT", sentAt: new Date(), error: null },
      }),
    );
  }

  async markFailed(receipt: ClaimedReceipt, failure: ReceiptFailure, final: boolean): Promise<void> {
    await withTenant(system(receipt.organizationId), async (tx) => {
      const status = !final ? "QUEUED" : failure === "invalid_recipient" ? "SUPPRESSED" : "FAILED";
      const changed = await tx.notificationEvent.updateMany({
        where: { id: receipt.id, organizationId: receipt.organizationId, status: "SENDING" },
        data: { status, error: failure },
      });
      if (!final || changed.count !== 1) return;
      await tx.auditLog.create({
        data: {
          organizationId: receipt.organizationId, actorType: "SYSTEM", action: "payment.receipt_failed",
          entityType: receipt.paymentId === null ? "NotificationEvent" : "Payment", entityId: receipt.paymentId ?? receipt.id, severity: "CRITICAL",
          after: { notificationId: receipt.id, failure, attempts: receipt.attempts },
        },
      });
    });
  }
}
