import type { Metadata } from "next";
import Link from "next/link";

// 403 (forbidden() da ADR-034, Fase 3): a resposta a quem abre um painel que não é o seu. Sem a moldura do
// backoffice (o layout raiz não a tem), com o caminho de volta para o próprio painel.
export const metadata: Metadata = { title: "Sem acesso", robots: { index: false, follow: false } };

export default function Forbidden() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 bg-espresso px-4 text-center">
      <p className="text-label-ui uppercase tracking-widest text-primary">Erro 403</p>
      <h1 className="font-display text-headline-md text-cream">Não tem acesso a esta página</h1>
      <p className="text-body-md text-on-surface-variant">Cada membro da equipa abre o seu próprio painel. Se precisa deste, peça ao titular.</p>
      <Link href="/admin" className="inline-flex min-h-11 items-center rounded-xl bg-primary px-5 font-semibold text-on-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        Ir para o meu painel
      </Link>
    </main>
  );
}
