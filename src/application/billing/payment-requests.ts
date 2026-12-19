// Pedidos de pagamento por referência (ADR-046 D2, D10, D11). Cash e TPA (ADR-049) estão em manual-payments.ts. O comercial cria o pedido no backoffice; o cliente
// paga pela entidade e referência, ou abre o link /pagar/<código>. Criar, cancelar e gerar outra referência
// pedem payment:request; ver pede payment:read com âmbito total. Quem autoriza é o caso de uso; a base volta a
// impor a organização (RLS) e as regras do pedido (migração 025).
//
// O montante é escrito por quem tem a permissão e fica guardado no servidor: nunca vem do browser de quem paga.
// Nenhum caso de uso daqui dá um pagamento por confirmado: isso é só do verificador (verify-payment.ts).
import { z } from "zod";
import type { StorageRequestContext } from "@/application/storage/ports";
import { GATEWAY_CURRENCY } from "@/domain/billing/gateway-amount";
import { merchantRefFromEntropy } from "@/domain/billing/merchant-ref";
import {
  CANCEL_REASON_MAX, CANCEL_REASON_MIN, REQUEST_DESCRIPTION_MAX, REQUEST_DESCRIPTION_MIN, canCancelRequest, canIssueNewReference, canRecordManualPayment,
  cleanRequestText, isValidCancelReason, newRequestViolations, normalizePayCode, parseAmountInput, payLink, publicFirstName, referenceDisplay,
  type PaymentRequestStatus, type ReferenceDisplay,
} from "@/domain/billing/payment-request";
import { isAwaitingConfirmation } from "@/domain/billing/payment-state";
import { scopeOf, type Actor } from "@/domain/identity/authorization";
import type {
  PaymentRequestDetail, PaymentRequestRow, PaymentUnderWatch, PaymentsDeps, PublicRequestRecord, ReferenceView, RequestTargets,
} from "./ports";
import { requestCharge, verifyPayment, type ChargeOutcome, type ReferenceIssue } from "./verify-payment";

export type PaymentsFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "invalid"; readonly fieldErrors: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly code: "not_found" }
  /** O pedido já está pago ou cancelado. */
  | { readonly ok: false; readonly code: "not_open" }
  | { readonly ok: false; readonly code: "conflict"; readonly message: string }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number };

export type PaymentsResult<T = object> = ({ readonly ok: true } & T) | PaymentsFailure;

export const PAYMENTS_ADMIN_RATE_LIMIT = { max: 30, windowSeconds: 60 } as const;
/** Página pública: por endereço IP. A página pergunta o estado de 5 em 5 segundos. */
export const PUBLIC_VIEW_RATE_LIMIT = { max: 60, windowSeconds: 60 } as const;
export const PUBLIC_STATUS_RATE_LIMIT = { max: 120, windowSeconds: 60 } as const;
export const REQUEST_LIST_LIMIT = 200;
/** Clientes e projectos oferecidos no formulário do pedido. */
export const REQUEST_TARGETS_LIMIT = 500;

export const FORBIDDEN = { ok: false, code: "forbidden" } as const;
export const NOT_FOUND = { ok: false, code: "not_found" } as const;
export const NOT_OPEN = { ok: false, code: "not_open" } as const;
export const KEY_REUSED = { ok: false, code: "conflict", message: "Este pedido já foi enviado com outros dados. Recarregue a página e tente outra vez." } as const;

export const ID = /^[A-Za-z0-9_-]{8,64}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,100}$/;
const REQUEST_STATUSES: readonly PaymentRequestStatus[] = ["OPEN", "PAID", "CANCELLED"];

/** Criar pedidos, cancelar e gerar outra referência (rbac.md: titular e Financeiro e comercial). */
export function canRequestPayments(actor: Pick<Actor, "role" | "grants">): boolean {
  return scopeOf(actor, "payment:request") === "all";
}

/** Dar um pagamento por recebido ao balcão, em cash ou TPA (ADR-049; rbac.md: titular e Financeiro). */
export function canOverridePayments(actor: Pick<Actor, "role" | "grants">): boolean {
  return scopeOf(actor, "payment:override") === "all";
}

/** Ver os pedidos de todos os clientes. O cliente do portal tem «own» e vê os seus pelo portal, não por aqui. */
export function canBrowsePayments(actor: Pick<Actor, "role" | "grants">): boolean {
  return scopeOf(actor, "payment:read") === "all";
}

