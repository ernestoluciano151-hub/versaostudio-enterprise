import type { Metadata } from "next";
import Link from "next/link";
import { requestResetAction } from "../actions";
import { ActionForm } from "../_components/action-form";
import { Submit } from "../_components/submit";
import { AuthShell, Field } from "../_components/ui";

export const metadata: Metadata = { title: "Recuperar acesso" };

export default function RecoverPage() {
  return (
    <AuthShell title="Recuperar acesso" subtitle="Indique o e-mail da sua conta.">
      <ActionForm action={requestResetAction}>
        <Field label="E-mail" name="email" type="email" autoComplete="username" inputMode="email" required maxLength={254} autoFocus />
        <Submit>Pedir link</Submit>
      </ActionForm>
      <Link href="/admin/entrar" className="text-sm text-gold-light underline underline-offset-4">Voltar a entrar</Link>
    </AuthShell>
  );
}
