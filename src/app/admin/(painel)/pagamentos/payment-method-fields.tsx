"use client";
// A escolha da forma de pagamento (ADR-049): referência, cash ou TPA, e o n.º do talão só no TPA. Controlada por quem
// a usa, para o botão dizer o que vai acontecer. O servidor volta a validar tudo.
import { SLIP_MAX } from "@/domain/billing/payment-request";
import { MANUAL_METHOD_TEXT } from "./labels";

export type MethodChoice = "REFERENCE" | "CASH" | "POS_TERMINAL";

const control = "min-h-11 w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-2.5 text-on-surface focus:border-primary aria-[invalid=true]:border-danger";

const OPTIONS: readonly { readonly value: MethodChoice; readonly label: string; readonly hint: string }[] = [
  { value: "REFERENCE", label: "Referência", hint: "O cliente paga no Multicaixa Express, num ATM ou no banco. O pedido fica pago quando o banco confirmar." },
  { value: "CASH", ...MANUAL_METHOD_TEXT.CASH },
  { value: "POS_TERMINAL", ...MANUAL_METHOD_TEXT.POS_TERMINAL },
];

export function PaymentMethodFields(props: {
  readonly includeReference: boolean;
  readonly method: MethodChoice;
  readonly onMethod: (method: MethodChoice) => void;
  readonly defaultSlip: string;
  readonly errors: Readonly<Record<string, string>>;
}) {
  const options = props.includeReference ? OPTIONS : OPTIONS.filter((o) => o.value !== "REFERENCE");
  return (
    <>
      <fieldset className="flex flex-col gap-2" aria-describedby={props.errors.method ? "forma-erro" : undefined}>
        <legend className="mb-1 text-label-ui text-on-surface">Forma de pagamento</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {options.map((o) => (
            <label key={o.value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-outline-variant bg-surface-container px-4 py-3 has-[:checked]:border-primary has-[:checked]:bg-primary/10">
              <input type="radio" name="method" value={o.value} checked={props.method === o.value} onChange={() => props.onMethod(o.value)} className="mt-1 accent-[var(--color-primary)]" />
              <span className="flex flex-col gap-0.5">
                <span className="text-label-ui text-on-surface">{o.label}</span>
                <span className="text-body-sm text-on-surface-variant">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
        {props.errors.method ? <span id="forma-erro" className="text-body-sm text-danger">{props.errors.method}</span> : null}
      </fieldset>

      {props.method === "POS_TERMINAL" ? (
        <label className="flex flex-col gap-1.5">
          <span className="text-label-ui text-on-surface">N.º do talão do TPA</span>
          <input
            name="slip" required maxLength={SLIP_MAX} autoComplete="off" inputMode="text" defaultValue={props.defaultSlip}
            aria-invalid={props.errors.slip ? true : undefined} aria-describedby="talao-ajuda talao-erro" className={`${control} font-mono uppercase tabular-nums`}
          />
          <span id="talao-ajuda" className="text-body-sm text-on-surface-variant">Como vem no talão do cliente. Serve para conferir com o extracto do TPA.</span>
          {props.errors.slip ? <span id="talao-erro" className="text-body-sm text-danger">{props.errors.slip}</span> : null}
        </label>
      ) : null}
    </>
  );
}
