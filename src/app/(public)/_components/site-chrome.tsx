import Link from "next/link";
import { SERVICES } from "@/domain/content/services";
import { SITE, whatsappUrl } from "@/domain/content/site";

// Cabeçalho e rodapé do site público. Sem JavaScript no cliente: o menu do telemóvel é um <details>.

/**
 * Símbolo da marca: três cubos dourados em degrau (Prestige Liquid Glass, «3-step ascending golden cubes»).
 * A mesma geometria do favicon (src/app/icon.svg). Decorativo: o nome ao lado é o texto da ligação.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 38 20" aria-hidden="true" focusable="false" className={className} fill="currentColor">
      <rect x="0" y="10" width="10" height="10" rx="2" fillOpacity="0.6" />
      <rect x="14" y="6" width="10" height="14" rx="2" fillOpacity="0.8" />
      <rect x="28" y="0" width="10" height="20" rx="2" />
    </svg>
  );
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-20 border-b border-gold/15 bg-espresso/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 md:px-8">
        <Link href="/" className="flex items-center gap-2.5 font-display text-lg font-bold tracking-wide text-cream">
          <BrandMark className="h-5 w-auto text-gold-light" />
          <span>Versão <span className="text-gold-light">Digital</span></span>
        </Link>
        <nav aria-label="Principal" className="hidden items-center gap-1 text-sm md:flex">
          <Link href="/" className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">Início</Link>
          {SERVICES.map((s) => (
            <Link key={s.slug} href={s.seo.path} className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">{s.name}</Link>
          ))}
          <Link href="/#contacto" className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">Contacto</Link>
          <a href={whatsappUrl("Olá Versão Digital!")} rel="noopener" className="btn-prestige ml-2 px-4 py-2">Orçamento Grátis</a>
        </nav>
        <details className="relative md:hidden">
          <summary className="cursor-pointer list-none rounded-full border border-gold/30 px-4 py-2 text-sm text-cream">Menu</summary>
          <nav aria-label="Principal (telemóvel)" className="glass absolute right-0 mt-2 flex w-64 flex-col p-2 text-sm">
            <Link href="/" className="rounded-lg px-3 py-3 text-cream hover:bg-gold/10">Início</Link>
            {SERVICES.map((s) => (
              <Link key={s.slug} href={s.seo.path} className="rounded-lg px-3 py-3 text-cream hover:bg-gold/10">{s.name}</Link>
            ))}
            <Link href="/#contacto" className="rounded-lg px-3 py-3 text-cream hover:bg-gold/10">Contacto</Link>
            <a href={whatsappUrl("Olá Versão Digital!")} rel="noopener" className="btn-prestige mt-2 px-4 py-3 text-center">Orçamento Grátis</a>
          </nav>
        </details>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-gold/15 bg-espresso-low">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 md:grid-cols-4 md:px-8">
        <div className="flex flex-col gap-2 md:col-span-2">
          <p className="font-display text-lg font-bold text-cream">Versão <span className="text-gold-light">Digital</span></p>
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
        © {new Date().getFullYear()} {SITE.name} · Todos os direitos reservados
      </p>
    </footer>
  );
}
