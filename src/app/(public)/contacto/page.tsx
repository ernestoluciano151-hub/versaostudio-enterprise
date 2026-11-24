import type { Metadata } from "next";
import { Suspense } from "react";
import { CONTACT_PAGE } from "@/domain/content/pages";
import { QUOTE_ANCHOR, urgentHref } from "@/domain/content/quote";
import { webPageJsonLd } from "@/domain/content/seo";
import { SITE } from "@/domain/content/site";
import { Hero, JsonLdScript } from "../_components/sections";
import { QuoteForm } from "./quote-form";

// Pedir orçamento (SP-3, ADR-032). A página é estática; só o envio do formulário chega à base.
const { seo } = CONTACT_PAGE;

export const metadata: Metadata = {
  title: { absolute: seo.title },
  description: seo.description,
  alternates: { canonical: seo.path },
  openGraph: { type: "website", url: seo.path, title: seo.title, description: seo.description, siteName: SITE.name, locale: SITE.locale },
  twitter: { card: "summary_large_image", title: seo.title, description: seo.description },
};

export default function ContactPage() {
  return (
    <>
      <JsonLdScript data={webPageJsonLd("ContactPage", seo)} />
      <Hero kicker={CONTACT_PAGE.kicker} heading={CONTACT_PAGE.heading} tagline={CONTACT_PAGE.intro} />
      <section id={QUOTE_ANCHOR} aria-label="Formulário de pedido de orçamento" className="mx-auto grid max-w-6xl scroll-mt-24 gap-8 px-4 pb-16 md:px-8 lg:grid-cols-[2fr_1fr]">
        <Suspense fallback={<div className="glass min-h-96 p-6" />}>
          <QuoteForm />
        </Suspense>
        <aside className="flex flex-col gap-4">
          <div className="glass flex flex-col gap-3 p-6">
            <h2 className="font-display text-2xl font-bold text-cream">{CONTACT_PAGE.urgentTitle}</h2>
            <p className="text-on-surface-variant">{CONTACT_PAGE.urgentText}</p>
            <a href={urgentHref()} rel="noopener" className="btn-prestige px-5 py-3 text-center">Orçamento urgente</a>
          </div>
          <dl className="glass flex flex-col gap-4 p-6 text-sm">
            <div><dt className="label-caps text-gold">Telefone e WhatsApp</dt><dd><a href={`tel:${SITE.phoneE164}`} className="text-cream hover:text-gold-light">{SITE.phone}</a></dd></div>
            <div><dt className="label-caps text-gold">E-mail</dt><dd><a href={`mailto:${SITE.email}`} className="text-cream hover:text-gold-light">{SITE.email}</a></dd></div>
            <div><dt className="label-caps text-gold">Estúdio</dt><dd className="text-on-surface-variant">{SITE.address.street}, {SITE.address.city}</dd></div>
            <div><dt className="label-caps text-gold">Horário</dt><dd className="text-on-surface-variant">{SITE.hours.label}<br />{SITE.hours.whatsapp}</dd></div>
          </dl>
        </aside>
      </section>
    </>
  );
}
