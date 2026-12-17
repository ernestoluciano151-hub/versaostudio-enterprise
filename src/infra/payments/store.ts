import "server-only";
import type {
  AddPaymentOutcome, CancelRequestOutcome, CaptureChange, ManualPayment, ManualPaymentOutcome, NewRequestDraft, OpenPaidRequestOutcome,
  OpenRequestOutcome, PaymentAlertKind, PaymentAlerts, PaymentChange, PaymentRequestDetail, PaymentRequestFilters, PaymentRequestRow,
  PaymentUnderWatch, PaymentsStore, PublicRequestRecord, ReferenceToAttach, ReferenceView, RequestTargets,
} from "@/application/billing/ports";
import type { StorageRequestContext } from "@/application/storage/ports";
import {
  MANUAL_PAYMENT_STORAGE, RECEIPT_EVENT, canCancelRequest, canIssueNewReference, canRecordManualPayment, financeCaptureNotice,
  requestAfterCapture, requestCredit, requestDebit, requestDebitReversal, requestFee, requestPaymentMethodOf, type CaptureAlert,
  type PaymentRequestStatus, type RequestLedgerEntry, type RequestPaymentMethod,
} from "@/domain/billing/payment-request";
import { isAwaitingConfirmation, type PaymentStatus } from "@/domain/billing/payment-state";
import type { Actor } from "@/domain/identity/authorization";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { db } from "@/infra/db/prisma";
import { withTenant, type TenantClient } from "@/infra/db/tenant";

// Pedidos de pagamento na base (ADR-046 e ADR-049, migrações 025, 026, 027 e 032). Com actor, tudo corre em withTenant com a
// organização e o utilizador de quem pede (RLS e guardas da migração 025) e leva o filtro de organização em cada
// consulta (CLAUDE.md regra 8). Sem actor (verificador, página pública, tarefa), a organização vem das funções
// de consulta da migração 026 e a escrita corre no contexto dessa organização, sem utilizador.
//
// Cada mudança de estado vai com a condição na própria escrita: quem chega segundo não muda nada. O AuditLog não
// leva dados pessoais nem o código do link.

const PROVIDER = "APPYPAY";
const METHOD = "MULTICAIXA_REFERENCE";

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const system = (organizationId: string) => ({ organizationId, userId: null });
const requestMeta = (request: StorageRequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });
const isUniqueViolation = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

type PaymentRef = Pick<PaymentUnderWatch, "paymentId" | "organizationId">;

interface WatchSql {
  paymentId: string;
  organizationId: string;
  requestId: string;
  status: string;
  amountMinor: bigint;
  currency: string;
  merchantRef: string;
  initiatedAt: Date;
  expiresAt: Date | null;
  description: string;
}

const toWatch = (row: WatchSql): PaymentUnderWatch => ({ ...row, status: row.status as PaymentStatus });

const paymentSelect = {
  id: true, status: true, merchantRef: true, initiatedAt: true, expiresAt: true, capturedAt: true, provider: true, providerRef: true,
  emisReference: { select: { entityCode: true, reference: true, expiresAt: true } }, confirmedBy: { select: { name: true } },
} as const;

type PaymentRecord = {
  id: string; status: PaymentStatus; merchantRef: string | null; initiatedAt: Date; expiresAt: Date | null; capturedAt: Date | null;
  emisReference: { entityCode: string | null; reference: string; expiresAt: Date } | null;
};

/** Um talão de TPA já registado nesta organização (o índice único de Payment é a última palavra). */
async function slipTaken(tx: TenantClient, organizationId: string, slip: string | null): Promise<boolean> {
  if (slip === null) return false;
  return (await tx.payment.findFirst({ where: { organizationId, provider: "POS_TERMINAL", providerRef: slip }, select: { id: true } })) !== null;
}

/** O pagamento de cash ou TPA, já confirmado por quem o regista. A base confere tudo outra vez (migração 032). */
function manualPaymentData(actor: Actor, payment: ManualPayment) {
  const storage = MANUAL_PAYMENT_STORAGE[payment.kind];
  return {
    provider: storage.provider, method: storage.method, status: "CAPTURED" as const, providerRef: payment.kind === "POS_TERMINAL" ? payment.slip : null,
    confirmedById: actor.userId, feeMinor: 0n,
  };
}

function referenceOf(payment: Pick<PaymentRecord, "emisReference">): ReferenceView | null {
  const ref = payment.emisReference;
  return ref === null || ref.entityCode === null ? null : { entity: ref.entityCode, reference: ref.reference, expiresAt: ref.expiresAt };
}

const requestSelect = {
  id: true, clientId: true, projectId: true, description: true, amountMinor: true, currency: true, status: true, createdAt: true,
  paidAt: true, cancelledAt: true, client: { select: { name: true } }, project: { select: { code: true } },
} as const;

