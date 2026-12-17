import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { forbidden, notFound } from "next/navigation";
import { readPaymentRequest } from "@/application/billing/payment-requests";
import { formatRequestAmount, groupReference, paymentMessage, requestPaymentMethodLabel } from "@/domain/billing/payment-request";
import { formatDateTime } from "@/domain/portal/format";
import { paymentsDeps } from "@/infra/payments/container";
import { DataTable, EmptyState, PanelCard, StatusPill } from "../../../_components/panel/primitives";
import { Alert, formatDate } from "../../../_components/ui";
import { pickNotice } from "../../../_lib/done-notice";
import { requireStaff } from "../../../_lib/guard";
import { CopyMessage } from "../copy-message";
import { DONE_NOTICES, PAYMENT_STATUS, REFERENCE_STATE_TEXT, REQUEST_STATUS } from "../labels";
import { CancelForm, ManualPaymentForm, NewReferenceForm } from "./request-forms";

export const metadata: Metadata = { title: "Pedido de pagamento" };

const SUCCESS_NOTICES: ReadonlySet<string> = new Set([DONE_NOTICES.cancelado, DONE_NOTICES.referencia, DONE_NOTICES.pago, DONE_NOTICES.balcao]);

// Ficha de um pedido (ADR-046 D2, D11): a referência para dar ao cliente, a mensagem para o WhatsApp, os
// pagamentos do pedido, gerar outra referência, dar por pago em cash ou TPA (ADR-049) e cancelar com motivo. O link /pagar só existe quando o pedido é
// criado: aqui não se consegue mostrar outra vez (na base fica só o SHA-256 do código).

