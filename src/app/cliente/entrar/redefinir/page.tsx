// Definir a nova palavra-passe com o link do e-mail (ADR-036 Fase 3). O token só se valida ao guardar; no fim,
// as sessões abertas da conta acabam (account.ts).
import Link from "next/link";
import { Notice } from "../_components/fields";
import { ResetForm } from "../_components/forms";

type Search = Promise<Record<string, string | string[] | undefined>>;

export default async function ClientResetPage({ searchParams }: { searchParams: Search }) {
  const raw = (await searchParams).token;
  const token = typeof raw === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(raw) ? raw : null;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-headline-md font-bold text-on-surface">Nova palavra-passe</h2>
        <p className="text-body-sm text-on-surface-variant">Escolha uma palavra-passe que não use noutros sítios.</p>
      </div>
      {token ? <ResetForm token={token} /> : (
        <>
          <Notice kind="error">Este link é inválido, já foi usado ou expirou. Peça um novo.</Notice>
          <Link href="/cliente/entrar/recuperar" className="self-start text-body-sm font-semibold text-primary hover:underline">Pedir um link novo</Link>
        </>
      )}
    </div>
  );
}
