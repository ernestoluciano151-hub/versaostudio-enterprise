"use client";
// Gerar outra referência (D11), dar por pago em cash ou TPA (ADR-049) e cancelar com motivo, na ficha do pedido. O
// servidor volta a decidir tudo.
import { useActionState, useState } from "react";
import { CANCEL_REASON_MAX, CANCEL_REASON_MIN } from "@/domain/billing/payment-request";
import { Submit } from "../../../_components/submit";
import { Alert } from "../../../_components/ui";
import { type DetailState, cancelPaymentRequestAction, issueNewReferenceAction, recordManualPaymentAction } from "../actions";
import { PaymentMethodFields, type MethodChoice } from "../payment-method-fields";

export function NewReferenceForm({ requestId, idempotencyKey }: { requestId: string; idempotencyKey: string }) {
  const [state, action] = useActionState<DetailState, FormData>(issueNewReferenceAction, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      {state.error ? <Alert kind="error">{state.error}</Alert> : null}
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <p className="text-body-sm text-on-surface-variant">Antes de gerar outra, o sistema verifica a actual no gateway: se ainda for válida ou já estiver paga, não gera nada.</p>
      <div><Submit>Gerar referência nova</Submit></div>
    </form>
  );
}

export function ManualPaymentForm({ requestId, idempotencyKey }: { requestId: string; idempotencyKey: string }) {
  const [state, action] = useActionState<DetailState, FormData>(recordManualPaymentAction, {});
  const [method, setMethod] = useState<MethodChoice>("CASH");
  return (
    <form action={action} className="flex flex-col gap-4" noValidate data-testid="pago-balcao">
      {state.error ? <Alert kind="error">{state.error}</Alert> : null}
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <PaymentMethodFields includeReference={false} method={method} onMethod={setMethod} defaultSlip={state.kept?.slip ?? ""} errors={{}} />
      <Alert kind="info">
        A referência já dada ao cliente continua válida no banco até expirar. Se ele também a pagar, o pagamento entra com um
        alerta «pago outra vez» e o reembolso é manual. Avise o cliente de que já não precisa de pagar a referência.
      </Alert>
      <div><Submit>{method === "POS_TERMINAL" ? "Confirmar pagamento por TPA" : "Confirmar pagamento em cash"}</Submit></div>
    </form>
  );
}

export function CancelForm({ requestId }: { requestId: string }) {
  const [state, action] = useActionState<DetailState, FormData>(cancelPaymentRequestAction, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      {state.error ? <Alert kind="error">{state.error}</Alert> : null}
      <input type="hidden" name="requestId" value={requestId} />
      <label className="flex flex-col gap-1.5">
        <span className="text-label-ui text-on-surface">Motivo</span>
        <textarea
          name="reason" required minLength={CANCEL_REASON_MIN} maxLength={CANCEL_REASON_MAX} rows={3} defaultValue={state.kept?.reason ?? ""}
          aria-describedby="motivo-ajuda" aria-invalid={state.error ? true : undefined}
          className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-2.5 text-on-surface focus:border-primary aria-[invalid=true]:border-danger"
        />
        <span id="motivo-ajuda" className="text-body-sm text-on-surface-variant">
          {CANCEL_REASON_MIN} a {CANCEL_REASON_MAX} caracteres. A dívida desaparece; a referência já dada pode ainda ser paga no banco até expirar, e nesse caso o pagamento fica registado com um alerta.
        </span>
      </label>
      <div><Submit variant="danger">Cancelar o pedido</Submit></div>
    </form>
  );
}
