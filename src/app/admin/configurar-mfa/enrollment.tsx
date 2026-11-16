"use client";
import { useActionState } from "react";
import { confirmMfaAction, startMfaAction } from "../actions";
import { ActionForm } from "../_components/action-form";
import { Submit } from "../_components/submit";
import { Alert, Field } from "../_components/ui";

export function MfaEnrollment() {
  const [state, start] = useActionState(startMfaAction, {});
  if (!state.totpUri) {
    return (
      <form action={start} className="flex flex-col gap-4">
        {state.error ? <Alert kind="error">{state.error}</Alert> : null}
        <p className="text-sm text-on-surface-variant">Confirme a sua palavra-passe para gerar a chave.</p>
        <Field label="Palavra-passe" name="password" type="password" autoComplete="current-password" required maxLength={128} autoFocus />
        <Submit>Gerar chave</Submit>
      </form>
    );
  }
  const secret = new URL(state.totpUri).searchParams.get("secret") ?? "";
  return (
    <div className="flex flex-col gap-5">
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-on-surface-variant">
        <li>Abra a aplicação autenticadora (Google Authenticator, Microsoft Authenticator, 2FAS…).</li>
        <li>Leia o código QR ou introduza a chave manualmente.</li>
        <li>Guarde os códigos de recuperação num local seguro (gestor de palavras-passe).</li>
      </ol>
      {/* SVG gerado no servidor a partir do URI otpauth (uqr); sem dados de terceiros. */}
      <div className="mx-auto w-48 rounded-xl bg-cream-pure p-2" aria-label="Código QR da chave" dangerouslySetInnerHTML={{ __html: state.qrSvg ?? "" }} />
      <p className="break-all rounded-lg bg-espresso-low px-3 py-2 text-center font-mono text-sm text-gold-light" aria-label="Chave manual">{secret.match(/.{1,4}/g)?.join(" ")}</p>
      <div className="flex flex-col gap-2">
        <p className="label-caps text-gold">Códigos de recuperação (uso único)</p>
        <ul className="grid grid-cols-2 gap-2 font-mono text-sm text-cream">
          {state.backupCodes?.map((code) => <li key={code} className="rounded bg-espresso-low px-2 py-1 text-center">{code}</li>)}
        </ul>
        <p className="text-xs text-on-surface-variant">Só aparecem agora. Sem eles e sem o telemóvel, só um titular pode repor o acesso.</p>
      </div>
      <ActionForm action={confirmMfaAction}>
        <Field label="Código de 6 dígitos" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required maxLength={7} />
        <Submit>Activar</Submit>
      </ActionForm>
    </div>
  );
}
