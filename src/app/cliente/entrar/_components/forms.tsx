"use client";
// Formulários da entrada do cliente (ADR-042 Fase 3). Cada um chama uma server action; nenhuma regra vive aqui.
import Link from "next/link";
import { startTransition, useActionState, useEffect, useState } from "react";
import { takeInviteCodeFromFragment } from "@/domain/clients/clients";
import { PRIVACY_PATH } from "@/domain/content/quote";
import { TERMS_PATH } from "@/domain/content/terms";
import { RESEND_COOLDOWN_SECONDS } from "@/domain/identity/client-access";
import { PortalIcon } from "../../_components/PortalIcon";
import {
  activateInviteAction, codeSignInAction, previewInviteAction, requestCodeAction, requestResetAction, resendCodeAction,
  resetPasswordAction, signInAction, verifyCodeAction,
} from "../actions";
import { EMPTY_ENTRY, type EntryState } from "../_lib/state";
import { CodeField, Notice, PasswordField, Submit, TextField } from "./fields";

function Messages({ state }: { state: EntryState }) {
  return (
    <>
      {state.error ? <Notice kind="error">{state.error}</Notice> : null}
      {state.success ? <Notice kind="success">{state.success}</Notice> : null}
    </>
  );
}

const LINK = "rounded text-body-sm font-semibold text-primary underline-offset-4 hover:text-gold-light hover:underline";

export function SignInForm({ notice }: { notice?: string }) {
  const [state, action] = useActionState(signInAction, EMPTY_ENTRY);
  return (
    <div className="flex flex-col gap-5">
      <form action={action} className="flex flex-col gap-4" noValidate={false}>
        {notice && !state.error ? <Notice kind="success">{notice}</Notice> : null}
        <Messages state={state} />
        <TextField label="E-mail" name="email" type="email" icon="mail" autoComplete="email" inputMode="email" required maxLength={254} placeholder="nome@empresa.ao" defaultValue={state.kept?.email ?? ""} key={state.kept?.email ?? ""} />
        <PasswordField
          name="password"
          label="Palavra-passe"
          autoComplete="current-password"
          aside={<Link href="/cliente/entrar/recuperar" className={LINK}>Esqueci a palavra-passe</Link>}
        />
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body-sm text-on-surface">
          <input type="checkbox" name="remember" className="size-5 shrink-0 accent-[var(--color-primary)]" />
          <span>Lembrar este dispositivo <span className="text-on-surface-variant">(até 30 dias; não use num computador partilhado)</span></span>
        </label>
        <Submit>Entrar</Submit>
      </form>
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-outline-variant" />
        <span className="label-caps text-outline">ou sem palavra-passe</span>
        <span className="h-px flex-1 bg-outline-variant" />
      </div>
      <Link href="/cliente/entrar/codigo" className="flex min-h-12 items-center justify-center gap-2 rounded-lg border border-outline-variant bg-surface-container px-4 text-center text-label-ui font-semibold text-primary hover:border-primary">
        <PortalIcon name="mail" className="size-[18px]" />
        Receber código de acesso por e-mail ou WhatsApp
      </Link>
    </div>
  );
}

