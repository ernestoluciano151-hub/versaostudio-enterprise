import type { Metadata } from "next";
import Link from "next/link";
import { verifySecondFactorAction } from "../../actions";
import { ActionForm } from "../../_components/action-form";
import { Submit } from "../../_components/submit";
import { AuthShell, Field } from "../../_components/ui";

export const metadata: Metadata = { title: "Verificação em dois passos" };

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ recuperacao?: string }> }) {
  const backup = (await searchParams).recuperacao === "1";
  return (
    <AuthShell title="Verificação em dois passos" subtitle={backup ? "Use um dos códigos de recuperação que guardou ao configurar a conta. Cada código só funciona uma vez." : "Introduza o código de 6 dígitos da aplicação autenticadora."}>
      <ActionForm action={verifySecondFactorAction}>
        <input type="hidden" name="kind" value={backup ? "backup" : "totp"} />
        {backup
          ? <Field label="Código de recuperação" name="code" autoComplete="off" required maxLength={32} autoFocus />
          : <Field label="Código" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required maxLength={7} autoFocus />}
        <Submit>Verificar</Submit>
      </ActionForm>
      <div className="flex flex-col gap-2 text-sm">
        <Link href={backup ? "/admin/entrar/verificar" : "/admin/entrar/verificar?recuperacao=1"} className="text-gold-light underline underline-offset-4">
          {backup ? "Usar o código da aplicação" : "Não tenho o telemóvel: usar um código de recuperação"}
        </Link>
        <p className="text-on-surface-variant">O desafio expira em 10 minutos. Se expirar, volte a <Link href="/admin/entrar" className="underline">entrar</Link>.</p>
      </div>
    </AuthShell>
  );
}