type RequestRecord = {
  id: string; clientId: string; projectId: string | null; description: string; amountMinor: bigint; currency: string; status: PaymentRequestStatus;
  createdAt: Date; paidAt: Date | null; cancelledAt: Date | null; client: { name: string }; project: { code: string } | null;
};

const toRow = (r: RequestRecord): PaymentRequestRow => ({
  id: r.id, clientId: r.clientId, clientName: r.client.name, projectId: r.projectId, projectCode: r.project?.code ?? null,
  description: r.description, amountMinor: r.amountMinor, currency: r.currency, status: r.status, createdAt: r.createdAt, paidAt: r.paidAt,
  cancelledAt: r.cancelledAt,
});

function ledgerData(organizationId: string, entry: RequestLedgerEntry, description: string, recordedById: string | null) {
  return {
    organizationId, entryType: entry.entryType, direction: entry.direction, amountMinor: entry.amountMinor, currency: entry.currency,
    paymentRequestId: entry.paymentRequestId, projectId: entry.projectId, paymentId: entry.paymentId, reversalOfId: entry.reversalOfId,
    description, recordedById,
  };
}

/** O pagamento que já usou esta chave de idempotência nesta organização, com o pedido a que pertence. */
async function paymentByKey(tx: TenantClient, organizationId: string, idempotencyKey: string) {
  return tx.payment.findFirst({
    where: { organizationId, idempotencyKey },
    select: {
      id: true, paymentRequestId: true, provider: true, providerRef: true,
      paymentRequest: { select: { clientId: true, projectId: true, description: true, amountMinor: true, currency: true, payments: { orderBy: [{ initiatedAt: "asc" }, { id: "asc" }], take: 1, select: { id: true } } } },
    },
  });
}

async function watchIn(tx: TenantClient, organizationId: string, paymentId: string): Promise<PaymentUnderWatch> {
  const p = await tx.payment.findFirstOrThrow({
    where: { id: paymentId, organizationId },
    select: { id: true, paymentRequestId: true, status: true, amountMinor: true, currency: true, merchantRef: true, initiatedAt: true, expiresAt: true, paymentRequest: { select: { description: true } } },
  });
  if (p.paymentRequestId === null || p.merchantRef === null || p.paymentRequest === null) throw new Error("Pagamento sem pedido de pagamento.");
  return {
    paymentId: p.id, organizationId, requestId: p.paymentRequestId, status: p.status, amountMinor: p.amountMinor, currency: p.currency,
    merchantRef: p.merchantRef, initiatedAt: p.initiatedAt, expiresAt: p.expiresAt, description: p.paymentRequest.description,
  };
}

export class PrismaPaymentsStore implements PaymentsStore {
  constructor(private readonly prisma: () => PrismaClient = db) {}

  // ── Com actor ──