export async function limited(deps: Pick<PaymentsDeps, "limiter">, actor: Actor): Promise<PaymentsFailure | null> {
  const hit = await deps.limiter.hit(`payments:admin:${actor.userId}`, PAYMENTS_ADMIN_RATE_LIMIT.max, PAYMENTS_ADMIN_RATE_LIMIT.windowSeconds);
  return hit.allowed ? null : { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// A forma do que entra (Zod, CLAUDE.md regra 14). As regras do pedido (descrição, montante, motivo) são do domínio.
export const idempotencyKeySchema = z.string().trim().regex(IDEMPOTENCY_KEY, "Recarregue a página e tente outra vez.");
const newRequestSchema = z.object({
  clientId: z.string().trim().regex(ID, "Escolha o cliente da lista."),
  projectId: z.string().trim().refine((v) => v === "" || ID.test(v), "Escolha o projecto da lista."),
  description: z.string().transform(cleanRequestText),
  amount: z.string(),
  idempotencyKey: idempotencyKeySchema,
});
const cancelSchema = z.object({ requestId: z.string().trim().regex(ID), reason: z.string().transform(cleanRequestText) });
const newReferenceSchema = z.object({ requestId: z.string().trim().regex(ID), idempotencyKey: idempotencyKeySchema });

export function fieldErrorsOf(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
  return fieldErrors;
}

// ── Criar ───────────────────────────────────────────────────────────────────────────────────────

export interface NewRequestInput {
  readonly clientId?: unknown;
  readonly projectId?: unknown;
  readonly description?: unknown;
  /** Em kwanzas, como o comercial escreve: «6 500» ou «6.500,50». */
  readonly amount?: unknown;
  /** Cabeçalho `Idempotency-Key` (CLAUDE.md, regra 5). */
  readonly idempotencyKey?: unknown;
}

export interface ReferenceResult {
  readonly reference: ReferenceView | null;
  /** Porque não há referência. O pedido fica criado na mesma: a dívida não depende da referência (D11). */
  readonly referenceIssue: ReferenceIssue | null;
}

export type CreateRequestResult = PaymentsResult<ReferenceResult & {
  readonly requestId: string;
  /** O link para o cliente. Só existe na primeira resposta: na base fica apenas o SHA-256 do código. */
  readonly link: string | null;
  readonly replayed: boolean;
}>;

async function currentReference(deps: Pick<PaymentsDeps, "store">, actor: Actor, requestId: string, paymentId: string): Promise<ReferenceView | null> {
  const detail = await deps.store.find(actor, requestId);
  return detail?.payments.find((p) => p.id === paymentId)?.reference ?? null;
}

/** A cobrança de um pagamento acabado de criar ou repetido. Repetido: consulta o gateway antes de pedir outra vez. */
async function chargeFor(deps: PaymentsDeps, actor: Actor, requestId: string, payment: PaymentUnderWatch, replayed: boolean): Promise<ChargeOutcome> {
  if (payment.status === "INITIATED") return requestCharge(deps, payment, { consultFirst: replayed });
  return { status: payment.status, reference: await currentReference(deps, actor, requestId, payment.paymentId), issue: null };
}

/** O que o formulário do pedido traz, validado. Partilhado com o pedido pago em cash ou TPA (ADR-049). */
export interface ParsedNewRequest {
  readonly clientId: string;
  readonly projectId: string | null;
  readonly description: string;
  readonly amountMinor: bigint;
  readonly idempotencyKey: string;
}

export function parseNewRequest(raw: NewRequestInput): { readonly ok: true; readonly value: ParsedNewRequest } | { readonly ok: false; readonly fieldErrors: Record<string, string> } {
  const parsed = newRequestSchema.safeParse({
    clientId: text(raw.clientId), projectId: text(raw.projectId), description: text(raw.description), amount: text(raw.amount),
    idempotencyKey: text(raw.idempotencyKey),
  });
  const fieldErrors = parsed.success ? {} : fieldErrorsOf(parsed.error);
  const description = cleanRequestText(text(raw.description));
  const amountMinor = parseAmountInput(text(raw.amount));
  if (amountMinor === null) fieldErrors.amount = "Montante inválido. Escreva, por exemplo, 6 500 ou 6 500,50.";
  for (const violation of newRequestViolations({ description, amountMinor: amountMinor ?? 1n, currency: GATEWAY_CURRENCY })) {
    if (violation === "DESCRIPTION_LENGTH") fieldErrors.description = `A descrição tem de ter entre ${REQUEST_DESCRIPTION_MIN} e ${REQUEST_DESCRIPTION_MAX} caracteres.`;
    if (violation === "AMOUNT_NOT_POSITIVE") fieldErrors.amount = "O montante tem de ser maior do que zero.";
  }
  if (!parsed.success || amountMinor === null || Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  const { clientId, projectId, idempotencyKey } = parsed.data;
  return { ok: true, value: { clientId, projectId: projectId === "" ? null : projectId, description, amountMinor, idempotencyKey } };
}

export async function createPaymentRequest(deps: PaymentsDeps, actor: Actor, raw: NewRequestInput, request: StorageRequestContext): Promise<CreateRequestResult> {
  if (!canRequestPayments(actor)) return FORBIDDEN;
  const parsed = parseNewRequest(raw);
  if (!parsed.ok) return { ok: false, code: "invalid", fieldErrors: parsed.fieldErrors };

  const blocked = await limited(deps, actor);
  if (blocked) return blocked;

  const code = deps.codes.create();
  const opened = await deps.store.openRequest(actor, {
    ...parsed.value, currency: GATEWAY_CURRENCY, codeHash: code.hash, merchantRef: merchantRefFromEntropy(deps.entropy.bytes(16)),
  }, request);
  if (opened.outcome === "client_not_found") return { ok: false, code: "invalid", fieldErrors: { clientId: "Escolha o cliente da lista." } };
  if (opened.outcome === "project_not_found") return { ok: false, code: "invalid", fieldErrors: { projectId: "Este projecto não é do cliente escolhido." } };
  if (opened.outcome === "key_reused") return KEY_REUSED;

  const replayed = opened.outcome === "replayed";
  const charge = await chargeFor(deps, actor, opened.requestId, opened.payment, replayed);
  return {
    ok: true, requestId: opened.requestId, replayed, link: replayed ? null : payLink(deps.siteUrl, code.code),
    reference: charge.reference, referenceIssue: charge.issue,
  };
}

// ── Cancelar ────────────────────────────────────────────────────────────────────────────────────

export interface CancelRequestInput {
  readonly requestId?: unknown;
  readonly reason?: unknown;
}

/**
 * Cancela um pedido por pagar, com motivo: entra o estorno do débito e a dívida desaparece. A referência já dada
 * ao cliente continua a poder ser paga no banco até expirar; se for paga, o verificador regista o crédito e alerta.
 */
export async function cancelPaymentRequest(deps: PaymentsDeps, actor: Actor, raw: CancelRequestInput, request: StorageRequestContext): Promise<PaymentsResult> {
  if (!canRequestPayments(actor)) return FORBIDDEN;
  const parsed = cancelSchema.safeParse({ requestId: text(raw.requestId), reason: text(raw.reason) });
  if (!parsed.success) return NOT_FOUND;
  const { requestId, reason } = parsed.data;
  if (!isValidCancelReason(reason)) {
    return { ok: false, code: "invalid", fieldErrors: { reason: `Escreva o motivo, com ${CANCEL_REASON_MIN} a ${CANCEL_REASON_MAX} caracteres.` } };
  }
  const blocked = await limited(deps, actor);
  if (blocked) return blocked;
  const outcome = await deps.store.cancelRequest(actor, requestId, reason, request);
  if (outcome === "not_found") return NOT_FOUND;
  if (outcome === "not_open") return NOT_OPEN;
  return { ok: true };
}

// ── Outra referência no mesmo pedido (D11) ──────────────────────────────────────────────────────

export interface NewReferenceInput {
  readonly requestId?: unknown;
  readonly idempotencyKey?: unknown;
}

export type NewReferenceOutcome =
  /** Há uma referência nova para dar ao cliente. */
  | "issued"
  /** A referência actual ainda se pode pagar: não se gera outra. */
  | "reference_active"
  /** Ao verificar, o pedido já estava pago. */
  | "already_paid"
  /** O gateway não deu a referência. Ver `referenceIssue`. */
  | "no_reference";

export type NewReferenceResult = PaymentsResult<ReferenceResult & { readonly outcome: NewReferenceOutcome }>;

function fromCharge(charge: ChargeOutcome): NewReferenceResult {
  if (charge.status === "CAPTURED") return { ok: true, outcome: "already_paid", reference: null, referenceIssue: null };
  return { ok: true, outcome: charge.reference !== null ? "issued" : "no_reference", reference: charge.reference, referenceIssue: charge.issue };
}

/**
 * Gera outra referência num pedido por pagar. Antes de criar outro pagamento, o que estiver em curso é
 * verificado no gateway: pode já estar pago, pode ainda estar válido, ou pode ter ficado a meio e ser retomado
 * com o mesmo identificador. Só um pagamento por pedido pode estar em curso.
 */
export async function issueNewReference(deps: PaymentsDeps, actor: Actor, raw: NewReferenceInput, request: StorageRequestContext): Promise<NewReferenceResult> {
  if (!canRequestPayments(actor)) return FORBIDDEN;
  const parsed = newReferenceSchema.safeParse({ requestId: text(raw.requestId), idempotencyKey: text(raw.idempotencyKey) });
  if (!parsed.success) {
    const fieldErrors = fieldErrorsOf(parsed.error);
    return "requestId" in fieldErrors ? NOT_FOUND : { ok: false, code: "invalid", fieldErrors };
  }
  const { requestId, idempotencyKey } = parsed.data;
  const blocked = await limited(deps, actor);
  if (blocked) return blocked;

  let detail = await deps.store.find(actor, requestId);
  if (detail === null) return NOT_FOUND;
  if (detail.status !== "OPEN") return NOT_OPEN;

  const inCourse = detail.payments.find((p) => isAwaitingConfirmation(p.status));
  if (inCourse !== undefined) {
    const watch = await deps.store.findWatch({ paymentId: inCourse.id });
    if (watch !== null && watch.status === "INITIATED") return fromCharge(await requestCharge(deps, watch, { consultFirst: true }));
    if (watch !== null) await verifyPayment(deps, watch, { throttle: false });
    detail = await deps.store.find(actor, requestId);
    if (detail === null) return NOT_FOUND;
    if (detail.status === "PAID") return { ok: true, outcome: "already_paid", reference: null, referenceIssue: null };
    if (detail.status !== "OPEN") return NOT_OPEN;
  }

  if (!canIssueNewReference(detail.status, detail.payments.map((p) => p.status))) {
    const current = detail.payments.find((p) => isAwaitingConfirmation(p.status));
    return { ok: true, outcome: "reference_active", reference: current?.reference ?? null, referenceIssue: null };
  }

  const added = await deps.store.addPayment(actor, requestId, { merchantRef: merchantRefFromEntropy(deps.entropy.bytes(16)), idempotencyKey }, request);
  switch (added.outcome) {
    case "not_found": return NOT_FOUND;
    case "not_open": return NOT_OPEN;
    case "key_reused": return KEY_REUSED;
    case "payment_in_course": return { ok: false, code: "conflict", message: "Já há uma referência em curso neste pedido." };
    case "created": return fromCharge(await requestCharge(deps, added.payment, { consultFirst: false }));
    case "replayed": return fromCharge(await chargeFor(deps, actor, requestId, added.payment, true));
  }
}

// ── Formulário do pedido ────────────────────────────────────────────────────────────────────────

/** Os clientes e, com um cliente escolhido (e válido), os seus projectos. Só para quem cria pedidos. */
export async function newRequestTargets(
  deps: Pick<PaymentsDeps, "store">, actor: Actor, rawClientId: unknown,
): Promise<PaymentsResult<{ targets: RequestTargets; clientId: string | null; canTakeManualPayment: boolean }>> {
  if (!canRequestPayments(actor)) return FORBIDDEN;
  const raw = text(rawClientId).trim();
  const wanted = ID.test(raw) ? raw : null;
  const targets = await deps.store.requestTargets(actor, wanted, REQUEST_TARGETS_LIMIT);
  // Um id que não é de um cliente da lista não chega aos projectos.
  const clientId = wanted !== null && targets.clients.some((c) => c.id === wanted) ? wanted : null;
  return {
    ok: true, targets: clientId === null ? { clients: targets.clients, projects: [] } : targets, clientId, canTakeManualPayment: canOverridePayments(actor),
  };
}

// ── Ver (backoffice) ────────────────────────────────────────────────────────────────────────────

export interface ListRequestsInput {
  readonly status?: unknown;
  readonly clientId?: unknown;
}

export async function listPaymentRequests(deps: Pick<PaymentsDeps, "store">, actor: Actor, raw: ListRequestsInput): Promise<PaymentsResult<{ rows: readonly PaymentRequestRow[] }>> {
  if (!canBrowsePayments(actor)) return FORBIDDEN;
  const status = REQUEST_STATUSES.find((s) => s === text(raw.status)) ?? null;
  const clientId = text(raw.clientId).trim();
  const rows = await deps.store.list(actor, { status, clientId: ID.test(clientId) ? clientId : null }, REQUEST_LIST_LIMIT);
  return { ok: true, rows };
}

export type RequestView = PaymentRequestDetail & {
  readonly referenceState: ReferenceDisplay;
  /** O que o ecrã pode oferecer a quem tem payment:request. Não protege nada: os casos de uso voltam a decidir. */
  readonly canCancel: boolean;
  readonly canIssueNewReference: boolean;
  /** Dar por pago em cash ou TPA (ADR-049): titular e Financeiro, num pedido por pagar. */
  readonly canRecordManualPayment: boolean;
};

export async function readPaymentRequest(deps: Pick<PaymentsDeps, "store" | "clock">, actor: Actor, requestId: string): Promise<PaymentsResult<{ request: RequestView }>> {
  if (!canBrowsePayments(actor)) return FORBIDDEN;
  if (!ID.test(requestId)) return NOT_FOUND;
  const detail = await deps.store.find(actor, requestId);
  if (detail === null) return NOT_FOUND;
  const manages = canRequestPayments(actor);
  return {
    ok: true,
    request: {
      ...detail,
      referenceState: referenceDisplay(detail.payments[0] ?? null, deps.clock.now()),
      canCancel: manages && canCancelRequest(detail.status),
      canIssueNewReference: manages && canIssueNewReference(detail.status, detail.payments.map((p) => p.status)),
      canRecordManualPayment: manages && canOverridePayments(actor) && canRecordManualPayment(detail.status),
    },
  };
}

// ── Página pública /pagar/<código> ──────────────────────────────────────────────────────────────

export type PublicRequestState = "open" | "paid" | "cancelled";

/** Tudo o que a página pública mostra. Só o primeiro nome do cliente; nunca o NIF, o e-mail nem o telefone. */
export interface PublicRequestView {
  readonly firstName: string;
  readonly description: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly state: PublicRequestState;
  readonly referenceState: ReferenceDisplay;
  /** Os dados para pagar: só num pedido por pagar com a referência dentro da validade. */
  readonly reference: ReferenceView | null;
}

export type PublicFailure =
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number };

const STATE: Readonly<Record<PaymentRequestStatus, PublicRequestState>> = { OPEN: "open", PAID: "paid", CANCELLED: "cancelled" };

function publicView(record: PublicRequestRecord, now: Date): PublicRequestView {
  const open = record.status === "OPEN";
  const referenceState = open ? referenceDisplay(record.lastPayment, now) : "none";
  return {
    firstName: publicFirstName(record.clientName), description: record.description, amountMinor: record.amountMinor, currency: record.currency,
    state: STATE[record.status], referenceState,
    reference: referenceState === "active" ? record.lastPayment?.reference ?? null : null,
  };
}

async function publicRecord(
  deps: Pick<PaymentsDeps, "store" | "limiter" | "codes">, rawCode: string, ip: string | null, scope: "view" | "status",
): Promise<{ readonly ok: true; readonly record: PublicRequestRecord; readonly codeHash: string } | PublicFailure> {
  const limit = scope === "view" ? PUBLIC_VIEW_RATE_LIMIT : PUBLIC_STATUS_RATE_LIMIT;
  const hit = await deps.limiter.hit(`payments:public:${scope}:${ip ?? "unknown"}`, limit.max, limit.windowSeconds);
  if (!hit.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };
  const code = normalizePayCode(rawCode);
  if (code === null) return NOT_FOUND;
  const codeHash = deps.codes.hash(code);
  const record = await deps.store.publicView(codeHash);
  return record === null ? NOT_FOUND : { ok: true, record, codeHash };
}

export async function viewPublicRequest(
  deps: Pick<PaymentsDeps, "store" | "limiter" | "codes" | "clock">, rawCode: string, ip: string | null,
): Promise<{ readonly ok: true; readonly view: PublicRequestView } | PublicFailure> {
  const found = await publicRecord(deps, rawCode, ip, "view");
  if (!found.ok) return found;
  return { ok: true, view: publicView(found.record, deps.clock.now()) };
}

/**
 * O estado, para a página se actualizar sozinha. Enquanto o pedido está por pagar com um pagamento em curso,
 * chama o verificador, que consulta o gateway no máximo uma vez de 10 em 10 segundos por pagamento. Resposta
 * mínima: só o estado do pedido e o da referência.
 */
export async function publicRequestStatus(
  deps: Pick<PaymentsDeps, "store" | "gateway" | "limiter" | "codes" | "clock" | "alerts">, rawCode: string, ip: string | null,
): Promise<{ readonly ok: true; readonly state: PublicRequestState; readonly referenceState: ReferenceDisplay } | PublicFailure> {
  const found = await publicRecord(deps, rawCode, ip, "status");
  if (!found.ok) return found;
  let record = found.record;
  if (record.status === "OPEN" && record.watch !== null) {
    const verified = await verifyPayment(deps, record.watch, { throttle: true });
    if (verified.outcome === "checked" && verified.changed) record = (await deps.store.publicView(found.codeHash)) ?? record;
  }
  const view = publicView(record, deps.clock.now());
  return { ok: true, state: view.state, referenceState: view.referenceState };
}
