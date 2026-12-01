// Menu do site público (ADR-042, ecrã «Início» do Stitch). As entradas apontam para as secções da Página Inicial
// e funcionam de qualquer página. «Portfólio» só aparece quando a secção existe (D4: sem itens reais, não há).
import { HOME_QUOTE_HREF } from "@/domain/content/quote";

export interface SiteNavItem {
  readonly label: string;
  readonly href: string;
}

export const CLIENT_AREA_HREF = "/cliente/entrar";
export { HOME_QUOTE_HREF };

export function siteNav(opts: { hasPortfolio: boolean }): readonly SiteNavItem[] {
  return [
    { label: "Início", href: "/#inicio" },
    { label: "Serviços", href: "/#servicos" },
    ...(opts.hasPortfolio ? [{ label: "Portfólio", href: "/#portfolio" }] : []),
    { label: "Podcast", href: "/#podcast" },
    { label: "Sobre", href: "/#sobre" },
    { label: "Contactos", href: "/#contactos" },
  ];
}
