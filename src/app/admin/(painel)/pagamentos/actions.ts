"use server";
// Server actions dos pedidos de pagamento (ADR-046). Só traduzem o formulário para os casos de uso; as regras
// estão em src/application/billing/payment-requests.ts e na base (migrações 025 e 026). A chave de idempotência
// vem do formulário, gerada pelo servidor quando a página abre (CLAUDE.md regra 5).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  type NewReferenceOutcome, type PaymentsFailure, cancelPaymentRequest, createPaymentRequest, issueNewReference, readPaymentRequest,
} from "@/application/billing/payment-requests";
import type { ReferenceView } from "@/application/billing/ports";
import { formatRequestAmount, paymentMessage } from "@/domain/billing/payment-request";
import { formatDateTime } from "@/domain/portal/format";
import { paymentsDeps } from "@/infra/payments/container";
import { doneUrl } from "../../_lib/done-notice";
import { text } from "../../_lib/form";
import { requireStaff } from "../../_lib/guard";
import { requestContext } from "../../_lib/request";
import { REFERENCE_ISSUE_TEXT } from "./labels";

const OFF = "Os pagamentos estão desligados neste ambiente.";

function message(f: PaymentsFailure): string {
  switch (f.code) {
    case "forbidden": return "Não tem permissão para esta operação.";
    case "invalid": return "Corrija os campos assinalados.";
    case "not_found": return "O pedido já não existe.";
    case "not_open": return "Este pedido já está pago ou cancelado.";
    case "conflict": return f.message;
    case "rate_limited": return `Demasiadas operações seguidas. Tente daqui a ${f.retryAfterSeconds} segundos.`;
  }
}

async function context() {
  const { actor } = await requireStaff();
  const { ip, userAgent } = await requestContext();
  return { actor, request: { ip, userAgent } };
}

function referenceText(reference: ReferenceView | null) {
  return reference === null ? null : { entity: reference.entity, reference: reference.reference, validUntil: formatDateTime(reference.expiresAt) };
}

/** O resultado de criar: o link aparece só aqui, uma vez; na base fica só o SHA-256 do código. */
export type NewRequestState = {
  readonly error?: string;
  readonly fieldErrors?: Readonly<Record<string, string>>;
  readonly kept?: Readonly<Record<string, string>>;
  readonly created?: {
    readonly requestId: string;
    readonly link: string | null;
    readonly replayed: boolean;
    readonly message: string | null;
    readonly reference: { readonly entity: string; readonly reference: string; readonly validUntil: string } | null;
    readonly issue: string | null;
  };
};

export async function createPaymentRequestAction(_: NewRequestState, form: FormData): Promise<NewRequestState> {
  const { actor, request } = await context();
  const raw = {
    clientId: text(form, "clientId", 64), projectId: text(form, "projectId", 64), description: text(form, "description", 400),
    amount: text(form, "amount", 40), idempotencyKey: text(form, "idempotencyKey", 100),
  };
  const kept = { projectId: raw.projectId, description: raw.description, amount: raw.amount };
  const deps = paymentsDeps();
  if (deps === null) return { error: OFF, kept };
  const r = await createPaymentRequest(deps, actor, raw, request);
  if (!r.ok) return { error: message(r), kept, ...(r.code === "invalid" ? { fieldErrors: r.fieldErrors } : {}) };
  revalidatePath("/admin/pagamentos");

  const view = await readPaymentRequest(deps, actor, r.requestId);
  const reference = referenceText(r.reference);
  return {
    created: {
      requestId: r.requestId, link: r.link, replayed: r.replayed, reference,
      issue: r.referenceIssue === null ? null : REFERENCE_ISSUE_TEXT[r.referenceIssue],
      message: view.ok
        ? paymentMessage({ clientName: view.request.clientName, description: view.request.description, amount: formatRequestAmount(view.request.amountMinor, view.request.currency), link: r.link, reference })
        : null,
    },
  };
}

export type DetailState = { readonly error?: string; readonly kept?: Readonly<Record<string, string>> };

export async function cancelPaymentRequestAction(_: DetailState, form: FormData): Promise<DetailState> {
  const { actor, request } = await context();
  const requestId = text(form, "requestId", 64);
  const reason = text(form, "reason", 600);
  const deps = paymentsDeps();
  if (deps === null) return { error: OFF, kept: { reason } };
  const r = await cancelPaymentRequest(deps, actor, { requestId, reason }, request);
  if (!r.ok) return { error: r.code === "invalid" ? Object.values(r.fieldErrors).join(" ") : message(r), kept: { reason } };
  revalidatePath("/admin/pagamentos");
  redirect(doneUrl("/admin/pagamentos", requestId, "cancelado"));
}

const OUTCOME_NOTICE: Readonly<Record<Exclude<NewReferenceOutcome, "no_reference">, string>> = { issued: "referencia", reference_active: "activa", already_paid: "pago" };

export async function issueNewReferenceAction(_: DetailState, form: FormData): Promise<DetailState> {
  const { actor, request } = await context();
  const requestId = text(form, "requestId", 64);
  const deps = paymentsDeps();
  if (deps === null) return { error: OFF };
  const r = await issueNewReference(deps, actor, { requestId, idempotencyKey: text(form, "idempotencyKey", 100) }, request);
  if (!r.ok) return { error: r.code === "invalid" ? Object.values(r.fieldErrors).join(" ") : message(r) };
  revalidatePath("/admin/pagamentos");
  const notice = r.outcome === "no_reference" ? (r.referenceIssue === "gateway_rejected" ? "rejeitada" : "por_confirmar") : OUTCOME_NOTICE[r.outcome];
  redirect(doneUrl("/admin/pagamentos", requestId, notice));
}
