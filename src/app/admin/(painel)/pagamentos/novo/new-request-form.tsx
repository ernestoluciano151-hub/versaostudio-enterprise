"use client";
// Formulário do pedido de pagamento (ADR-046 D2). O cliente já vem escolhido; o servidor volta a validar tudo e
// calcula o montante a partir do texto (nunca de um número do browser). Os erros ficam junto de cada campo
// (aria-describedby). Depois de criado, o formulário dá lugar ao resultado: o link aparece só aqui, uma vez.
// Titular e Financeiro escolhem também cash ou TPA (ADR-049): o pedido nasce pago, sem referência.
import Link from "next/link";
import { useActionState, useState } from "react";
import { REQUEST_DESCRIPTION_MAX, REQUEST_DESCRIPTION_MIN } from "@/domain/billing/payment-request";
import { Submit } from "../../../_components/submit";
import { Alert } from "../../../_components/ui";
import { CopyMessage } from "../copy-message";
import { type NewRequestState, createPaymentRequestAction } from "../actions";
import { MANUAL_METHOD_TEXT } from "../labels";
import { PaymentMethodFields, type MethodChoice } from "../payment-method-fields";

const control = "min-h-11 w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-2.5 text-on-surface focus:border-primary aria-[invalid=true]:border-danger";

function FieldError({ id, error }: { id: string; error: string | undefined }) {
  return error ? <span id={id} className="text-body-sm text-danger">{error}</span> : null;
}

