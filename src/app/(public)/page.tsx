import type { Metadata } from "next";
import Link from "next/link";
import { HOME } from "@/domain/content/home";
import { organizationJsonLd } from "@/domain/content/seo";
import { SITE, whatsappUrl } from "@/domain/content/site";
import { CtaBlock, Hero, ItemGrid, JsonLdScript, PackagesView, SectionHeading } from "./_components/sections";

export const metadata: Metadata = {
  title: { absolute: HOME.seo.title },
  description: HOME.seo.description,
  alternates: { canonical: HOME.seo.path },
  openGraph: { type: "website", url: HOME.seo.path, title: HOME.seo.title, description: HOME.seo.description, siteName: SITE.name, locale: SITE.locale },
  twitter: { card: "summary_large_image", title: HOME.seo.title, description: HOME.seo.description },
};

export default function HomePage() {
  return (
    <>
      <JsonLdScript data={organizationJsonLd()} />
      <Hero kicker={HOME.kicker} heading={HOME.heading} tagline={HOME.tagline}>
        <a href="#servicos" className="btn-prestige px-6 py-3 text-center">Ver Serviços</a>
        <a href={whatsappUrl("Olá Versão Digital!")} rel="noopener" className="rounded-full border border-gold/40 px-6 py-3 text-center text-cream hover:bg-gold/10">Falar Connosco</a>
      </Hero>

      <section id="servicos" aria-labelledby="servicos-titulo" className="mx-auto flex max-w-6xl scroll-mt-20 flex-col gap-8 px-4 py-12 md:px-8">
        <SectionHeading eyebrow={HOME.services.eyebrow} heading={HOME.services.heading} intro={HOME.services.intro} id="servicos-titulo" />
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {HOME.services.items.map((s) => (
            <li key={s.title} className="glass flex flex-col gap-2 p-5">
              <span className="label-caps text-gold">{s.category}</span>
              <h3 className="font-display text-xl font-bold text-cream">{s.title}</h3>
              <p className="text-on-surface-variant">{s.text}</p>
              {s.slug ? (
                <Link href={`/servicos/${s.slug}`} className="mt-auto pt-2 font-semibold text-gold-light hover:text-gold-hover">
                  Ver detalhes<span className="sr-only"> de {s.title}</span> →
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <ItemGrid section={HOME.process} numbered id="metodo" />
      <div id="pacotes" className="scroll-mt-20">
        <PackagesView packages={HOME.packages} whatsappText="Olá Versão Digital! Quero um orçamento para um plano de Marketing 360°." id="pacotes-titulo" />
      </div>
      <CtaBlock cta={HOME.cta} />

      <section id="contacto" aria-labelledby="contacto-titulo" className="mx-auto flex max-w-6xl scroll-mt-20 flex-col gap-8 px-4 py-12 md:px-8">
        <SectionHeading eyebrow={HOME.contact.eyebrow} heading={HOME.contact.heading} intro={HOME.contact.intro} id="contacto-titulo" />
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="glass flex flex-col gap-1 p-5">
            <dt className="label-caps text-gold">WhatsApp & Telefone</dt>
            <dd><a href={`tel:${SITE.phoneE164}`} className="text-cream hover:text-gold-light">{SITE.phone}</a></dd>
          </div>
          <div className="glass flex flex-col gap-1 p-5">
            <dt className="label-caps text-gold">E-mail</dt>
            <dd><a href={`mailto:${SITE.email}`} className="break-all text-cream hover:text-gold-light">{SITE.email}</a></dd>
          </div>
          <div className="glass flex flex-col gap-1 p-5">
            <dt className="label-caps text-gold">Localização</dt>
            <dd className="text-on-surface-variant">{SITE.address.street}<br />{SITE.address.city}, {SITE.address.countryName}</dd>
          </div>
          <div className="glass flex flex-col gap-1 p-5">
            <dt className="label-caps text-gold">Horário</dt>
            <dd className="text-on-surface-variant">{SITE.hours.label}<br />{SITE.hours.whatsapp}</dd>
          </div>
        </dl>
      </section>
    </>
  );
}
