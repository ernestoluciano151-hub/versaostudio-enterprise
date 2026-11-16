import type { Metadata } from "next";
import Link from "next/link";
import { failureMessage } from "@/application/identity/errors";
import { previewInvitation } from "@/application/identity/members";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/domain/identity/password-policy";
import { identity } from "@/infra/identity/container";
import { acceptInvitationAction } from "../actions";
import { ActionForm } from "../_components/action-form";
import { Submit } from "../_components/submit";
import { Alert, AuthShell, Field, ROLE_LABELS } from "../_components/ui";

export const metadata: Metadata = { title: "Convite", referrer: "no-referrer" };

export default async function InvitationPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const token = (await searchParams).token ?? "";
  const preview = await previewInvitation(identity(), token);
  if (!preview.ok) {
    return (
      <AuthShell title="Convite">
        <Alert kind="error">{failureMessage(preview)}</Alert>
        <Link href="/admin/entrar" className="text-sm text-gold-light underline underline-offset-4">Ir para entrar</Link>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="Juntar-se à equipa" subtitle={`${preview.organizationName} convidou ${preview.email} como ${ROLE_LABELS[preview.role] ?? preview.role}.`}>
      <ActionForm action={acceptInvitationAction}>
        <input type="hidden" name="token" value={token} />
        {preview.existingAccount ? (
          <>
            <input type="hidden" name="existing" value="1" />
            <p className="text-sm text-on-surface-variant">Já tem conta com este e-mail. Confirme com a sua palavra-passe actual.</p>
            <Field label="Palavra-passe actual" name="password" type="password" autoComplete="current-password" required maxLength={PASSWORD_MAX} />
          </>
        ) : (
          <>
            <Field label="Nome" name="name" autoComplete="name" required minLength={2} maxLength={120} autoFocus />
            <Field label="Palavra-passe" name="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} hint={`Pelo menos ${PASSWORD_MIN} caracteres; uma frase funciona bem.`} />
            <Field label="Repetir a palavra-passe" name="confirm" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} />
          </>
        )}
        <Submit>Aceitar convite</Submit>
      </ActionForm>
      <Link href="/admin/entrar" className="text-sm text-gold-light underline underline-offset-4">Já aceitei: entrar</Link>
    </AuthShell>
  );
}
