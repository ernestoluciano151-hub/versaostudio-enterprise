import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "./_components/site-chrome";

// Site público (ADR-029): páginas estáticas, indexáveis, sem sessão.
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-30 focus:rounded-full focus:bg-gold focus:px-4 focus:py-2 focus:text-espresso">
        Saltar para o conteúdo
      </a>
      <SiteHeader />
      <main id="conteudo">{children}</main>
      <SiteFooter />
    </>
  );
}
