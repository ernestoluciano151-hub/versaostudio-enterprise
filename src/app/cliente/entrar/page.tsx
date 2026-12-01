// /cliente/entrar: separadores «Entrar» e «Activar convite» (ADR-036 Fase 3). Os separadores são links
// (?separador=convite): funcionam sem JavaScript e cada um tem o seu endereço.
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentClient } from "../_lib/guard";
import { Notice } from "./_components/fields";
import { InviteForm, SignInForm } from "./_components/forms";

type Search = Promise<Record<string, string | string[] | undefined>>;

const NOTICES: Record<string, string> = {
  activada: "Acesso activado. Entre com o seu e-mail e a palavra-passe que escolheu.",
  redefinida: "Palavra-passe definida. Entre com a nova palavra-passe.",
  saida: "Saiu da Área do Cliente.",
};

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ClientSignInPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const resolution = await currentClient();
  if (resolution.status === "ok") redirect("/cliente");

  const tab = one(params.separador) === "convite" ? "convite" : "entrar";
  const notice = one(params.activada) ? NOTICES.activada : one(params.senha) === "redefinida" ? NOTICES.redefinida : one(params.saida) ? NOTICES.saida : undefined;
  // Sessão da equipa (ou de uma conta sem empresa cliente): não entra aqui como cliente.
  const blocked = resolution.status === "not_client" || one(params.aviso) === "sem-acesso";

  const tabClass = (active: boolean) =>
    `flex min-h-11 flex-1 items-center justify-center rounded-lg px-3 text-label-ui font-semibold ${active ? "bg-primary text-on-primary" : "text-on-surface-variant hover:text-on-surface"}`;

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Entrar ou activar convite" className="flex gap-1 rounded-xl bg-surface-lowest p-1">
        <Link href="/cliente/entrar" aria-current={tab === "entrar" ? "page" : undefined} className={tabClass(tab === "entrar")}>Entrar</Link>
        <Link href="/cliente/entrar?separador=convite" aria-current={tab === "convite" ? "page" : undefined} className={tabClass(tab === "convite")}>Activar convite</Link>
      </nav>

      {blocked ? (
        <Notice kind="info">
          Esta sessão não dá acesso à Área do Cliente. Se é da equipa da Versão Digital, use o <Link href="/admin" className="font-semibold text-primary underline">backoffice</Link>; se é cliente, saia e entre com a conta que recebeu no convite.
        </Notice>
      ) : null}

      {tab === "entrar" ? (
        <>
          <div className="flex flex-col gap-1.5">
            <h2 className="font-display text-headline-md font-bold text-on-surface">Entrar na sua conta</h2>
            <p className="text-body-sm text-on-surface-variant">Use o e-mail e a palavra-passe da sua conta na Área do Cliente.</p>
          </div>
          <SignInForm notice={notice} />
        </>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <h2 className="font-display text-headline-md font-bold text-on-surface">Activar convite</h2>
            <p className="text-body-sm text-on-surface-variant">Introduza o código que o seu gestor de conta lhe enviou para criar o seu acesso.</p>
          </div>
          <InviteForm />
        </>
      )}
    </div>
  );
}
