"use client";
// O «Novo cliente» (ADR-041 D4) com a caixa «Enviar já o convite por e-mail» (ADR-047 D1), marcada por omissão e só
// para quem pode convidar. O convite vai para o e-mail do cliente; a frase por baixo da caixa diz qual.
import Link from "next/link";
import { useActionState, useState } from "react";
import { CLIENT_TYPES } from "@/domain/clients/clients";
import { Submit } from "../../_components/submit";
import { Alert, Field } from "../../_components/ui";
import { type NewClientState, createClientAction } from "./actions";
import { InviteResult } from "./invite-result";

const control = "min-h-11 rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream focus:border-gold";

export function NewClientForm({ canInvite }: { canInvite: boolean }) {
  // «Criar outro cliente» volta a montar o formulário: vazio, e sem o código do convite anterior no ecrã.
  const [round, setRound] = useState(0);
  return <NewClientRound key={round} canInvite={canInvite} onAgain={() => setRound((n) => n + 1)} />;
}

function NewClientRound({ canInvite, onAgain }: { canInvite: boolean; onAgain: () => void }) {
  const [state, action] = useActionState<NewClientState, FormData>(createClientAction, {});
  const kept = state.kept ?? {};
  const [email, setEmail] = useState(kept.email ?? "");
  const [invite, setInvite] = useState(kept.invite !== "");

  if (state.created) {
    const ficha = `/admin/clientes/${encodeURIComponent(state.created.id)}`;
    return (
      <div className="mt-4 flex flex-col gap-4">
        {state.invite ? <InviteResult invite={state.invite} lead={`Cliente ${state.created.name} criado e convite feito.`} /> : null}
        {state.inviteError ? (
          <Alert kind="error">Cliente {state.created.name} criado, mas o convite não foi feito: {state.inviteError} Pode convidar na ficha.</Alert>
        ) : null}
        <div className="flex flex-wrap items-center gap-4">
          <Link href={ficha} className="btn-prestige inline-flex min-h-11 items-center px-5 py-2.5 text-sm font-semibold">Abrir a ficha do cliente</Link>
          <button type="button" onClick={onAgain} className="inline-flex min-h-11 items-center text-sm text-gold-light underline underline-offset-4">Criar outro cliente</button>
        </div>
      </div>
    );
  }

  return (
    <form
      action={action}
      className="mt-4 flex flex-col gap-4"
      onChange={(e) => {
        const t = e.target;
        if (t instanceof HTMLInputElement && t.name === "email") setEmail(t.value);
      }}
    >
      {state.error ? <Alert kind="error">{state.error}</Alert> : null}
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold text-cream">Tipo</span>
        <select name="type" required defaultValue="COMPANY" className={control}>
          {CLIENT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
      </label>
      <Field label="Nome" name="name" required maxLength={120} autoComplete="off" defaultValue={kept.name ?? ""} hint="Como a equipa conhece o cliente." />
      <Field label="Nome legal (opcional)" name="legalName" maxLength={160} autoComplete="off" defaultValue={kept.legalName ?? ""} hint="O nome da empresa nas facturas. Não se usa para particulares." />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="NIF (opcional)" name="taxId" maxLength={20} autoComplete="off" autoCapitalize="none" defaultValue={kept.taxId ?? ""} hint="Se ficar vazio, a pessoa pode indicá-lo ao activar o convite." />
        <Field label="E-mail" name="email" type="email" inputMode="email" required maxLength={254} autoComplete="off" autoCapitalize="none" defaultValue={kept.email ?? ""} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Telefone (opcional)" name="phone" type="tel" maxLength={20} autoComplete="off" defaultValue={kept.phone ?? ""} hint="Com indicativo, por exemplo +244 923 000 000." />
        <Field label="WhatsApp (opcional)" name="whatsapp" type="tel" maxLength={20} autoComplete="off" defaultValue={kept.whatsapp ?? ""} />
      </div>
      {canInvite ? (
        <label className="flex items-start gap-3">
          <input type="checkbox" name="invite" value="on" checked={invite} onChange={(e) => setInvite(e.currentTarget.checked)} className="mt-1 size-5 shrink-0 accent-gold" />
          <span className="flex flex-col gap-1">
            <span className="text-sm font-semibold text-cream">Enviar já o convite por e-mail</span>
            <span className="text-xs text-on-surface-variant" data-testid="destino-convite">
              {invite
                ? `O convite vai para ${email.trim() || "o e-mail do cliente"}, com um botão para activar o acesso e escolher a palavra-passe. Vale 7 dias.`
                : "Sem convite agora: pode convidar mais tarde, na ficha do cliente."}
            </span>
          </span>
        </label>
      ) : null}
      <div><Submit>Criar cliente</Submit></div>
    </form>
  );
}
