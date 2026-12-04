// Regras de SEO do site público (ADR-029 §2.2, §2.6): páginas indexáveis, sitemap, robots, JSON-LD e a
// validação do conteúdo. Puro: as rotas do Next (src/app) só chamam estas funções.
import { CONTACT_POINTS, mailboxAddress } from "./contacts";
import { CORE_SERVICES } from "./core-services";
import { HOME } from "./home";
import { LEGACY_REDIRECTS } from "./legacy-redirects";
import { CONTACT_PAGE, PRIVACY_PAGE } from "./pages";
import { PRICES_INCLUDE_VAT, packageGroups, packageRequestName, schemaPrice } from "./prices";
import { LEAD_LIMITS } from "./quote";
import { SERVICES } from "./services";
import { SITE, SITE_URL } from "./site";
import type { Faq, Seo, ServicePage } from "./types";

/** Todas as páginas públicas com rota. O sitemap e a validação saem daqui, para não divergirem das rotas. */
export function publicPages(): readonly Seo[] {
  return [HOME.seo, ...SERVICES.map((s) => s.seo), CONTACT_PAGE.seo, PRIVACY_PAGE.seo];
}

export function absoluteUrl(path: string): string {
  return path === "/" ? `${SITE_URL}/` : `${SITE_URL}${path}`;
}

export interface SitemapEntry {
  readonly url: string;
  readonly lastModified: string;
  readonly priority: number;
}

export function sitemapEntries(): readonly SitemapEntry[] {
  return publicPages().map((p) => ({ url: absoluteUrl(p.path), lastModified: p.updated, priority: p.path === "/" ? 1 : 0.8 }));
}

/** Bloqueados no robots.txt (não são para motores de busca): backoffice, API, Área do Cliente (ADR-042) e /dev. */
export const ROBOTS_DISALLOW: readonly string[] = ["/admin", "/api", "/cliente", "/dev", "/pagar"];

export function robotsRules(): { readonly allow: string; readonly disallow: readonly string[]; readonly sitemap: string } {
  return { allow: "/", disallow: ROBOTS_DISALLOW, sitemap: `${SITE_URL}/sitemap.xml` };
}

type JsonLd = Record<string, unknown>;

export function organizationJsonLd(): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": ["Organization", "LocalBusiness"],
    "@id": `${SITE_URL}/#organizacao`,
    name: SITE.name,
    legalName: SITE.legalName,
    taxID: SITE.taxId,
    url: absoluteUrl("/"),
    slogan: SITE.slogan,
    description: HOME.seo.description,
    telephone: SITE.phoneE164,
    email: SITE.email,
    // Uma caixa por tipo de assunto (ADR-044 D6). Só o e-mail: o telefone da empresa já está acima.
    contactPoint: CONTACT_POINTS.map((c) => ({
      "@type": "ContactPoint",
      contactType: c.contactType,
      email: mailboxAddress(c.mailbox),
      areaServed: SITE.address.country,
      availableLanguage: "pt",
    })),
    address: {
      "@type": "PostalAddress",
      streetAddress: SITE.address.street,
      addressLocality: SITE.address.city,
      addressCountry: SITE.address.country,
    },
    openingHoursSpecification: [
      { "@type": "OpeningHoursSpecification", dayOfWeek: [...SITE.hours.days], opens: SITE.hours.opens, closes: SITE.hours.closes },
    ],
    areaServed: { "@type": "Country", name: SITE.address.countryName },
    sameAs: SITE.social.map((s) => s.url),
    // Os 6 serviços (ADR-042 D3), sem preços: só o nome e, quando há, a página.
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "Serviços",
      itemListElement: CORE_SERVICES.map((s) => ({
        "@type": "Service",
        name: s.name,
        description: s.text,
        ...(s.href ? { url: absoluteUrl(s.href) } : {}),
      })),
    },
  };
}

export function serviceJsonLd(service: ServicePage): JsonLd {
  // ADR-045: uma `Offer` por pacote com preço, com o valor do conteúdo. Pacotes sem preço não entram: nada de
  // valores inventados nem de faixas.
  const offers = packageGroups(service).flatMap((group) =>
    group.items.flatMap((p) => {
      if (!p.price) return [];
      const price = schemaPrice(p.price);
      return [{
        "@type": "Offer",
        name: `${group.heading}: ${p.name}`,
        price,
        priceCurrency: p.price.currency,
        priceSpecification: { "@type": "PriceSpecification", price, priceCurrency: p.price.currency, valueAddedTaxIncluded: PRICES_INCLUDE_VAT },
        url: absoluteUrl(service.seo.path),
      }];
    }));
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: service.heading,
    serviceType: service.name,
    description: service.summary,
    url: absoluteUrl(service.seo.path),
    provider: { "@id": `${SITE_URL}/#organizacao`, name: SITE.name },
    areaServed: { "@type": "Country", name: SITE.address.countryName },
    ...(offers.length ? { offers } : {}),
  };
}

