import Link from "next/link";
import { PortalIcon } from "@/app/cliente/_components/PortalIcon";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { ObfuscatedEmail } from "@/components/contact/ObfuscatedEmail";
import { FOOTER_MAILBOXES, MAILBOXES } from "@/domain/content/contacts";
import { CORE_SERVICES } from "@/domain/content/core-services";
import { PORTFOLIO, visibleItems } from "@/domain/content/home-showcase";
import { PRIVACY_PATH } from "@/domain/content/quote";
import { TERMS_APPROVED, TERMS_PATH } from "@/domain/content/terms";
import { SITE, fullAddress, whatsappUrl } from "@/domain/content/site";
import { SHOW_EXAMPLES } from "../_lib/show-examples";
import { CLIENT_AREA_HREF, HOME_QUOTE_HREF, siteNav } from "../_lib/site-nav";
import { SiteMobileMenu } from "./SiteMobileMenu";

// Cabeçalho e rodapé do site público (ADR-042, ecrã «Início» do Stitch). Componentes de servidor: só o menu do
// telemóvel corre no browser, e mesmo esse abre sem JavaScript (<details>). Menu completo a partir de 1280 px:
// com seis entradas e dois botões, a 1024 px não cabia ao lado do logótipo.

const NAV = siteNav({ hasPortfolio: visibleItems(PORTFOLIO, SHOW_EXAMPLES).length > 0 });

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-20 border-b border-gold/15 bg-espresso/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 md:px-8">
        <Link href="/" className="shrink-0 rounded-lg">
          <BrandLogo variant="header" />
        </Link>
        <nav aria-label="Principal" className="hidden items-center gap-1 text-sm xl:flex">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">{item.label}</Link>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <Link
            href={CLIENT_AREA_HREF}
            className="hidden min-h-11 items-center gap-2 rounded-full border border-gold/40 px-4 text-sm text-cream hover:bg-gold/10 md:flex"
          >
            <PortalIcon name="user" className="size-4 text-gold-light" />
            Área do Cliente
          </Link>
          <Link href={HOME_QUOTE_HREF} className="btn-prestige hidden min-h-11 items-center px-4 text-sm sm:flex">Pedir orçamento</Link>
          <SiteMobileMenu>
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="rounded-lg px-3 py-3 text-cream hover:bg-gold/10">{item.label}</Link>
            ))}
            <Link href={CLIENT_AREA_HREF} className="mt-2 flex items-center gap-2 rounded-lg border border-gold/30 px-3 py-3 text-cream hover:bg-gold/10">
              <PortalIcon name="user" className="size-4 text-gold-light" />
              Área do Cliente
            </Link>
            <Link href={HOME_QUOTE_HREF} className="btn-prestige mt-2 px-4 py-3 text-center">Pedir orçamento</Link>
          </SiteMobileMenu>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer id="contactos" className="relative scroll-mt-20 overflow-hidden border-t border-gold/15 bg-espresso-low">
      <BrandLogo variant="watermark" className="absolute -right-6 -bottom-6 hidden md:inline-flex" />
      <div className="relative mx-auto grid max-w-7xl gap-10 px-4 py-12 md:grid-cols-2 md:px-8 lg:grid-cols-4">
        <div className="flex flex-col gap-3">
          <BrandLogo variant="header" />
          <p className="text-on-surface-variant">{SITE.about} {SITE.address.city}, {SITE.address.countryName}.</p>
          <p className="text-on-surface-variant">{SITE.slogan}</p>
        </div>
        <div className="flex flex-col gap-2">
          <h2 className="label-caps text-gold">Serviços</h2>
          <ul className="flex flex-col gap-2">
            {CORE_SERVICES.map((s) => (
              <li key={s.key}>
                <Link href={s.href ?? "/#servicos"} className="text-on-surface-variant hover:text-cream">{s.name}</Link>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-2">
          <h2 className="label-caps text-gold">Empresa</h2>
          <ul className="flex flex-col gap-2">
            <li><Link href="/#sobre" className="text-on-surface-variant hover:text-cream">Sobre nós</Link></li>
            <li><Link href="/#podcast" className="text-on-surface-variant hover:text-cream">Versão de Negócios Podcast</Link></li>
            <li><Link href={HOME_QUOTE_HREF} className="text-on-surface-variant hover:text-cream">Pedir orçamento</Link></li>
            <li><Link href={CLIENT_AREA_HREF} className="text-on-surface-variant hover:text-cream">Área do Cliente</Link></li>
          </ul>
        </div>
        <div className="flex flex-col gap-2">
          <h2 className="label-caps text-gold">Contactos</h2>
          <address className="flex flex-col gap-2 not-italic text-on-surface-variant">
            <a href={`tel:${SITE.phoneE164}`} className="hover:text-cream">{SITE.phone}</a>
            <a href={whatsappUrl("Olá Versão Digital! Gostava de falar convosco.")} rel="noopener" className="hover:text-cream">WhatsApp</a>
            <a href={`mailto:${SITE.email}`} className="break-all hover:text-cream">{SITE.email}</a>
            <span>{fullAddress()}</span>
            <span>{SITE.hours.label}</span>
          </address>
          <ul className="mt-1 flex flex-wrap gap-3">
            {SITE.social.map((s) => (
              <li key={s.name}><a href={s.url} rel="noopener" className="text-on-surface-variant hover:text-cream">{s.name}</a></li>
            ))}
          </ul>
        </div>
      </div>
      {/* As outras caixas (ADR-044): discretas e montadas no browser. O geral@ fica por cima, em texto simples. */}
      <ul aria-label="Outros contactos por e-mail" className="relative flex flex-wrap justify-center gap-x-5 gap-y-2 border-t border-gold/10 px-4 py-4 text-sm text-on-surface-variant">
        {FOOTER_MAILBOXES.map((key) => (
          <li key={key}>
            <ObfuscatedEmail mailbox={key} subject={`${MAILBOXES[key].label} - Site`} className="hover:text-cream" />
          </li>
        ))}
      </ul>
      {/* Os Termos só aparecem com o texto aprovado pelo responsável (ADR-042): sem isso, a página é 404 em produção. */}
      <p className="relative border-t border-gold/10 px-4 py-4 text-center text-sm text-on-surface-variant">
        © {new Date().getFullYear()} {SITE.legalName} <span aria-hidden="true">·</span> NIF {SITE.taxId} <span aria-hidden="true">·</span>{" "}
        Todos os direitos reservados <span aria-hidden="true">·</span>{" "}
        <Link href={PRIVACY_PATH} className="hover:text-cream">Política de privacidade</Link>
        {TERMS_APPROVED ? (
          <>
            {" "}<span aria-hidden="true">·</span>{" "}
            <Link href={TERMS_PATH} className="hover:text-cream">Termos de utilização</Link>
          </>
        ) : null}
      </p>
    </footer>
  );
}
