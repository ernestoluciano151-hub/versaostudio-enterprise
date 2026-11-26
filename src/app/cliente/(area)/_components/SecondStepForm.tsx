"use client";
// Ligar ou desligar o segundo passo (código por e-mail) nas Definições. Pede a palavra-passe.
import { useActionState } from "react";
import { Notice, PasswordField, Submit } from "../../entrar/_components/fields";
import { type FormState, secondStepAction } from "../_actions/portal-actions";

const INITIAL: FormState = { status: "idle" };

export function SecondStepForm({ enabled }: { enabled: boolean }) {
  const [state, action] = useActionState(secondStepAction, INITIAL);
  if (state.status === "ok") return <Notice kind="success">{state.message}</Notice>;
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="enable" value={enabled ? "false" : "true"} />
      {state.status === "error" && state.message ? <Notice kind="error">{state.message}</Notice> : null}
      <PasswordField name="password" label="Confirme com a sua palavra-passe" autoComplete="current-password" />
      <Submit icon={enabled ? "lock" : "shield"}>{enabled ? "Desligar o segundo passo" : "Ligar o segundo passo"}</Submit>
    </form>
  );
}