/** «Reenviar código» com contagem: o servidor limita a um por minuto; aqui só se evita o clique inútil. */
function ResendButton({ sentAt }: { sentAt?: number }) {
  const [state, action] = useActionState(resendCodeAction, EMPTY_ENTRY);
  const since = state.sentAt ?? sentAt ?? null;
  const [left, setLeft] = useState(RESEND_COOLDOWN_SECONDS);
  useEffect(() => {
    const start = since ?? Date.now();
    const tick = () => setLeft(Math.max(0, RESEND_COOLDOWN_SECONDS - Math.floor((Date.now() - start) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [since]);
  return (
    <form action={action} className="flex flex-col gap-3">
      <Messages state={state} />
      <button type="submit" disabled={left > 0} className="flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-label-ui font-semibold text-primary hover:text-gold-light disabled:text-on-surface-variant">
        <PortalIcon name="clock" className="size-[18px]" />
        {left > 0 ? <span>Reenviar código em <span className="tabular-nums">{left}</span> s</span> : "Reenviar código"}
      </button>
    </form>
  );
}

export function VerifyForm() {
  const [state, action] = useActionState(verifyCodeAction, EMPTY_ENTRY);
  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-4">
        <Messages state={state} />
        <CodeField />
        <Submit icon="check">Confirmar e entrar</Submit>
      </form>
      <ResendButton />
    </div>
  );
}

export function AccessCodeForm() {
  const [requested, request] = useActionState(requestCodeAction, EMPTY_ENTRY);
  const [signedIn, signIn] = useActionState(codeSignInAction, EMPTY_ENTRY);
  const email = signedIn.codeSentTo ?? requested.codeSentTo;
  if (!email) {
    return (
      <form action={request} className="flex flex-col gap-4">
        <Messages state={requested} />
        <TextField label="E-mail" name="email" type="email" icon="mail" autoComplete="email" inputMode="email" required maxLength={254} placeholder="nome@empresa.ao" defaultValue={requested.kept?.email ?? ""} key={requested.kept?.email ?? ""} />
        <fieldset className="flex flex-col gap-2">
          <legend className="label-caps mb-1.5 text-primary">Receber por</legend>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-outline-variant px-3 text-body-sm text-on-surface has-[:checked]:border-primary">
            <input type="radio" name="channel" value="email" defaultChecked={requested.kept?.channel !== "whatsapp"} className="size-5 accent-[var(--color-primary)]" />
            E-mail
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-outline-variant px-3 text-body-sm text-on-surface has-[:checked]:border-primary">
            <input type="radio" name="channel" value="whatsapp" defaultChecked={requested.kept?.channel === "whatsapp"} className="size-5 accent-[var(--color-primary)]" />
            WhatsApp <span className="text-on-surface-variant">(brevemente)</span>
          </label>
        </fieldset>
        <Submit>Enviar código</Submit>
        <p className="text-body-sm text-on-surface-variant">Com a verificação em dois passos ligada, entre com a palavra-passe.</p>
      </form>
    );
  }
  return (
    <form action={signIn} className="flex flex-col gap-4">
      <Messages state={signedIn.error ? signedIn : requested} />
      <input type="hidden" name="email" value={email} />
      <p className="text-body-sm text-on-surface-variant">Código enviado para <strong className="break-all text-on-surface">{email}</strong>. Vale 10 minutos.</p>
      <CodeField />
      <Submit>Entrar</Submit>
      {/* <a> e não <Link>: recarrega a página e volta ao primeiro passo. */}
      <a href="/cliente/entrar/codigo" className={`${LINK} self-center`}>Pedir outro código</a>
    </form>
  );
}

function ActivateStep({ preview }: { preview: EntryState }) {
  const [state, action] = useActionState(activateInviteAction, preview);
  const invite = state.invite;
  if (!invite) {
    return (
      <div className="flex flex-col gap-4">
        <Messages state={state} />
        <a href="/cliente/entrar?separador=convite" className={`${LINK} self-start`}>Introduzir o código outra vez</a>
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      <Messages state={state} />
      <input type="hidden" name="code" value={invite.code} />
      <dl className="grid gap-3 rounded-lg border border-outline-variant bg-surface-lowest/70 p-3.5 text-body-sm sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="label-caps text-outline">Empresa</dt>
          <dd className="break-words font-semibold text-on-surface">{invite.companyName}</dd>
        </div>
        <div className="min-w-0">
          <dt className="label-caps text-outline">E-mail da conta</dt>
          <dd className="break-all font-semibold text-on-surface">{invite.email}</dd>
        </div>
      </dl>
      <p className="text-body-sm text-on-surface-variant">Não é a sua empresa ou o seu e-mail? Não continue e fale com o seu gestor de conta.</p>
      <TextField label="O seu nome" name="name" autoComplete="name" required maxLength={120} defaultValue={state.kept?.name ?? ""} />
      {invite.companyHasTaxId ? null : (
        <TextField
          label="NIF da empresa (opcional)"
          name="taxId"
          autoComplete="off"
          maxLength={20}
          placeholder="5000000000"
          hint="10 dígitos, ou o número do bilhete de identidade se a conta for em nome próprio."
          defaultValue={state.kept?.taxId ?? ""}
        />
      )}
      <PasswordField name="password" label="Crie a sua palavra-passe" autoComplete="new-password" meterFor={invite.email} />
      <label className="flex cursor-pointer items-start gap-3 text-body-sm text-on-surface">
        <input type="checkbox" name="acceptTerms" required className="mt-0.5 size-5 shrink-0 accent-[var(--color-primary)]" />
        <span>
          Li e aceito os <a href={TERMS_PATH} target="_blank" rel="noopener" className={LINK}>Termos de utilização<span className="sr-only"> (abre numa nova janela)</span></a> e a{" "}
          <a href={PRIVACY_PATH} target="_blank" rel="noopener" className={LINK}>Política de privacidade<span className="sr-only"> (abre numa nova janela)</span></a>.
        </span>
      </label>
      <Submit icon="check">Activar e entrar</Submit>
    </form>
  );
}

export function InviteForm() {
  const [preview, validate, validating] = useActionState(previewInviteAction, EMPTY_ENTRY);

  // O botão do e-mail traz o código no fragmento (#codigo=…, ADR-047), que nunca chega ao servidor. Primeiro sai da
  // barra de endereço e desta entrada do histórico; depois valida-se como se a pessoa o tivesse escrito. Validar não
  // gasta o convite: só «Activar e entrar» o gasta. Um link colado na mesma página só muda o fragmento (o browser
  // não recarrega): por isso lê-se também em cada «hashchange».
  useEffect(() => {
    const take = () => {
      const code = takeInviteCodeFromFragment(window.location, (url) => window.history.replaceState(window.history.state, "", url));
      if (!code) return;
      const form = new FormData();
      form.set("code", code);
      startTransition(() => validate(form));
    };
    take();
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, [validate]);

  if (preview.invite) {
    return (
      <div className="flex flex-col gap-4">
        <p className="flex items-center gap-2 text-body-sm font-semibold text-success" role="status">
          <PortalIcon name="badgeCheck" className="size-[18px]" />
          Código validado
        </p>
        <ActivateStep key={preview.invite.code} preview={preview} />
      </div>
    );
  }
  return (
    <form action={validate} className="flex flex-col gap-4">
      <Messages state={preview} />
      {validating ? <p role="status" className="text-body-sm text-on-surface-variant">A validar o código do convite…</p> : null}
      <TextField
        label="Código de convite"
        name="code"
        icon="key"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        required
        maxLength={20}
        placeholder="XXXX-XXXX-XXXX"
        hint="O código que o seu gestor de conta lhe enviou. Vale 7 dias."
        defaultValue={preview.kept?.code ?? ""}
        key={preview.kept?.code ?? ""}
      />
      <Submit>Validar código</Submit>
    </form>
  );
}

export function RecoverForm() {
  const [state, action] = useActionState(requestResetAction, EMPTY_ENTRY);
  return (
    <form action={action} className="flex flex-col gap-4">
      <Messages state={state} />
      {state.success ? null : (
        <>
          <TextField label="E-mail" name="email" type="email" icon="mail" autoComplete="email" inputMode="email" required maxLength={254} placeholder="nome@empresa.ao" defaultValue={state.kept?.email ?? ""} key={state.kept?.email ?? ""} />
          <Submit>Enviar link</Submit>
        </>
      )}
    </form>
  );
}

export function ResetForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPasswordAction, EMPTY_ENTRY);
  return (
    <form action={action} className="flex flex-col gap-4">
      <Messages state={state} />
      <input type="hidden" name="token" value={token} />
      <PasswordField name="password" label="Nova palavra-passe" autoComplete="new-password" meterFor="" />
      <Submit icon="check">Guardar e voltar a entrar</Submit>
    </form>
  );
}