export function faqJsonLd(faq: readonly Faq[]): JsonLd | null {
  if (faq.length === 0) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
  };
}

/** Páginas sem serviço (contacto, privacidade): o tipo da página e quem a publica. */
export function webPageJsonLd(type: "ContactPage" | "WebPage", seo: Seo): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": type,
    name: seo.title,
    description: seo.description,
    url: absoluteUrl(seo.path),
    inLanguage: "pt-AO",
    publisher: { "@id": `${SITE_URL}/#organizacao`, name: SITE.name },
  };
}

/** JSON para dentro de <script type="application/ld+json">: sem «<», para não fechar a tag. */
export function serializeJsonLd(data: JsonLd): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export const TITLE_MAX = 60;
export const DESCRIPTION_MIN = 50;
export const DESCRIPTION_MAX = 160;

/** Erros do conteúdo. Vazio = publicável. Os testes exigem vazio; o build não corre com erros. */
export function validateContent(): string[] {
  const errors: string[] = [];
  const pages = publicPages();
  const paths = new Set<string>();
  for (const p of pages) {
    if (!p.title.trim()) errors.push(`${p.path}: sem título`);
    if (p.title.length > TITLE_MAX) errors.push(`${p.path}: título com ${p.title.length} caracteres (máximo ${TITLE_MAX})`);
    if (p.description.length < DESCRIPTION_MIN || p.description.length > DESCRIPTION_MAX) {
      errors.push(`${p.path}: descrição com ${p.description.length} caracteres (${DESCRIPTION_MIN} a ${DESCRIPTION_MAX})`);
    }
    if (!p.path.startsWith("/") || (p.path !== "/" && p.path.endsWith("/"))) errors.push(`${p.path}: caminho inválido`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.updated)) errors.push(`${p.path}: data inválida`);
    if (paths.has(p.path)) errors.push(`${p.path}: caminho repetido`);
    paths.add(p.path);
  }
  const titles = pages.map((p) => p.title);
  if (new Set(titles).size !== titles.length) errors.push("títulos repetidos");

  for (const s of SERVICES) {
    if (s.seo.path !== `/servicos/${s.slug}`) errors.push(`${s.slug}: o caminho não corresponde ao slug`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.slug)) errors.push(`${s.slug}: slug inválido`);
    // ADR-045: o pedido de orçamento tem de dizer de que pacote se trata, e cada preço é um valor positivo.
    const groups = packageGroups(s);
    const requested = groups.flatMap((g) => g.items.map((p) => packageRequestName(g, p)));
    if (new Set(requested).size !== requested.length) errors.push(`${s.slug}: dois pacotes com o mesmo nome no pedido de orçamento`);
    for (const name of requested) if (name.length > LEAD_LIMITS.package) errors.push(`${s.slug}: o nome «${name}» não cabe no pedido`);
    const prices = groups.flatMap((g) => [...g.items.flatMap((p) => (p.price ? [p.price] : [])), ...(g.extras?.items.map((e) => e.price) ?? [])]);
    if (prices.some((price) => price.amountMinor <= 0n || price.currency !== "AOA")) errors.push(`${s.slug}: preço inválido`);
    for (const g of groups) if (g.items.some((p) => p.price) && !g.notes?.length) errors.push(`${s.slug}: «${g.heading}» tem preços sem a nota do IVA`);
  }
  for (const s of CORE_SERVICES) {
    if (s.href && !paths.has(s.href)) errors.push(`página inicial: ligação para um serviço que não existe (${s.href})`);
  }
  for (const r of LEGACY_REDIRECTS) {
    if (!paths.has(r.to)) errors.push(`${r.from}: redirecciona para ${r.to}, que não é uma página`);
    if (LEGACY_REDIRECTS.some((o) => o.from === r.to)) errors.push(`${r.from}: cadeia de redireccionamentos`);
  }
  return errors;
}
