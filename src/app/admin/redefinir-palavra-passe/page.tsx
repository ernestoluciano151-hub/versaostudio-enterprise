import type { Metadata } from "next";
import Link from "next/link";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/domain/identity/password-policy";
import { resetPasswordAction } from "../actions";
import { ActionForm } from "../_components/action-form";
import { Submit } from "../_components/submit";
import { Alert, AuthShell, Field } from "../_components/ui";

export const metadata: Metadata = { title: "Definir palavra-passe", referrer: "no-referrer" };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const token = (await searchParams).token ?? "";
  return (
    <AuthShell title="Definir palavra-passe" subtitle={`Pelo menos ${PASSWORD_MIN} caracteres. Uma frase com várias palavras é fácil de lembrar e difícil de adivinhar.`}>
      {token ? (
        <ActionForm action={resetPasswordAction}>
          <input type="hidden" name="token" value={token} />
          <Field label="Nova palavra-passe" name="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} autoFocus />
          <Field label="Repetir a palavra-passe" name="confirm" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} />
          <Submit>Guardar</Submit>
        </ActionForm>
      ) : <Alert kind="error">Link incompleto. Abra o link exactamente como o recebeu.</Alert>}
      <Link href="/admin/entrar" className="text-sm text-gold-light underline underline-offset-4">Ir para entrar</Link>
    </AuthShell>
  );
}
