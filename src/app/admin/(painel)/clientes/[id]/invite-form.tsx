"use client";
// Convidar uma pessoa para a Área do Cliente (ADR-040, D3). A mensagem com o código aparece uma vez, para copiar
// para o WhatsApp; o e-mail, se estiver configurado, sai ao mesmo tempo. Nada disto fica guardado no browser.
import { useActionState, useState } from "react";
import { Alert, Field } from "../../../_components/ui";
import { Submit } from "../../../_components/submit";
import { type InviteState, inviteClientAction } from "../actions";

const EMAIL_NOTE = {
  sent: "Enviámos também um e-mail com o código para",
  failed: "Não foi possível enviar o e-mail agora. Envie a mensagem pelo WhatsApp a",
  not_configured: "O envio de e-mails ainda não está configurado. Envie a mensagem pelo WhatsApp a",
} as const;

export function InviteForm({ clientId, defaultEmail }: { clientId: string; defaultEmail: string }) {
  const [state, action] = useActionState<InviteState, FormData>(inviteClientAction, {});
  const [copied, setCopied] = useState(false);
  const invite = state.invite;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {invite ? (
        <div className="flex flex-col gap-3 rounded-xl border border-gold/40 p-4" data-testid="convite-criado">
          <Alert kind="success">
            Convite criado. {EMAIL_NOTE[invite.emailOutcome]} <span className="break-all">{invite.email}</span>.
          </Alert>
          <p className="text-sm text-cream">Copie a mensagem e envie-a pelo WhatsApp. Só aparece agora; é válida até {invite.validUntil}.</p>
          <textarea
            readOnly
            value={invite.message}
            rows={4}
            aria-label="Mensagem do convite"
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-lg bg-espresso-low px-3 py-2 text-sm text-gold-light"
          />
          <p className="text-sm text-on-surface-variant">
            Código: <span className="font-mono text-base tracking-widest text-cream" data-testid="codigo-convite">{invite.code}</span>
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => copy(invite.message)} className="btn-prestige min-h-11 px-5 py-2.5 text-sm font-semibold">
              Copiar mensagem
            </button>
            {copied ? <span role="status" className="text-sm text-gold-light">Copiada.</span> : null}
          </div>
        </div>
      ) : null}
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