  list(actor: Actor, filters: PaymentRequestFilters, limit: number): Promise<readonly PaymentRequestRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.paymentRequest.findMany({
        where: { organizationId: actor.organizationId, ...(filters.status ? { status: filters.status } : {}), ...(filters.clientId ? { clientId: filters.clientId } : {}) },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: limit, select: requestSelect,
      });
      return rows.map(toRow);
    });
  }

  find(actor: Actor, requestId: string): Promise<PaymentRequestDetail | null> {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.paymentRequest.findFirst({
        where: { id: requestId, organizationId: actor.organizationId },
        select: {
          ...requestSelect, cancelReason: true, createdBy: { select: { name: true } }, cancelledBy: { select: { name: true } },
          payments: { where: { organizationId: actor.organizationId }, orderBy: [{ initiatedAt: "desc" }, { id: "desc" }], select: paymentSelect },
        },
      });
      if (!r) return null;
      return {
        ...toRow(r), createdByName: r.createdBy.name, cancelledByName: r.cancelledBy?.name ?? null, cancelReason: r.cancelReason,
        payments: r.payments.map((p) => {
          const method = requestPaymentMethodOf(p.provider) ?? "REFERENCE";
          return {
            id: p.id, status: p.status, merchantRef: p.merchantRef ?? "", initiatedAt: p.initiatedAt, expiresAt: p.expiresAt, capturedAt: p.capturedAt,
            reference: referenceOf(p), method, slip: method === "POS_TERMINAL" ? p.providerRef : null, confirmedByName: p.confirmedBy?.name ?? null,
          };
        }),
      };
    });
  }

  async openRequest(actor: Actor, draft: NewRequestDraft, request: StorageRequestContext): Promise<OpenRequestOutcome> {
    const opened = await this.open(actor, draft, request, null, (tx, paymentId) => watchIn(tx, actor.organizationId, paymentId));
    switch (opened.outcome) {
      case "created": case "replayed": return { outcome: opened.outcome, requestId: opened.requestId, payment: opened.value };
      // Sem talão não há talão repetido: só chega aqui se a base mudar de regras.
      case "slip_used": throw new Error("Talão numa referência.");
      default: return { outcome: opened.outcome };
    }
  }

  async openPaidRequest(actor: Actor, draft: NewRequestDraft, payment: ManualPayment, request: StorageRequestContext): Promise<OpenPaidRequestOutcome> {
    const opened = await this.open(actor, draft, request, payment, async (_tx, paymentId) => paymentId);
    switch (opened.outcome) {
      case "created": case "replayed": return { outcome: opened.outcome, requestId: opened.requestId, paymentId: opened.value };
      default: return { outcome: opened.outcome };
    }
  }

  /**
   * O pedido, o débito e o primeiro pagamento, na mesma transacção. Com `manual`, o pagamento entra já confirmado
   * (cash ou TPA, ADR-049) e o pedido fica pago; sem, é a referência, iniciada, que o gateway ainda vai criar.
   */
  private async open<T>(
    actor: Actor, draft: NewRequestDraft, request: StorageRequestContext, manual: ManualPayment | null,
    finish: (tx: TenantClient, paymentId: string) => Promise<T>,
  ): Promise<
    | { readonly outcome: "created" | "replayed"; readonly requestId: string; readonly value: T }
    | { readonly outcome: "key_reused" | "client_not_found" | "project_not_found" | "slip_used" }
  > {
    const org = actor.organizationId;
    const provider = manual === null ? PROVIDER : MANUAL_PAYMENT_STORAGE[manual.kind].provider;
    const attempt = () => withTenant(ctx(actor), async (tx) => {
      const repeated = await paymentByKey(tx, org, draft.idempotencyKey);
      if (repeated !== null) {
        const existing = repeated.paymentRequest;
        const requestId = repeated.paymentRequestId;
        // Só é repetição se a chave abriu este mesmo pedido: o primeiro pagamento, com os mesmos dados e a mesma forma.
        const same = existing !== null && existing.payments[0]?.id === repeated.id
          && existing.clientId === draft.clientId && existing.projectId === draft.projectId && existing.description === draft.description
          && existing.amountMinor === draft.amountMinor && existing.currency === draft.currency && repeated.provider === provider
          && (manual === null || repeated.providerRef === (manual.kind === "POS_TERMINAL" ? manual.slip : null));
        if (!same || requestId === null) return { outcome: "key_reused" as const };
        return { outcome: "replayed" as const, requestId, value: await finish(tx, repeated.id) };
      }
      const client = await tx.client.findFirst({ where: { id: draft.clientId, organizationId: org, deletedAt: null }, select: { id: true } });
      if (!client) return { outcome: "client_not_found" as const };
      if (draft.projectId !== null) {
        const project = await tx.project.findFirst({ where: { id: draft.projectId, organizationId: org, clientId: client.id }, select: { id: true } });
        if (!project) return { outcome: "project_not_found" as const };
      }
      if (manual !== null && await slipTaken(tx, org, manual.slip)) return { outcome: "slip_used" as const };
      const created = await tx.paymentRequest.create({
        data: {
          organizationId: org, clientId: client.id, projectId: draft.projectId, description: draft.description, amountMinor: draft.amountMinor,
          currency: draft.currency, codeHash: draft.codeHash, createdById: actor.userId,
        },
        select: { id: true },
      });
      const debit = requestDebit({ id: created.id, amountMinor: draft.amountMinor, currency: draft.currency, projectId: draft.projectId });
      await tx.ledgerEntry.create({ data: ledgerData(org, debit, "Pedido de pagamento", actor.userId) });
      const payment = await tx.payment.create({
        data: {
          organizationId: org, clientId: client.id, currency: draft.currency, amountMinor: draft.amountMinor, merchantRef: draft.merchantRef,
          idempotencyKey: draft.idempotencyKey, paymentRequestId: created.id,
          ...(manual === null ? { provider: PROVIDER, method: METHOD, status: "INITIATED" as const } : { ...manualPaymentData(actor, manual), netMinor: draft.amountMinor }),
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: org, actorId: actor.userId, actorType: "USER", action: "payment_request.created", entityType: "PaymentRequest",
          entityId: created.id, severity: "NOTICE",
          after: {
            clientId: client.id, projectId: draft.projectId, amountMinor: draft.amountMinor.toString(), currency: draft.currency, paymentId: payment.id,
            method: manual?.kind ?? "REFERENCE",
          },
          ...requestMeta(request),
        },
      });
      if (manual !== null) {
        await settleCaptured(tx, org, {
          paymentId: payment.id, paymentRequestId: created.id, amountMinor: draft.amountMinor, currency: draft.currency, merchantRef: draft.merchantRef,
          fee: 0n, method: manual.kind, slip: manual.kind === "POS_TERMINAL" ? manual.slip : null, by: { actor, request },
        });
      }
      return { outcome: "created" as const, requestId: created.id, value: await finish(tx, payment.id) };
    });
    try {
      return await attempt();
    } catch (error) {
      // Dois pedidos iguais ao mesmo tempo: o segundo falha na chave única e, repetido, encontra o primeiro. O mesmo
      // talão em paralelo: o segundo encontra-o já registado.
      if (!isUniqueViolation(error)) throw error;
      return attempt();
    }
  }

  async recordManualPayment(
    actor: Actor, requestId: string, input: ManualPayment & { readonly merchantRef: string; readonly idempotencyKey: string }, request: StorageRequestContext,
  ): Promise<ManualPaymentOutcome> {
    const org = actor.organizationId;
    const provider = MANUAL_PAYMENT_STORAGE[input.kind].provider;
    const slip = input.kind === "POS_TERMINAL" ? input.slip : null;
    const replay = async (tx: TenantClient): Promise<ManualPaymentOutcome | null> => {
      const repeated = await tx.payment.findFirst({
        where: { organizationId: org, idempotencyKey: input.idempotencyKey }, select: { id: true, paymentRequestId: true, provider: true, providerRef: true },
      });
      if (repeated === null) return null;
      const same = repeated.paymentRequestId === requestId && repeated.provider === provider && repeated.providerRef === slip;
      return same ? { outcome: "replayed", paymentId: repeated.id } : { outcome: "key_reused" };
    };
    const attempt = () => withTenant(ctx(actor), async (tx): Promise<ManualPaymentOutcome> => {
      const repeated = await replay(tx);
      if (repeated !== null) return repeated;
      // Bloqueia o pedido: um cancelamento ou outro registo em paralelo acaba antes ou espera.
      const locked = await tx.$queryRaw<{ status: PaymentRequestStatus; clientId: string; amountMinor: bigint; currency: string }[]>`
        SELECT "status"::text AS "status", "clientId", "amountMinor", "currency" FROM "PaymentRequest"
         WHERE "id" = ${requestId} AND "organizationId" = ${org} FOR UPDATE`;
      const current = locked[0];
      if (current === undefined) return { outcome: "not_found" };
      if (!canRecordManualPayment(current.status)) return { outcome: "not_open" };
      if (await slipTaken(tx, org, slip)) return { outcome: "slip_used" };
      const payment = await tx.payment.create({
        data: {
          organizationId: org, clientId: current.clientId, currency: current.currency, amountMinor: current.amountMinor, netMinor: current.amountMinor,
          merchantRef: input.merchantRef, idempotencyKey: input.idempotencyKey, paymentRequestId: requestId, ...manualPaymentData(actor, input),
        },
        select: { id: true },
      });
      await settleCaptured(tx, org, {
        paymentId: payment.id, paymentRequestId: requestId, amountMinor: current.amountMinor, currency: current.currency, merchantRef: input.merchantRef,
        fee: 0n, method: input.kind, slip, by: { actor, request },
      });
      return { outcome: "recorded", paymentId: payment.id };
    });
    try {
      return await attempt();
    } catch (error) {
      // A mesma chave ou o mesmo talão em paralelo: repetido, encontra o primeiro.
      if (!isUniqueViolation(error)) throw error;
      return attempt();
    }
  }

  async addPayment(actor: Actor, requestId: string, input: { readonly merchantRef: string; readonly idempotencyKey: string }, request: StorageRequestContext): Promise<AddPaymentOutcome> {
    const org = actor.organizationId;
    const replay = async (tx: TenantClient): Promise<AddPaymentOutcome | null> => {
      const repeated = await paymentByKey(tx, org, input.idempotencyKey);
      if (repeated === null) return null;
      return repeated.paymentRequestId === requestId ? { outcome: "replayed", payment: await watchIn(tx, org, repeated.id) } : { outcome: "key_reused" };
    };
    try {
      return await withTenant(ctx(actor), async (tx) => {
        const repeated = await replay(tx);
        if (repeated !== null) return repeated;
        // Bloqueia o pedido: duas «novas referências» ao mesmo tempo passam uma de cada vez.
        const locked = await tx.$queryRaw<{ status: PaymentRequestStatus; clientId: string; amountMinor: bigint; currency: string }[]>`
          SELECT "status"::text AS "status", "clientId", "amountMinor", "currency" FROM "PaymentRequest"
           WHERE "id" = ${requestId} AND "organizationId" = ${org} FOR UPDATE`;
        const current = locked[0];
        if (current === undefined) return { outcome: "not_found" };
        if (current.status !== "OPEN") return { outcome: "not_open" };
        const statuses = await tx.payment.findMany({ where: { organizationId: org, paymentRequestId: requestId }, select: { status: true } });
        if (!canIssueNewReference(current.status, statuses.map((p) => p.status))) return { outcome: "payment_in_course" };
        const payment = await tx.payment.create({
          data: {
            organizationId: org, clientId: current.clientId, provider: PROVIDER, method: METHOD, status: "INITIATED", currency: current.currency,
            amountMinor: current.amountMinor, merchantRef: input.merchantRef, idempotencyKey: input.idempotencyKey, paymentRequestId: requestId,
          },
          select: { id: true },
        });
        await tx.auditLog.create({
          data: {
            organizationId: org, actorId: actor.userId, actorType: "USER", action: "payment_request.reference_requested", entityType: "PaymentRequest",
            entityId: requestId, severity: "INFO", after: { paymentId: payment.id }, ...requestMeta(request),
          },
        });
        return { outcome: "created", payment: await watchIn(tx, org, payment.id) };
      });
    } catch (error) {
      // Chave repetida em paralelo, ou o índice «um só pagamento em curso por pedido».
      if (!isUniqueViolation(error)) throw error;
      return (await withTenant(ctx(actor), replay)) ?? { outcome: "payment_in_course" };
    }
  }

  cancelRequest(actor: Actor, requestId: string, reason: string, request: StorageRequestContext): Promise<CancelRequestOutcome> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const current = await tx.paymentRequest.findFirst({ where: { id: requestId, organizationId: org }, select: { id: true, status: true } });
      if (!current) return "not_found";
      if (!canCancelRequest(current.status)) return "not_open";
      // A condição vai na escrita: uma confirmação em paralelo ganha ou perde, nunca as duas.
      const { count } = await tx.paymentRequest.updateMany({
        where: { id: requestId, organizationId: org, status: "OPEN", payments: { none: { status: "CAPTURED" } } },
        data: { status: "CANCELLED", cancelledById: actor.userId, cancelReason: reason },
      });
      if (count !== 1) return "not_open";
      const debit = await tx.ledgerEntry.findFirstOrThrow({
        where: { organizationId: org, paymentRequestId: requestId, entryType: "PAYMENT_REQUESTED", reversalOfId: null },
        select: { id: true, entryType: true, direction: true, amountMinor: true, currency: true, paymentRequestId: true, projectId: true, paymentId: true, reversalOfId: true },
      });
      const reversal = requestDebitReversal({
        id: debit.id, entryType: "PAYMENT_REQUESTED", direction: debit.direction, amountMinor: debit.amountMinor, currency: debit.currency,
        paymentRequestId: requestId, projectId: debit.projectId, paymentId: debit.paymentId, reversalOfId: debit.reversalOfId,
      });
      await tx.ledgerEntry.create({ data: ledgerData(org, reversal, "Pedido de pagamento cancelado", actor.userId) });
      await tx.auditLog.create({
        data: {
          organizationId: org, actorId: actor.userId, actorType: "USER", action: "payment_request.cancelled", entityType: "PaymentRequest",
          entityId: requestId, severity: "WARNING", reason, after: { status: "CANCELLED" }, ...requestMeta(request),
        },
      });
      return "ok";
    });
  }

  requestTargets(actor: Actor, clientId: string | null, limit: number): Promise<RequestTargets> {
    return withTenant(ctx(actor), async (tx) => {
      const clients = await tx.client.findMany({
        where: { organizationId: actor.organizationId, deletedAt: null }, orderBy: [{ name: "asc" }, { id: "asc" }], take: limit,
        select: { id: true, name: true },
      });
      const projects = clientId === null ? [] : await tx.project.findMany({
        where: { organizationId: actor.organizationId, clientId, status: { not: "CANCELLED" }, client: { deletedAt: null } },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: limit, select: { id: true, code: true, name: true },
      });
      return { clients, projects };
    });
  }

  // ── Sem actor ──

  async findWatch(by: { readonly paymentId: string } | { readonly merchantRef: string }): Promise<PaymentUnderWatch | null> {
    const paymentId = "paymentId" in by ? by.paymentId : null;
    const merchantRef = "merchantRef" in by ? by.merchantRef : null;
    const rows = await this.prisma().$queryRaw<WatchSql[]>`SELECT * FROM app_payment_watch(${paymentId}::text, ${merchantRef}::text)`;
    return rows[0] ? toWatch(rows[0]) : null;
  }

  async listAwaiting(limit: number): Promise<readonly PaymentUnderWatch[]> {
    const rows = await this.prisma().$queryRaw<WatchSql[]>`SELECT * FROM app_awaiting_payments(${limit}::integer)`;
    return rows.map(toWatch);
  }

  findProviderRef(ref: PaymentRef): Promise<string | null> {
    return withTenant(system(ref.organizationId), async (tx) => {
      const found = await tx.payment.findFirst({ where: { id: ref.paymentId, organizationId: ref.organizationId }, select: { providerRef: true } });
      return found?.providerRef ?? null;
    });
  }

  async publicView(codeHash: string): Promise<PublicRequestRecord | null> {
    const rows = await this.prisma().$queryRaw<{ organizationId: string; requestId: string; clientName: string; description: string; amountMinor: bigint; currency: string; status: string }[]>`
      SELECT * FROM app_public_payment_request(${codeHash}::text)`;
    const found = rows[0];
    if (!found) return null;
    const org = found.organizationId;
    return withTenant(system(org), async (tx) => {
      const payments = await tx.payment.findMany({
        where: { organizationId: org, paymentRequestId: found.requestId }, orderBy: [{ initiatedAt: "desc" }, { id: "desc" }],
        select: { ...paymentSelect, amountMinor: true, currency: true },
      });
      const last = payments[0] ?? null;
      const inCourse = payments.find((p) => isAwaitingConfirmation(p.status) && p.merchantRef !== null);
      return {
        clientName: found.clientName, description: found.description, amountMinor: found.amountMinor, currency: found.currency,
        status: found.status as PaymentRequestStatus,
        lastPayment: last === null ? null : { status: last.status, expiresAt: last.expiresAt, reference: referenceOf(last) },
        watch: inCourse === undefined ? null : {
          paymentId: inCourse.id, organizationId: org, requestId: found.requestId, status: inCourse.status, amountMinor: inCourse.amountMinor,
          currency: inCourse.currency, merchantRef: inCourse.merchantRef ?? "", initiatedAt: inCourse.initiatedAt, expiresAt: inCourse.expiresAt,
          description: found.description,
        },
      };
    });
  }

  private async statusOf(tx: TenantClient, ref: PaymentRef): Promise<PaymentStatus> {
    return (await tx.payment.findFirstOrThrow({ where: { id: ref.paymentId, organizationId: ref.organizationId }, select: { status: true } })).status;
  }

  attachReference(ref: PaymentRef, reference: ReferenceToAttach): Promise<PaymentChange> {
    return withTenant(system(ref.organizationId), async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: { id: ref.paymentId, organizationId: ref.organizationId, status: "INITIATED", paymentRequestId: { not: null } },
        data: { status: "PENDING", expiresAt: reference.expiresAt, providerRef: reference.providerRef, providerStatus: reference.rawStatus?.slice(0, 60) ?? null },
      });
      if (count !== 1) return { applied: false, status: await this.statusOf(tx, ref) };
      await tx.eMISPaymentReference.create({
        data: { organizationId: ref.organizationId, paymentId: ref.paymentId, reference: reference.reference, entityCode: reference.entity, expiresAt: reference.expiresAt },
      });
      await tx.auditLog.create({
        data: {
          organizationId: ref.organizationId, actorType: "SYSTEM", action: "payment.reference_attached", entityType: "Payment", entityId: ref.paymentId,
          severity: "INFO", after: { status: "PENDING", entity: reference.entity, expiresAt: reference.expiresAt.toISOString() },
        },
      });
      return { applied: true, status: "PENDING" };
    });
  }

  closePayment(ref: PaymentRef & Pick<PaymentUnderWatch, "status">, to: "FAILED" | "EXPIRED", detail: { readonly code: string; readonly rawStatus: string | null }): Promise<PaymentChange> {
    return withTenant(system(ref.organizationId), async (tx) => {
      if (!isAwaitingConfirmation(ref.status)) return { applied: false, status: await this.statusOf(tx, ref) };
      // Só fecha no estado em que foi visto: uma referência guardada entretanto por outro pedido fica como está.
      const { count } = await tx.payment.updateMany({
        where: { id: ref.paymentId, organizationId: ref.organizationId, status: ref.status, paymentRequestId: { not: null } },
        data: {
          status: to, failureCode: detail.code.slice(0, 100), ...(to === "FAILED" ? { failedAt: new Date() } : {}),
          ...(detail.rawStatus !== null ? { providerStatus: detail.rawStatus.slice(0, 60) } : {}),
        },
      });
      if (count !== 1) return { applied: false, status: await this.statusOf(tx, ref) };
      await tx.auditLog.create({
        data: {
          organizationId: ref.organizationId, actorType: "SYSTEM", action: to === "FAILED" ? "payment.failed" : "payment.expired", entityType: "Payment",
          entityId: ref.paymentId, severity: "INFO", after: { status: to, code: detail.code.slice(0, 100) },
        },
      });
      return { applied: true, status: to };
    });
  }

  capturePayment(ref: PaymentRef, detail: { readonly providerRef: string | null; readonly rawStatus: string | null; readonly feeMinor: bigint }): Promise<CaptureChange> {
    const org = ref.organizationId;
    const fee = detail.feeMinor;
    if (fee < 0n) throw new Error("Comissão negativa.");
    return withTenant(system(org), async (tx) => {
      // Só um pagamento ainda por confirmar passa a confirmado: quem chega segundo não muda nada. A comissão fica no
      // pagamento (líquido = montante − comissão; a base recusa uma comissão maior do que o montante).
      const captured = await tx.$queryRaw<{ paymentRequestId: string; amountMinor: bigint; currency: string; merchantRef: string | null }[]>`
        UPDATE "Payment"
           SET "status" = 'CAPTURED', "capturedAt" = now(), "feeMinor" = ${fee}, "netMinor" = "amountMinor" - ${fee},
               "providerRef" = coalesce(${detail.providerRef}::text, "providerRef"), "providerStatus" = ${detail.rawStatus?.slice(0, 60) ?? null}::text,
               "updatedAt" = now()
         WHERE "id" = ${ref.paymentId} AND "organizationId" = ${org} AND "status" IN ('INITIATED', 'PENDING') AND "paymentRequestId" IS NOT NULL
        RETURNING "paymentRequestId", "amountMinor", "currency", "merchantRef"`;
      const payment = captured[0];
      if (payment === undefined) {
        const current = await tx.payment.findFirstOrThrow({ where: { id: ref.paymentId, organizationId: org }, select: { status: true, paymentRequest: { select: { status: true } } } });
        if (current.paymentRequest === null) throw new Error("Pagamento sem pedido de pagamento.");
        return { applied: false, status: current.status, requestStatus: current.paymentRequest.status, alert: null };
      }
      const settled = await settleCaptured(tx, org, {
        paymentId: ref.paymentId, paymentRequestId: payment.paymentRequestId, amountMinor: payment.amountMinor, currency: payment.currency,
        merchantRef: payment.merchantRef, fee, method: "REFERENCE", slip: null, by: null,
      });
      return { applied: true, status: "CAPTURED", ...settled };
    });
  }
}

