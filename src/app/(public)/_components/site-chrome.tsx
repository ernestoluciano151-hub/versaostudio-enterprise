import Link from "next/link";
import { SERVICES } from "@/domain/content/services";
import { PRIVACY_PATH, QUOTE_PATH, quoteHref } from "@/domain/content/quote";
import { SITE } from "@/domain/content/site";
import { BrandLogo } from "@/components/brand/BrandLogo";

// Cabeçalho e rodapé do site público. Sem JavaScript no cliente: o menu do telemóvel é um <details>.
// Navegação completa só a partir de 1024 px: com o logótipo oficial, a 768 px não cabia (regressão de 24/11).

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-20 border-b border-gold/15 bg-espresso/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 md:px-8">
        <Link href="/" className="rounded-lg">
          <BrandLogo variant="header" />
        </Link>
        <nav aria-label="Principal" className="hidden items-center gap-1 text-sm lg:flex">
          <Link href="/" className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">Início</Link>
          {SERVICES.map((s) => (
            <Link key={s.slug} href={s.seo.path} className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">{s.name}</Link>
          ))}
          <Link href={QUOTE_PATH} className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">Contacto</Link>
          <Link href={quoteHref()} className="btn-prestige ml-2 px-4 py-2">Pedir orçamento</Link>
        </nav>
        <details className="relative lg:hidden">
          <summary className="cursor-pointer list-none rounded-full border border-gold/30 px-4 py-2 text-sm text-cream">Menu</summary>
          <nav aria-label="Principal (telemóvel)" className="glass absolute right-0 mt-2 flex w-64 flex-col p-2 text-sm">
            <Link href="/" className="rounded-lg px-3 py-3 text-cream hover:bg-gold/10">Início</Link>
            {SERVICES.map((s) => (
              <Link key={s.slug} href={s.seo.path} className="rounded-lg px-3 py-3 text-cream hover:bg-gold/10">{s.name}</Link>
            ))}
            <Link href={QUOTE_PATH} className="rounded-lg px-3 py-3 text-cream hover:bg-gold/10">Contacto</Link>
            <Link href={quoteHref()} className="btn-prestige mt-2 px-4 py-3 text-center">Pedir orçamento</Link>
          </nav>
        </details>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="relative overflow-hidden border-t border-gold/15 bg-espresso-low">
      <BrandLogo variant="watermark" className="absolute -right-6 -bottom-6 hidden md:inline-flex" />
      <div className="relative mx-auto grid max-w-6xl gap-8 px-4 py-12 md:grid-cols-4 md:px-8">
        <div className="flex flex-col gap-3 md:col-span-2">
          <BrandLogo variant="header" />
          <p className="text-on-surface-variant">{SITE.about} {SITE.address.city}, {SITE.address.countryName}.</p>
          <p className="text-on-surface-variant">{SITE.slogan}</p>
        </div>
        <div className="flex flex-col gap-2">
          <p className="label-caps text-gold">Serviços</p>
          {SERVICES.map((s) => (
            <Link key={s.slug} href={s.seo.path} className="text-on-surface-variant hover:text-cream">{s.name}</Link>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          <p className="label-caps text-gold">Contacto</p>
          <a href={`tel:${SITE.phoneE164}`} className="text-on-surface-variant hover:text-cream">{SITE.phone}</a>
          <a href={`mailto:${SITE.email}`} className="text-on-surface-variant hover:text-cream">{SITE.email}</a>
          <div className="flex flex-wrap gap-3">
            {SITE.social.map((s) => (
              <a key={s.name} href={s.url} rel="noopener" className="text-on-surface-variant hover:text-cream">{s.name}</a>
            ))}
          </div>
        </div>
      </div>
      <p className="border-t border-gold/10 px-4 py-4 text-center text-sm text-on-surface-variant">
        © {new Date().getFullYear()} {SITE.name} · Todos os direitos reservados · <Link href={PRIVACY_PATH} className="hover:text-cream">Política de privacidade</Link>
      </p>
    </footer>
  );
}
