// Base em memória para os testes da camada de aplicação dos pagamentos (ADR-046). Cumpre o contrato de
// `PaymentsStore` com as mesmas regras que a base real impõe na migração 025: a organização de quem pede, um só
// pagamento em curso por pedido, um débito por pedido, um crédito por pagamento, pedido pago ou cancelado é final.
// Cash e TPA (ADR-049, migração 032): só num pedido por pagar, já confirmados, um talão só uma vez.
// A base real tem os seus próprios testes em tests/db; aqui só se guarda o suficiente para os casos de uso.
import type {
  AddPaymentOutcome, CancelRequestOutcome, CaptureChange, GatewayNotice, GatewayNotices, ManualPayment, ManualPaymentOutcome, NewRequestDraft,
  NoticeReceipt, NoticeSettlement, OpenPaidRequestOutcome, OpenRequestOutcome, PaymentChange, PaymentRequestDetail, PaymentRequestFilters, PaymentRequestRow, PaymentUnderWatch, PaymentsStore,
  PublicRequestRecord, ReferenceToAttach, ReferenceView, RequestTargets,
} from "@/application/billing/ports";
import {
  canCancelRequest, canIssueNewReference, canRecordManualPayment, requestAfterCapture, requestCredit, requestDebit, requestDebitReversal, requestFee,
  type CaptureAlert, type PaymentRequestStatus, type RequestLedgerEntry, type RequestPaymentMethod,
} from "@/domain/billing/payment-request";
import { isAwaitingConfirmation, transition, type PaymentStatus } from "@/domain/billing/payment-state";
import type { Actor } from "@/domain/identity/authorization";

export interface MemoryClient { readonly id: string; readonly organizationId: string; readonly name: string }
export interface MemoryProject { readonly id: string; readonly organizationId: string; readonly clientId: string; readonly code: string }

export interface MemoryRequest {
  id: string;
  organizationId: string;
  clientId: string;
  projectId: string | null;
  description: string;
  amountMinor: bigint;
  currency: string;
  codeHash: string;
  status: PaymentRequestStatus;
  createdById: string;
  createdAt: Date;
  paidAt: Date | null;
  cancelledAt: Date | null;
  cancelledById: string | null;
  cancelReason: string | null;
}

export interface MemoryPayment {
  id: string;
  organizationId: string;
  requestId: string;
  status: PaymentStatus;
  merchantRef: string;
  idempotencyKey: string;
  amountMinor: bigint;
  currency: string;
  initiatedAt: Date;
  expiresAt: Date | null;
  capturedAt: Date | null;
  /** Comissão do gateway, gravada ao confirmar. */
  feeMinor?: bigint;
  failureCode: string | null;
  providerRef: string | null;
  reference: ReferenceView | null;
  /** Referência, cash ou TPA. Sem valor, referência. */
  method?: RequestPaymentMethod;
  confirmedById?: string | null;
}

export type MemoryLedgerEntry = RequestLedgerEntry & { readonly id: string; readonly organizationId: string };

export class MemoryPaymentsStore implements PaymentsStore {
  readonly requests = new Map<string, MemoryRequest>();
  readonly payments = new Map<string, MemoryPayment>();
  readonly ledger: MemoryLedgerEntry[] = [];
  readonly audit: { readonly action: string; readonly entityId: string; readonly actorId: string | null; readonly slip?: string | null }[] = [];
  readonly outbox: { readonly eventType: string; readonly paymentId: string; readonly requestId: string }[] = [];
  private sequence = 0;

  constructor(
    private readonly now: () => Date,
    private readonly clients: readonly MemoryClient[],
    private readonly projects: readonly MemoryProject[],
  ) {}

