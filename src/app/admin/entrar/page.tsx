import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signInAction } from "../actions";
import { ActionForm, KeptField } from "../_components/action-form";
import { Submit } from "../_components/submit";
import { AuthShell, Field } from "../_components/ui";
import { currentResolution } from "../_lib/guard";

export const metadata: Metadata = { title: "Entrar" };

export default async function SignInPage() {
  if ((await currentResolution()).status === "ok") redirect("/admin");
  return (
    <AuthShell title="Entrar" subtitle="Acesso reservado à equipa da Versão Digital.">
      <ActionForm action={signInAction}>
        <KeptField label="E-mail" name="email" type="email" autoComplete="username" inputMode="email" required maxLength={254} autoFocus />
        <Field label="Palavra-passe" name="password" type="password" autoComplete="current-password" required maxLength={128} />
        <Submit>Continuar</Submit>
      </ActionForm>
      <Link href="/admin/recuperar" className="text-sm text-gold-light underline underline-offset-4">Esqueci-me da palavra-passe</Link>
    </AuthShell>
  );
}
