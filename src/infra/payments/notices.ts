import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { GatewayNotice, GatewayNotices, NoticeReceipt, NoticeSecret, NoticeSettlement, PaymentUnderWatch } from "@/application/billing/ports";
import type { Prisma } from "@/generated/prisma/client";
import { withTenant } from "@/infra/db/tenant";

// Os avisos do gateway na base (PaymentProviderEvent; ADR-046 §3). Cada aviso fica na organização do pagamento
// a que diz respeito, com o corpo como chegou (JSON), o endereço de origem e o desfecho do tratamento. É um
// registo para diagnóstico: nenhum estado de pagamento se lê daqui. `signatureValid` fica sempre `false`, porque
// a AppyPay não assina os avisos; o que os autentica é o cabeçalho secreto, verificado antes de guardar.

const PROVIDER = "APPYPAY";
/** O tipo de aviso não vem do corpo: há um só, «olha para esta cobrança». */
export const NOTICE_EVENT_TYPE = "charge.notice";

type PaymentRef = Pick<PaymentUnderWatch, "paymentId" | "organizationId">;

const sha256 = (value: string): Buffer => createHash("sha256").update(value, "utf8").digest();

export class PrismaGatewayNotices implements GatewayNotices {
  async record(payment: PaymentRef, notice: GatewayNotice): Promise<NoticeReceipt> {
    const { organizationId, paymentId } = payment;
    return withTenant({ organizationId, userId: null }, async (tx) => {
      // ON CONFLICT DO NOTHING: um aviso igual não aborta a transacção nem cria segunda linha.
      const created = await tx.paymentProviderEvent.createMany({
        data: [{
          organizationId, paymentId, provider: PROVIDER, providerEventId: notice.eventId, eventType: NOTICE_EVENT_TYPE,
          payload: notice.payload as Prisma.InputJsonObject, sourceIp: notice.sourceIp?.slice(0, 64) ?? null, attempts: 1,
        }],
        skipDuplicates: true,
      });
      if (created.count === 1) return { repeated: false, processed: false };
      const existing = await tx.paymentProviderEvent.findFirst({
        where: { organizationId, paymentId, provider: PROVIDER, providerEventId: notice.eventId }, select: { id: true, processedAt: true },
      });
      // Um aviso igual guardado para outro pagamento não pode existir (o corpo traz o identificador). Se existir,
      // não se toca nele: a verificação segue na mesma.
      if (existing === null) return { repeated: true, processed: false };
      await tx.paymentProviderEvent.updateMany({ where: { id: existing.id, organizationId }, data: { attempts: { increment: 1 } } });
      return { repeated: true, processed: existing.processedAt !== null };
    });
  }

  async settle(payment: PaymentRef, eventId: string, result: NoticeSettlement): Promise<void> {
    const { organizationId, paymentId } = payment;
    await withTenant({ organizationId, userId: null }, (tx) => tx.paymentProviderEvent.updateMany({
      where: { organizationId, paymentId, provider: PROVIDER, providerEventId: eventId },
      data: result.processed ? { processedAt: new Date(), processingError: null } : { processingError: result.error.slice(0, 100) },
    }));
  }
}

/**
 * O valor do cabeçalho do aviso. Guarda só o resumo SHA-256 e compara resumos em tempo constante: o tempo da
 * resposta não diz quantos caracteres estavam certos, nem o comprimento do valor.
 */
export class HeaderNoticeSecret implements NoticeSecret {
  readonly #digest: Buffer;

  constructor(secret: string) {
    this.#digest = sha256(secret);
  }

  matches(candidate: string): boolean {
    return timingSafeEqual(sha256(candidate), this.#digest);
  }
}