interface CapturedPayment {
  readonly paymentId: string;
  readonly paymentRequestId: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly merchantRef: string | null;
  readonly fee: bigint;
  readonly method: RequestPaymentMethod;
  readonly slip: string | null;
  /** Quem confirmou ao balcão (cash ou TPA). `null` quando foi o verificador, depois de consultar o gateway. */
  readonly by: { readonly actor: Actor; readonly request: StorageRequestContext } | null;
}

const LEDGER_TEXT: Readonly<Record<RequestPaymentMethod, string>> = {
  REFERENCE: "Pagamento recebido por referência",
  CASH: "Pagamento recebido em cash",
  POS_TERMINAL: "Pagamento recebido por TPA",
};

/**
 * O que se segue a um pagamento confirmado, seja pelo verificador seja ao balcão, na transacção de quem confirmou:
 * crédito (e comissão) no livro-razão, pedido pago (ou alerta), AuditLog, evento PaymentCaptured, aviso ao
 * Financeiro e comprovativo na fila.
 */
async function settleCaptured(tx: TenantClient, org: string, payment: CapturedPayment): Promise<{ readonly requestStatus: PaymentRequestStatus; readonly alert: CaptureAlert | null }> {
  const fee = payment.fee;
  const by = payment.by;
  // Bloqueia o pedido: um cancelamento em paralelo acaba antes ou espera por esta confirmação.
  const locked = await tx.$queryRaw<{ status: PaymentRequestStatus; amountMinor: bigint; currency: string; projectId: string | null; clientId: string; description: string }[]>`
    SELECT "status"::text AS "status", "amountMinor", "currency", "projectId", "clientId", "description" FROM "PaymentRequest"
     WHERE "id" = ${payment.paymentRequestId} AND "organizationId" = ${org} FOR UPDATE`;
  const request = locked[0];
  if (request === undefined) throw new Error("Pedido de pagamento em falta.");
  const forLedger = { id: payment.paymentRequestId, amountMinor: request.amountMinor, currency: request.currency, projectId: request.projectId };
  const paid = { id: payment.paymentId, amountMinor: payment.amountMinor, currency: payment.currency };
  await tx.ledgerEntry.create({ data: ledgerData(org, requestCredit(forLedger, paid), LEDGER_TEXT[payment.method], by?.actor.userId ?? null) });
  if (fee > 0n) {
    await tx.ledgerEntry.create({ data: ledgerData(org, requestFee(forLedger, paid, fee), "Comissão do gateway (referência)", null) });
  }
  const after = requestAfterCapture(request.status);
  if (after.status !== request.status) {
    await tx.paymentRequest.updateMany({ where: { id: payment.paymentRequestId, organizationId: org, status: "OPEN" }, data: { status: after.status } });
  }
  const alert = after.alert ?? null;
  const facts = {
    paymentRequestId: payment.paymentRequestId, amountMinor: payment.amountMinor.toString(), feeMinor: fee.toString(), currency: payment.currency,
    requestStatus: after.status, alert, method: payment.method,
  };
  await tx.auditLog.create({
    data: by === null
      ? {
        organizationId: org, actorType: "SYSTEM", action: "payment.captured", entityType: "Payment", entityId: payment.paymentId,
        severity: alert === null ? "NOTICE" : "CRITICAL", after: facts,
      }
      : {
        // ADR-049 D4: dar por recebido sem fornecedor que confirme (payment:override). Quem, quando e o talão.
        organizationId: org, actorId: by.actor.userId, actorType: "USER", action: "payment.manual_confirmed", entityType: "Payment",
        entityId: payment.paymentId, severity: "CRITICAL",
        reason: payment.method === "POS_TERMINAL" ? `Pago por TPA ao balcão, talão n.º ${payment.slip ?? ""}` : "Pago em cash ao balcão",
        after: { ...facts, slip: payment.slip }, ...requestMeta(by.request),
      },
  });
  await tx.domainEvent.create({
    data: {
      organizationId: org, eventType: "PaymentCaptured", aggregateType: "Payment", aggregateId: payment.paymentId,
      payload: {
        paymentId: payment.paymentId, paymentRequestId: payment.paymentRequestId, clientId: request.clientId, projectId: request.projectId,
        amountMinor: payment.amountMinor.toString(), feeMinor: fee.toString(), currency: payment.currency, requestStatus: after.status, alert,
        method: payment.method,
      },
    },
  });

  // D6: o aviso ao Financeiro (sem nenhum, aos titulares, como o «Pronto a facturar» do ADR-037 F5) e o
  // comprovativo ao cliente, na fila. Gravam-se aqui para não se perderem: o e-mail sai pela tarefa periódica.
  const client = await tx.client.findFirstOrThrow({ where: { id: request.clientId, organizationId: org }, select: { name: true, email: true } });
  // Ao balcão (ADR-049), quem registou já sabe: o aviso vai para os outros, e é ele o autor (a base exige-o).
  const others = (ids: string[]) => ids.filter((userId) => userId !== by?.actor.userId);
  let recipients = others(await activeMembers(tx, org, "FINANCE_MANAGER"));
  if (recipients.length === 0) recipients = others(await activeMembers(tx, org, "OWNER"));
  if (recipients.length > 0) {
    const notice = financeCaptureNotice({
      clientName: client.name, description: request.description, amountMinor: payment.amountMinor, currency: payment.currency, alert, method: payment.method,
    });
    await tx.teamNotification.createMany({
      data: recipients.map((recipientId) => ({
        organizationId: org, recipientId, actorId: by?.actor.userId ?? null, kind: "READY_TO_INVOICE" as const, title: notice.title, body: notice.body,
        entityType: "PaymentRequest", entityId: payment.paymentRequestId,
      })),
    });
  }
  const reference = payment.method === "REFERENCE"
    ? await tx.eMISPaymentReference.findFirst({ where: { paymentId: payment.paymentId, organizationId: org }, select: { entityCode: true, reference: true } })
    : null;
  await tx.notificationEvent.createMany({
    data: [{
      organizationId: org, channel: "EMAIL", eventType: RECEIPT_EVENT, entityType: "Payment", entityId: payment.paymentId,
      recipient: client.email.trim().slice(0, 320),
      payload: {
        paymentRequestId: payment.paymentRequestId, clientName: client.name, description: request.description,
        amountMinor: payment.amountMinor.toString(), currency: payment.currency, capturedAt: new Date().toISOString(),
        receiptNumber: payment.merchantRef, entity: reference?.entityCode ?? null, reference: reference?.reference ?? null,
        method: payment.method, slip: payment.slip,
      },
    }],
    skipDuplicates: true,
  });
  return { requestStatus: after.status, alert };
}