  private nextId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}-${String(this.sequence).padStart(6, "0")}`;
  }

  private watch(payment: MemoryPayment): PaymentUnderWatch {
    const request = this.requests.get(payment.requestId)!;
    return {
      paymentId: payment.id, organizationId: payment.organizationId, requestId: payment.requestId, status: payment.status,
      amountMinor: payment.amountMinor, currency: payment.currency, merchantRef: payment.merchantRef,
      initiatedAt: payment.initiatedAt, expiresAt: payment.expiresAt, description: request.description,
    };
  }

  private paymentsOf(requestId: string): MemoryPayment[] {
    return [...this.payments.values()].filter((p) => p.requestId === requestId).reverse();
  }

  private row(request: MemoryRequest): PaymentRequestRow {
    const project = this.projects.find((p) => p.id === request.projectId);
    return {
      id: request.id, clientId: request.clientId, clientName: this.clients.find((c) => c.id === request.clientId)!.name,
      projectId: request.projectId, projectCode: project?.code ?? null, description: request.description, amountMinor: request.amountMinor,
      currency: request.currency, status: request.status, createdAt: request.createdAt, paidAt: request.paidAt, cancelledAt: request.cancelledAt,
    };
  }

  private newPayment(request: MemoryRequest, input: { readonly merchantRef: string; readonly idempotencyKey: string }): MemoryPayment {
    if ([...this.payments.values()].some((p) => p.merchantRef === input.merchantRef)) throw new Error("merchantRef repetido");
    const payment: MemoryPayment = {
      id: this.nextId("payment"), organizationId: request.organizationId, requestId: request.id, status: "INITIATED",
      merchantRef: input.merchantRef, idempotencyKey: input.idempotencyKey, amountMinor: request.amountMinor, currency: request.currency,
      initiatedAt: this.now(), expiresAt: null, capturedAt: null, failureCode: null, providerRef: null, reference: null,
    };
    this.payments.set(payment.id, payment);
    return payment;
  }

  private byKey(actor: Actor, idempotencyKey: string): MemoryPayment | undefined {
    return [...this.payments.values()].find((p) => p.organizationId === actor.organizationId && p.idempotencyKey === idempotencyKey);
  }

  async list(actor: Actor, filters: PaymentRequestFilters, limit: number): Promise<readonly PaymentRequestRow[]> {
    return [...this.requests.values()]
      .filter((r) => r.organizationId === actor.organizationId)
      .filter((r) => filters.status === null || r.status === filters.status)
      .filter((r) => filters.clientId === null || r.clientId === filters.clientId)
      .reverse().slice(0, limit).map((r) => this.row(r));
  }

  async requestTargets(actor: Actor, clientId: string | null, limit: number): Promise<RequestTargets> {
    const clients = this.clients.filter((c) => c.organizationId === actor.organizationId)
      .map((c) => ({ id: c.id, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
    const projects = clientId === null ? [] : this.projects
      .filter((p) => p.organizationId === actor.organizationId && p.clientId === clientId)
      .map((p) => ({ id: p.id, code: p.code, name: p.code })).slice(0, limit);
    return { clients, projects };
  }

  async find(actor: Actor, requestId: string): Promise<PaymentRequestDetail | null> {
    const request = this.requests.get(requestId);
    if (request === undefined || request.organizationId !== actor.organizationId) return null;
    return {
      ...this.row(request), createdByName: request.createdById, cancelledByName: request.cancelledById, cancelReason: request.cancelReason,
      payments: this.paymentsOf(request.id).map((p) => ({
        id: p.id, status: p.status, merchantRef: p.merchantRef, initiatedAt: p.initiatedAt, expiresAt: p.expiresAt, capturedAt: p.capturedAt, reference: p.reference,
        method: p.method ?? "REFERENCE", slip: p.method === "POS_TERMINAL" ? p.providerRef : null, confirmedByName: p.confirmedById ?? null,
      })),
    };
  }

  async openRequest(actor: Actor, draft: NewRequestDraft): Promise<OpenRequestOutcome> {
    const repeated = this.byKey(actor, draft.idempotencyKey);
    if (repeated !== undefined) {
      const existing = this.requests.get(repeated.requestId)!;
      const first = this.paymentsOf(existing.id).at(-1);
      const same = first?.id === repeated.id && existing.clientId === draft.clientId && existing.projectId === draft.projectId
        && existing.description === draft.description && existing.amountMinor === draft.amountMinor && existing.currency === draft.currency;
      return same ? { outcome: "replayed", requestId: existing.id, payment: this.watch(repeated) } : { outcome: "key_reused" };
    }
    const client = this.clients.find((c) => c.id === draft.clientId && c.organizationId === actor.organizationId);
    if (client === undefined) return { outcome: "client_not_found" };
    if (draft.projectId !== null && !this.projects.some((p) => p.id === draft.projectId && p.organizationId === actor.organizationId && p.clientId === client.id)) {
      return { outcome: "project_not_found" };
    }
    const request: MemoryRequest = {
      id: this.nextId("request"), organizationId: actor.organizationId, clientId: client.id, projectId: draft.projectId, description: draft.description,
      amountMinor: draft.amountMinor, currency: draft.currency, codeHash: draft.codeHash, status: "OPEN", createdById: actor.userId,
      createdAt: this.now(), paidAt: null, cancelledAt: null, cancelledById: null, cancelReason: null,
    };
    this.requests.set(request.id, request);
    this.ledger.push({ ...requestDebit(request), id: this.nextId("ledger"), organizationId: request.organizationId });
    const payment = this.newPayment(request, draft);
    this.audit.push({ action: "payment_request.created", entityId: request.id, actorId: actor.userId });
    return { outcome: "created", requestId: request.id, payment: this.watch(payment) };
  }

  /** Cash ou TPA: o pagamento entra confirmado, com crédito, pedido pago e o registo de quem confirmou. */
  private manualCapture(actor: Actor, request: MemoryRequest, input: ManualPayment & { readonly merchantRef: string; readonly idempotencyKey: string }): MemoryPayment {
    const payment = this.newPayment(request, input);
    const slip = input.kind === "POS_TERMINAL" ? input.slip : null;
    Object.assign(payment, { status: "CAPTURED", capturedAt: this.now(), method: input.kind, providerRef: slip, confirmedById: actor.userId, feeMinor: 0n });
    this.ledger.push({ ...requestCredit(request, payment), id: this.nextId("ledger"), organizationId: payment.organizationId });
    Object.assign(request, { status: requestAfterCapture(request.status).status, paidAt: this.now() });
    this.audit.push({ action: "payment.manual_confirmed", entityId: payment.id, actorId: actor.userId, slip });
    this.outbox.push({ eventType: "PaymentCaptured", paymentId: payment.id, requestId: request.id });
    return payment;
  }

  private slipTaken(actor: Actor, input: ManualPayment): boolean {
    return input.kind === "POS_TERMINAL"
      && [...this.payments.values()].some((p) => p.organizationId === actor.organizationId && p.method === "POS_TERMINAL" && p.providerRef === input.slip);
  }

  async openPaidRequest(actor: Actor, draft: NewRequestDraft, manual: ManualPayment): Promise<OpenPaidRequestOutcome> {
    const repeated = this.byKey(actor, draft.idempotencyKey);
    if (repeated !== undefined) {
      const existing = this.requests.get(repeated.requestId)!;
      const same = existing.clientId === draft.clientId && existing.projectId === draft.projectId && existing.description === draft.description
        && existing.amountMinor === draft.amountMinor && repeated.method === manual.kind;
      return same ? { outcome: "replayed", requestId: existing.id, paymentId: repeated.id } : { outcome: "key_reused" };
    }
    if (this.slipTaken(actor, manual)) return { outcome: "slip_used" };
    const opened = await this.openRequest(actor, { ...draft, idempotencyKey: `${draft.idempotencyKey}-tmp`, merchantRef: `${draft.merchantRef}-tmp` });
    if (opened.outcome !== "created") return opened.outcome === "replayed" ? { outcome: "key_reused" } : opened;
    // O pedido em memória nasce com uma referência; para cash e TPA, tira-se e entra o pagamento confirmado.
    this.payments.delete(opened.payment.paymentId);
    const payment = this.manualCapture(actor, this.requests.get(opened.requestId)!, { ...manual, merchantRef: draft.merchantRef, idempotencyKey: draft.idempotencyKey });
    return { outcome: "created", requestId: opened.requestId, paymentId: payment.id };
  }

  async recordManualPayment(actor: Actor, requestId: string, input: ManualPayment & { readonly merchantRef: string; readonly idempotencyKey: string }): Promise<ManualPaymentOutcome> {
    const repeated = this.byKey(actor, input.idempotencyKey);
    if (repeated !== undefined) {
      return repeated.requestId === requestId && repeated.method === input.kind ? { outcome: "replayed", paymentId: repeated.id } : { outcome: "key_reused" };
    }
    const request = this.requests.get(requestId);
    if (request === undefined || request.organizationId !== actor.organizationId) return { outcome: "not_found" };
    if (!canRecordManualPayment(request.status)) return { outcome: "not_open" };
    if (this.slipTaken(actor, input)) return { outcome: "slip_used" };
    return { outcome: "recorded", paymentId: this.manualCapture(actor, request, input).id };
  }

  async addPayment(actor: Actor, requestId: string, input: { readonly merchantRef: string; readonly idempotencyKey: string }): Promise<AddPaymentOutcome> {
    const repeated = this.byKey(actor, input.idempotencyKey);
    if (repeated !== undefined) return repeated.requestId === requestId ? { outcome: "replayed", payment: this.watch(repeated) } : { outcome: "key_reused" };
    const request = this.requests.get(requestId);
    if (request === undefined || request.organizationId !== actor.organizationId) return { outcome: "not_found" };
    if (request.status !== "OPEN") return { outcome: "not_open" };
    if (!canIssueNewReference(request.status, this.paymentsOf(request.id).map((p) => p.status))) return { outcome: "payment_in_course" };
    const payment = this.newPayment(request, input);
    this.audit.push({ action: "payment_request.reference_requested", entityId: request.id, actorId: actor.userId });
    return { outcome: "created", payment: this.watch(payment) };
  }

  async cancelRequest(actor: Actor, requestId: string, reason: string): Promise<CancelRequestOutcome> {
    const request = this.requests.get(requestId);
    if (request === undefined || request.organizationId !== actor.organizationId) return "not_found";
    if (!canCancelRequest(request.status) || this.paymentsOf(request.id).some((p) => p.status === "CAPTURED")) return "not_open";
    const debit = this.ledger.find((e) => e.paymentRequestId === request.id && e.entryType === "PAYMENT_REQUESTED")!;
    this.ledger.push({ ...requestDebitReversal(debit), id: this.nextId("ledger"), organizationId: request.organizationId });
    Object.assign(request, { status: "CANCELLED", cancelledAt: this.now(), cancelledById: actor.userId, cancelReason: reason });
    this.audit.push({ action: "payment_request.cancelled", entityId: request.id, actorId: actor.userId });
    return "ok";
  }

  async findWatch(by: { readonly paymentId: string } | { readonly merchantRef: string }): Promise<PaymentUnderWatch | null> {
    const payment = "paymentId" in by ? this.payments.get(by.paymentId) : [...this.payments.values()].find((p) => p.merchantRef === by.merchantRef);
    return payment === undefined ? null : this.watch(payment);
  }

  async findProviderRef(ref: Pick<PaymentUnderWatch, "paymentId" | "organizationId">): Promise<string | null> {
    const payment = this.payments.get(ref.paymentId);
    return payment === undefined || payment.organizationId !== ref.organizationId ? null : payment.providerRef;
  }

  async listAwaiting(limit: number): Promise<readonly PaymentUnderWatch[]> {
    return [...this.payments.values()].filter((p) => isAwaitingConfirmation(p.status)).slice(0, limit).map((p) => this.watch(p));
  }

  async publicView(codeHash: string): Promise<PublicRequestRecord | null> {
    const request = [...this.requests.values()].find((r) => r.codeHash === codeHash);
    if (request === undefined) return null;
    const payments = this.paymentsOf(request.id);
    const last = payments[0] ?? null;
    const inCourse = payments.find((p) => isAwaitingConfirmation(p.status));
    return {
      clientName: this.clients.find((c) => c.id === request.clientId)!.name, description: request.description, amountMinor: request.amountMinor,
      currency: request.currency, status: request.status,
      lastPayment: last === null ? null : { status: last.status, expiresAt: last.expiresAt, reference: last.reference },
      watch: inCourse === undefined ? null : this.watch(inCourse),
    };
  }

  private change(ref: Pick<PaymentUnderWatch, "paymentId" | "organizationId">, to: PaymentStatus, apply: (payment: MemoryPayment) => void): PaymentChange {
    const payment = this.payments.get(ref.paymentId);
    if (payment === undefined || payment.organizationId !== ref.organizationId) throw new Error("pagamento desconhecido");
    if (!isAwaitingConfirmation(payment.status) || payment.status === to) return { applied: false, status: payment.status };
    payment.status = transition(payment.status, to).status;
    apply(payment);
    return { applied: true, status: payment.status };
  }

  async attachReference(ref: Pick<PaymentUnderWatch, "paymentId" | "organizationId">, reference: ReferenceToAttach): Promise<PaymentChange> {
    if (this.payments.get(ref.paymentId)?.status !== "INITIATED") return { applied: false, status: this.payments.get(ref.paymentId)!.status };
    return this.change(ref, "PENDING", (payment) => {
      payment.reference = { entity: reference.entity, reference: reference.reference, expiresAt: reference.expiresAt };
      payment.expiresAt = reference.expiresAt;
      payment.providerRef = reference.providerRef;
    });
  }

  async closePayment(ref: Pick<PaymentUnderWatch, "paymentId" | "organizationId" | "status">, to: "FAILED" | "EXPIRED", detail: { readonly code: string; readonly rawStatus: string | null }): Promise<PaymentChange> {
    const current = this.payments.get(ref.paymentId)!.status;
    if (current !== ref.status) return { applied: false, status: current };
    return this.change(ref, to, (payment) => {
      payment.failureCode = detail.code;
    });
  }

  async capturePayment(ref: Pick<PaymentUnderWatch, "paymentId" | "organizationId">, detail: { readonly providerRef: string | null; readonly feeMinor: bigint }): Promise<CaptureChange> {
    let alert: CaptureAlert | null = null;
    const changed = this.change(ref, "CAPTURED", (payment) => {
      const request = this.requests.get(payment.requestId)!;
      if (this.ledger.some((e) => e.paymentId === payment.id && e.entryType === "PAYMENT_RECEIVED")) throw new Error("crédito repetido");
      this.ledger.push({ ...requestCredit(request, payment), id: this.nextId("ledger"), organizationId: payment.organizationId });
      if (detail.feeMinor > 0n) {
        this.ledger.push({ ...requestFee(request, payment, detail.feeMinor), id: this.nextId("ledger"), organizationId: payment.organizationId });
      }
      payment.feeMinor = detail.feeMinor;
      payment.capturedAt = this.now();
      payment.providerRef = detail.providerRef ?? payment.providerRef;
      const after = requestAfterCapture(request.status);
      alert = after.alert ?? null;
      if (after.status !== request.status) Object.assign(request, { status: after.status, paidAt: this.now() });
      this.audit.push({ action: "payment.captured", entityId: payment.id, actorId: null });
      this.outbox.push({ eventType: "PaymentCaptured", paymentId: payment.id, requestId: request.id });
    });
    return { ...changed, requestStatus: this.requests.get(this.payments.get(ref.paymentId)!.requestId)!.status, alert };
  }
}

export interface MemoryNotice {
  readonly eventId: string;
  readonly organizationId: string;
  readonly paymentId: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly sourceIp: string | null;
  attempts: number;
  processed: boolean;
  error: string | null;
}

/** Os avisos do gateway em memória: um por corpo recebido, como o índice único da base. */
export class MemoryGatewayNotices implements GatewayNotices {
  readonly rows: MemoryNotice[] = [];

  async record(payment: Pick<PaymentUnderWatch, "paymentId" | "organizationId">, notice: GatewayNotice): Promise<NoticeReceipt> {
    const existing = this.rows.find((row) => row.eventId === notice.eventId);
    if (existing !== undefined) {
      existing.attempts += 1;
      return { repeated: true, processed: existing.processed };
    }
    this.rows.push({ ...notice, organizationId: payment.organizationId, paymentId: payment.paymentId, attempts: 1, processed: false, error: null });
    return { repeated: false, processed: false };
  }

  async settle(payment: Pick<PaymentUnderWatch, "paymentId" | "organizationId">, eventId: string, result: NoticeSettlement): Promise<void> {
    const row = this.rows.find((r) => r.eventId === eventId && r.paymentId === payment.paymentId);
    if (row === undefined) return;
    if (result.processed) Object.assign(row, { processed: true, error: null });
    else row.error = result.error;
  }
}