export default async function PaymentRequestPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requireStaff();
  const deps = paymentsDeps();
  if (deps === null) notFound();
  const { id } = await params;
  const r = await readPaymentRequest(deps, actor, decodeURIComponent(id));
  if (!r.ok) {
    if (r.code === "not_found") notFound();
    forbidden();
  }
  const req = r.request;
  const notice = pickNotice(DONE_NOTICES, (await searchParams).feito);
  const status = REQUEST_STATUS[req.status];
  const amount = formatRequestAmount(req.amountMinor, req.currency);
  const current = req.status === "OPEN" && req.referenceState === "active" ? (req.payments[0]?.reference ?? null) : null;
  const message = current === null ? null : paymentMessage({
    clientName: req.clientName, description: req.description, amount, link: null,
    reference: { entity: current.entity, reference: current.reference, validUntil: formatDateTime(current.expiresAt) },
  });

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/admin/pagamentos" className="inline-flex min-h-11 items-center self-start text-body-sm text-primary underline underline-offset-4">← Pagamentos</Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="break-words font-display text-headline-md font-bold text-on-surface">{req.description}</h1>
          <StatusPill tone={status.tone}>{status.label}</StatusPill>
        </div>
        <p className="text-body-sm text-on-surface-variant">
          <Link href={`/admin/clientes/${encodeURIComponent(req.clientId)}`} className="text-primary underline underline-offset-4">{req.clientName}</Link>
          {req.projectCode ? ` · projecto ${req.projectCode}` : " · sem projecto"}
        </p>
      </div>
      {notice ? <Alert kind={SUCCESS_NOTICES.has(notice) ? "success" : "info"}>{notice}</Alert> : null}

      <PanelCard title="Resumo">
        <dl className="grid gap-x-6 gap-y-3 text-body-sm sm:grid-cols-2">
          <div><dt className="text-on-surface-variant">Montante</dt><dd className="font-display text-headline-sm font-semibold text-on-surface tabular-nums" data-testid="montante">{amount}</dd></div>
          <div><dt className="text-on-surface-variant">Criado</dt><dd className="text-on-surface">{formatDate(req.createdAt)}{req.createdByName ? ` por ${req.createdByName}` : ""}</dd></div>
          {req.paidAt ? <div><dt className="text-on-surface-variant">Pago</dt><dd className="text-on-surface">{formatDate(req.paidAt)}</dd></div> : null}
          {req.cancelledAt ? (
            <div className="sm:col-span-2">
              <dt className="text-on-surface-variant">Cancelado</dt>
              <dd className="text-on-surface">{formatDate(req.cancelledAt)}{req.cancelledByName ? ` por ${req.cancelledByName}` : ""}{req.cancelReason ? `: «${req.cancelReason}»` : ""}</dd>
            </div>
          ) : null}
        </dl>
      </PanelCard>

      {req.status === "OPEN" ? (
        <PanelCard title="Dados para o cliente" description="Para dar ao balcão ou enviar pelo WhatsApp. O link de pagamento só aparece quando o pedido é criado.">
          {current !== null ? (
            <>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div><dt className="text-body-sm text-on-surface-variant">Entidade</dt><dd className="font-mono text-xl text-on-surface tabular-nums" data-testid="entidade">{current.entity}</dd></div>
                <div><dt className="text-body-sm text-on-surface-variant">Referência</dt><dd className="font-mono text-xl text-on-surface tabular-nums" data-testid="referencia">{groupReference(current.reference)}</dd></div>
                <div><dt className="text-body-sm text-on-surface-variant">Válida até</dt><dd className="text-on-surface tabular-nums">{formatDateTime(current.expiresAt)}</dd></div>
              </dl>
              {message ? <CopyMessage message={message} /> : null}
            </>
          ) : (
            <p className="text-body-sm text-on-surface-variant">{REFERENCE_STATE_TEXT[req.referenceState === "active" ? "none" : req.referenceState]}</p>
          )}
        </PanelCard>
      ) : null}

      {req.canIssueNewReference ? (
        <PanelCard title="Referência nova" description="A referência expira; a dívida não. Gere outra no mesmo pedido.">
          <NewReferenceForm requestId={req.id} idempotencyKey={randomUUID()} />
        </PanelCard>
      ) : null}

      <PanelCard title="Pagamentos deste pedido" description="Do mais recente para o mais antigo. Cada referência é um pagamento; cash e TPA também.">
        <DataTable
          caption="Pagamentos deste pedido"
          columns={[
            { key: "estado", header: "Estado", primary: true, cell: (p) => <StatusPill tone={PAYMENT_STATUS[p.status].tone}>{PAYMENT_STATUS[p.status].label}</StatusPill> },
            {
              key: "forma", header: "Forma", cell: (p) => {
                if (p.method === "REFERENCE") return p.reference ? <span className="font-mono tabular-nums">{p.reference.entity} · {groupReference(p.reference.reference)}</span> : "Referência";
                return p.slip ? <span>TPA · talão <span className="font-mono tabular-nums">{p.slip}</span></span> : requestPaymentMethodLabel(p.method);
              },
            },
            { key: "criado", header: "Criado", cell: (p) => <span className="tabular-nums">{formatDate(p.initiatedAt)}</span> },
            { key: "validade", header: "Válida até", cell: (p) => <span className="tabular-nums">{p.expiresAt ? formatDate(p.expiresAt) : "—"}</span> },
            {
              key: "pago", header: "Confirmado",
              cell: (p) => <span className="tabular-nums">{p.capturedAt ? `${formatDate(p.capturedAt)}${p.confirmedByName ? ` por ${p.confirmedByName}` : ""}` : "—"}</span>,
            },
            { key: "id", header: "Identificador", cell: (p) => <span className="font-mono text-xs">{p.merchantRef}</span> },
          ]}
          rows={req.payments}
          rowKey={(p) => p.id}
          empty={<EmptyState icon="wallet" title="Ainda sem pagamentos" />}
        />
      </PanelCard>

      {req.canRecordManualPayment ? (
        <PanelCard title="Pago em cash ou TPA" description="Só titular e Financeiro. Fica registado quem confirmou, a hora e, no TPA, o n.º do talão.">
          <ManualPaymentForm requestId={req.id} idempotencyKey={randomUUID()} />
        </PanelCard>
      ) : null}

      {req.canCancel ? (
        <PanelCard title="Cancelar o pedido" description="Só para pedidos por pagar. Fica registado quem cancelou e porquê.">
          <CancelForm requestId={req.id} />
        </PanelCard>
      ) : null}
    </>
  );
}
