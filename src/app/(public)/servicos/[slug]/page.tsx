import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SERVICE_CONTACTS } from "@/domain/content/contacts";
import { faqJsonLd, serviceJsonLd } from "@/domain/content/seo";
import { SERVICES, findService } from "@/domain/content/services";
import { SERVICE_BY_SLUG } from "@/domain/content/quote";
import { SITE, whatsappUrl } from "@/domain/content/site";
import { CtaBlock, FaqList, Hero, ItemGrid, JsonLdScript, PackagesView, QuoteButtons } from "../../_components/sections";

// Páginas de serviço (ADR-029): geradas no build, só para os slugs do conteúdo. Outro slug → 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return SERVICES.map((s) => ({ slug: s.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const service = findService((await params).slug);
  if (!service) return {};
  const { seo } = service;
  return {
    title: { absolute: seo.title },
    description: seo.description,
    alternates: { canonical: seo.path },
    openGraph: { type: "website", url: seo.path, title: seo.title, description: seo.description, siteName: SITE.name, locale: SITE.locale },
    twitter: { card: "summary_large_image", title: seo.title, description: seo.description },
  };
}

export default async function ServicePageRoute({ params }: { params: Promise<{ slug: string }> }) {
  const service = findService((await params).slug);
  if (!service) notFound();
  const faq = faqJsonLd(service.faq);
  const others = SERVICES.filter((s) => s.slug !== service.slug);
  const quote = SERVICE_BY_SLUG[service.slug];
  return (
    <>
      <JsonLdScript data={serviceJsonLd(service)} />
      {faq ? <JsonLdScript data={faq} /> : null}
      <nav aria-label="Caminho" className="mx-auto max-w-6xl px-4 pt-6 text-sm text-on-surface-variant md:px-8">
        <Link href="/" className="hover:text-cream">Início</Link> <span aria-hidden="true">/</span> <span>Serviços</span>{" "}
        <span aria-hidden="true">/</span> <span aria-current="page" className="text-cream">{service.name}</span>
      </nav>
      <Hero kicker={service.kicker} heading={service.heading} tagline={service.tagline}>
        <QuoteButtons service={quote} />
      </Hero>
      <div id="servicos" className="scroll-mt-20">
        <ItemGrid section={service.offerings} numbered id="oferta" />
      </div>
      {service.extras.map((extra, i) => (
        <ItemGrid key={extra.heading} section={extra} id={`extra-${i}`} />
      ))}
      {service.process ? <ItemGrid section={service.process} numbered id="processo" /> : null}
      <div id="pacotes" className="scroll-mt-20">
        <PackagesView packages={service.packages} service={quote} id="pacotes-titulo" />
        {service.morePackages?.map((more, i) => <PackagesView key={more.heading} packages={more} service={quote} id={`pacotes-titulo-${i + 2}`} />)}
      </div>
      <FaqList faq={service.faq} />
      <CtaBlock cta={service.cta} service={quote} contact={SERVICE_CONTACTS[service.slug]} />
      <section aria-labelledby="outros" className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-12 md:px-8">
        <h2 id="outros" className="font-display text-2xl font-bold text-cream">Outros serviços</h2>
        <ul className="flex flex-wrap gap-3">
          {others.map((s) => (
            <li key={s.slug}>
              <Link href={s.seo.path} className="inline-block rounded-full border border-gold/40 px-5 py-2 text-cream hover:bg-gold/10">{s.name}</Link>
            </li>
          ))}
        </ul>
        <p className="text-on-surface-variant">
          Prefere falar já? <a href={whatsappUrl(service.cta.whatsappText)} rel="noopener" className="font-semibold text-gold-light hover:text-gold-hover">WhatsApp {SITE.phone}</a>
        </p>
      </section>
    </>
  );
}