export function NewRequestForm(props: {
  clientId: string;
  clientName: string;
  projects: readonly { readonly id: string; readonly code: string; readonly name: string }[];
  idempotencyKey: string;
  /** Titular e Financeiro: oferece cash e TPA. */
  canTakeManualPayment: boolean;
}) {
  const [state, action] = useActionState<NewRequestState, FormData>(createPaymentRequestAction, {});
  const [method, setMethod] = useState<MethodChoice>("REFERENCE");
  const created = state.created;
  const paid = state.paid;
  const err = state.fieldErrors ?? {};
  // A escolha é controlada: fica como estava depois de um erro (o React repõe só os campos não controlados).
  const shown: MethodChoice = props.canTakeManualPayment ? method : "REFERENCE";

  if (paid) {
    return (
      <div className="flex flex-col gap-4" data-testid="pedido-pago">
        <Alert kind="success">
          {paid.replayed
            ? "Este pagamento já tinha sido registado com este formulário; não foi registado outro."
            : `${MANUAL_METHOD_TEXT[paid.method].paid} O pedido de ${props.clientName} ficou pago e o cliente recebe o comprovativo por e-mail.`}
        </Alert>
        <div className="flex flex-wrap gap-4">
          <Link href={`/admin/pagamentos/${encodeURIComponent(paid.requestId)}`} className="inline-flex min-h-11 items-center text-label-ui text-primary underline underline-offset-4">Abrir o pedido</Link>
          <Link href="/admin/pagamentos/novo" className="inline-flex min-h-11 items-center text-label-ui text-primary underline underline-offset-4">Criar outro pedido</Link>
        </div>
      </div>
    );
  }

  if (created) {
    return (
      <div className="flex flex-col gap-4" data-testid="pedido-criado">
        <Alert kind="success">
          {created.replayed ? "Este pedido já tinha sido criado com este formulário; não foi criado outro." : `Pedido criado para ${props.clientName}.`}
        </Alert>
        {created.reference ? (
          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col"><dt className="text-body-sm text-on-surface-variant">Entidade</dt><dd className="font-mono text-xl text-on-surface tabular-nums" data-testid="entidade">{created.reference.entity}</dd></div>
            <div className="flex flex-col"><dt className="text-body-sm text-on-surface-variant">Referência</dt><dd className="font-mono text-xl text-on-surface tabular-nums" data-testid="referencia">{created.reference.reference}</dd></div>
            <div className="flex flex-col"><dt className="text-body-sm text-on-surface-variant">Válida até</dt><dd className="text-on-surface tabular-nums">{created.reference.validUntil}</dd></div>
          </dl>
        ) : null}
        {created.issue ? <Alert kind="info">{created.issue}</Alert> : null}
        {created.link ? (
          <div className="flex flex-col gap-1">
            <p className="text-body-sm text-on-surface">Link para o cliente. <strong>Só aparece agora</strong>: na base fica apenas uma impressão digital do código.</p>
            <input readOnly value={created.link} aria-label="Link de pagamento" onFocus={(e) => e.currentTarget.select()} className="min-h-11 w-full rounded-lg bg-surface-container px-3 text-xs text-primary" data-testid="link-pagamento" />
          </div>
        ) : (
          <p className="text-body-sm text-on-surface-variant">O link só aparece na primeira resposta. Envie ao cliente a entidade e a referência.</p>
        )}
        {created.message ? <CopyMessage message={created.message} /> : null}
        <div className="flex flex-wrap gap-4">
          <Link href={`/admin/pagamentos/${encodeURIComponent(created.requestId)}`} className="inline-flex min-h-11 items-center text-label-ui text-primary underline underline-offset-4">Abrir o pedido</Link>
          <Link href="/admin/pagamentos/novo" className="inline-flex min-h-11 items-center text-label-ui text-primary underline underline-offset-4">Criar outro pedido</Link>
        </div>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      {state.error ? <Alert kind="error">{state.error}</Alert> : null}
      <input type="hidden" name="clientId" value={props.clientId} />
      <input type="hidden" name="idempotencyKey" value={props.idempotencyKey} />
      {err.clientId ? <Alert kind="error">{err.clientId}</Alert> : null}

      <label className="flex flex-col gap-1.5">
        <span className="text-label-ui text-on-surface">Projecto (opcional)</span>
        <select name="projectId" defaultValue={state.kept?.projectId ?? ""} aria-invalid={err.projectId ? true : undefined} aria-describedby="projecto-ajuda projecto-erro" className={control}>
          <option value="">Sem projecto (serviço avulso, por exemplo fotos no estúdio)</option>
          {props.projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
        </select>
        <span id="projecto-ajuda" className="text-body-sm text-on-surface-variant">Com projecto, a dívida conta para os entregáveis protegidos desse projecto.</span>
        <FieldError id="projecto-erro" error={err.projectId} />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-label-ui text-on-surface">Descrição</span>
        <input
          name="description" required minLength={REQUEST_DESCRIPTION_MIN} maxLength={REQUEST_DESCRIPTION_MAX} autoComplete="off"
          defaultValue={state.kept?.description ?? ""} aria-invalid={err.description ? true : undefined} aria-describedby="descricao-ajuda descricao-erro" className={control}
        />
        <span id="descricao-ajuda" className="text-body-sm text-on-surface-variant">O cliente vê este texto na página de pagamento. Sem dados pessoais.</span>
        <FieldError id="descricao-erro" error={err.description} />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-label-ui text-on-surface">Montante em kwanzas</span>
        <input
          name="amount" required inputMode="decimal" autoComplete="off" placeholder="6 500" defaultValue={state.kept?.amount ?? ""}
          aria-invalid={err.amount ? true : undefined} aria-describedby="montante-ajuda montante-erro" className={`${control} tabular-nums`}
        />
        <span id="montante-ajuda" className="text-body-sm text-on-surface-variant">Por exemplo 6 500 ou 6 500,50.</span>
        <FieldError id="montante-erro" error={err.amount} />
      </label>

      {props.canTakeManualPayment ? (
        <PaymentMethodFields includeReference method={shown} onMethod={setMethod} defaultSlip={state.kept?.slip ?? ""} errors={err} />
      ) : null}

      {err.idempotencyKey ? <Alert kind="error">{err.idempotencyKey}</Alert> : null}
      <div>
        <Submit>{shown === "CASH" ? "Criar pedido pago em cash" : shown === "POS_TERMINAL" ? "Criar pedido pago por TPA" : "Criar pedido e referência"}</Submit>
      </div>
    </form>
  );
}
