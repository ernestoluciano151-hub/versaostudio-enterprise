"use client";
// O convite acabado de criar (ADR-041 D3, ADR-047): o resultado do e-mail, a mensagem para o WhatsApp e o código.
// Aparece uma vez, na ficha («Criar convite») e no «Novo cliente» quando o e-mail não seguiu. Nada fica guardado.
import { useState } from "react";
import { Alert } from "../../_components/ui";
import type { InviteView } from "./actions";

const EMAIL_NOTE = {
  sent: "Enviámos também um e-mail com o código para",
  failed: "Não foi possível enviar o e-mail agora. Envie a mensagem pelo WhatsApp a",
  not_configured: "O envio de e-mails ainda não está configurado. Envie a mensagem pelo WhatsApp a",
} as const;

export function InviteResult({ invite, lead = "Convite criado." }: { invite: InviteView; lead?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-gold/40 p-4" data-testid="convite-criado">
      <Alert kind="success">
        {lead} {EMAIL_NOTE[invite.emailOutcome]} <span className="break-all">{invite.email}</span>.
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
  );
}
