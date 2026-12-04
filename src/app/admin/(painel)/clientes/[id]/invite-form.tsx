"use client";
// Convidar uma pessoa para a Área do Cliente (ADR-041, D3). A mensagem com o código aparece uma vez, para copiar
// para o WhatsApp; o e-mail, se estiver configurado, sai ao mesmo tempo. Nada disto fica guardado no browser.
import { useActionState } from "react";
import { Alert, Field } from "../../../_components/ui";
import { Submit } from "../../../_components/submit";
import { type InviteState, inviteClientAction } from "../actions";
import { InviteResult } from "../invite-result";

export function InviteForm({ clientId, defaultEmail }: { clientId: string; defaultEmail: string }) {
  const [state, action] = useActionState<InviteState, FormData>(inviteClientAction, {});
  const invite = state.invite;

  return (
    <div className="flex flex-col gap-4">
      {invite ? <InviteResult invite={invite} /> : null}
      <form action={action} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        {state.error ? <div className="sm:basis-full"><Alert kind="error">{state.error}</Alert></div> : null}
        <input type="hidden" name="clientId" value={clientId} />
        <div className="flex-1">
          <Field
            label="E-mail da pessoa"
            name="email"
            type="email"
            inputMode="email"
            required
            maxLength={254}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            defaultValue={state.kept?.email ?? (invite ? "" : defaultEmail)}
            hint="Cada pessoa entra com o seu e-mail. Um convite novo para o mesmo e-mail anula o anterior."
          />
        </div>
        <Submit>Criar convite</Submit>
      </form>
    </div>
  );
}