/** Utilizadores activos da organização com este papel (para os avisos de sistema). */
async function activeMembers(tx: TenantClient, organizationId: string, role: "FINANCE_MANAGER" | "OWNER"): Promise<string[]> {
  const rows = await tx.membership.findMany({ where: { organizationId, role, isActive: true, user: { deletedAt: null } }, select: { userId: true } });
  return [...new Set(rows.map((r) => r.userId))];
}

/**
 * Alertas de dinheiro: ficam no AuditLog da organização, com gravidade crítica, e numa linha de registo sem
 * segredos nem contactos. Um alerta por pagamento e por tipo: a tarefa periódica volta ao mesmo pagamento de 5 em
 * 5 minutos, e o problema que continua por resolver não enche a auditoria de linhas iguais. Um alerta que não
 * se consegue gravar não pode parar a verificação: fica no registo.
 */
export class AuditPaymentAlerts implements PaymentAlerts {
  async raise(alert: { readonly kind: PaymentAlertKind; readonly organizationId: string; readonly paymentId: string; readonly merchantRef: string }): Promise<void> {
    try {
      const recorded = await withTenant(system(alert.organizationId), async (tx) => {
        const already = await tx.auditLog.findFirst({
          where: { organizationId: alert.organizationId, action: "payment.alert", entityType: "Payment", entityId: alert.paymentId, after: { path: ["kind"], equals: alert.kind } },
          select: { id: true },
        });
        if (already !== null) return false;
        await tx.auditLog.create({
          data: {
            organizationId: alert.organizationId, actorType: "SYSTEM", action: "payment.alert", entityType: "Payment", entityId: alert.paymentId,
            severity: "CRITICAL", after: { kind: alert.kind, merchantRef: alert.merchantRef },
          },
        });
        return true;
      });
      if (recorded) console.error(JSON.stringify({ level: "error", event: "payment.alert", kind: alert.kind, paymentId: alert.paymentId, merchantRef: alert.merchantRef }));
    } catch {
      console.error(JSON.stringify({ level: "error", event: "payment.alert_not_recorded", kind: alert.kind, paymentId: alert.paymentId, merchantRef: alert.merchantRef }));
    }
  }
}
