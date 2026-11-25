import type { Metadata } from "next";
import { PRIVACY_PAGE } from "@/domain/content/pages";
import { JsonLdScript } from "../_components/sections";
import { webPageJsonLd } from "@/domain/content/seo";
import { SITE } from "@/domain/content/site";

// Política de privacidade (SP-3, Lei n.º 22/11). Publicada antes de o formulário abrir (proposta §3).
const { seo } = PRIVACY_PAGE;

export const metadata: Metadata = {
  title: { absolute: seo.title },
  description: seo.description,
  alternates: { canonical: seo.path },
  openGraph: { type: "website", url: seo.path, title: seo.title, description: seo.description, siteName: SITE.name, locale: SITE.locale },
};

const date = new Intl.DateTimeFormat("pt-AO", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Luanda" }).format(new Date(`${PRIVACY_PAGE.updated}T12:00:00Z`));
// Duas versões no mesmo dia: a segunda diz-se «revisão 2» (PRIVACY_VERSION «AAAA-MM-DD.2»).
const revision = /\.(\d+)$/.exec(PRIVACY_PAGE.version)?.[1];

export default function PrivacyPage() {
  return (
    <>
      <JsonLdScript data={webPageJsonLd("WebPage", seo)} />
      <article className="mx-auto flex max-w-3xl flex-col gap-8 px-4 py-16 md:px-8">
        <header className="flex flex-col gap-3">
          <h1 className="font-display text-4xl font-bold text-cream md:text-5xl">{PRIVACY_PAGE.heading}</h1>
          <p className="text-sm text-on-surface-variant">Versão de {date}{revision ? `, revisão ${revision}` : ""}.</p>
        </header>
        {PRIVACY_PAGE.sections.map((s) => (
          <section key={s.heading} className="flex flex-col gap-3">
            <h2 className="font-display text-2xl font-bold text-cream">{s.heading}</h2>
            {s.paragraphs.map((p) => <p key={p.slice(0, 40)} className="text-on-surface-variant">{p}</p>)}
          </section>
        ))}
      </article>
    </>
  );
}
