// Termos de utilização da Área do Cliente (ADR-042 Fase 3), aprovados a 02/12/2026. Com TERMS_APPROVED a
// false (texto novo por aprovar), em produção é 404 e fora dela mostra o aviso. Não entra no mapa do site.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TERMS_APPROVED, TERMS_PAGE, TERMS_PATH, TERMS_UPDATED, TERMS_VERSION } from "@/domain/content/terms";

export const metadata: Metadata = {
  title: { absolute: `${TERMS_PAGE.title} · Versão Digital` },
  description: TERMS_PAGE.description,
  alternates: { canonical: TERMS_PATH },
  robots: TERMS_APPROVED ? { index: true, follow: true } : { index: false, follow: false },
};

const date = new Intl.DateTimeFormat("pt-AO", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Luanda" }).format(new Date(`${TERMS_UPDATED}T12:00:00Z`));
const revision = /\.(\d+)$/.exec(TERMS_VERSION)?.[1];

export default function TermsPage() {
  if (!TERMS_APPROVED && process.env.NODE_ENV === "production") notFound();
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-8 px-4 py-16 md:px-8">
      {TERMS_APPROVED ? null : (
        <p role="note" className="rounded-lg border border-warning/40 bg-warning-container px-4 py-3 text-sm text-warning">
          Rascunho para aprovação. Esta página não é publicada até o texto ser aprovado.
        </p>
      )}
      <header className="flex flex-col gap-3">
        <h1 className="font-display text-4xl font-bold text-cream md:text-5xl">{TERMS_PAGE.title}</h1>
        <p className="text-sm text-on-surface-variant">Versão de {date}{revision && revision !== "1" ? `, revisão ${revision}` : ""}.</p>
      </header>
      {TERMS_PAGE.sections.map((s) => (
        <section key={s.heading} className="flex flex-col gap-3">
          <h2 className="font-display text-2xl font-bold text-cream">{s.heading}</h2>
          {s.paragraphs.map((p) => <p key={p.slice(0, 40)} className="text-on-surface-variant">{p}</p>)}
        </section>
      ))}
    </article>
  );
}
