// Página Inicial (ADR-042, ecrã «Início» do Stitch): herói, sobre nós com marcas e números, os 6 serviços,
// portfólio, como trabalhamos, Área do Cliente, podcast, testemunhos e o pedido de orçamento. O cabeçalho e o
// rodapé vêm do layout. Estática: os exemplos (D4) só aparecem fora de produção e uma secção sem itens reais
// não aparece.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PortalIcon, type PortalIconName } from "@/app/cliente/_components/PortalIcon";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { ObfuscatedEmail } from "@/components/contact/ObfuscatedEmail";
import { CORE_SERVICE_CONTACTS, STUDIO_BOOKING, TEAM, TEAM_SECTION } from "@/domain/content/contacts";
import { CORE_SERVICES, type CoreServiceKey } from "@/domain/content/core-services";
import { HOME } from "@/domain/content/home";
import {
  PODCAST_EPISODE, PORTFOLIO, PORTFOLIO_FILTERS, STATS, TESTIMONIALS, TRUST_LOGOS, visibleItems,
} from "@/domain/content/home-showcase";
import { findMedia } from "@/domain/content/media";
import { HOME_QUOTE_ANCHOR, HOME_QUOTE_HREF, homeQuoteHref } from "@/domain/content/quote";
import { organizationJsonLd } from "@/domain/content/seo";
import { SITE, whatsappUrl } from "@/domain/content/site";
import { QuoteForm } from "./contacto/quote-form";
import { PortfolioGrid } from "./_components/home/PortfolioGrid";
import { SiteMediaView } from "./_components/media/SiteMediaView";
import { JsonLdScript, TeamMailLink } from "./_components/sections";
import { SHOW_EXAMPLES } from "./_lib/show-examples";
import { CLIENT_AREA_HREF } from "./_lib/site-nav";

export const metadata: Metadata = {
  title: { absolute: HOME.seo.title },
  description: HOME.seo.description,
  alternates: { canonical: HOME.seo.path },
  openGraph: { type: "website", url: HOME.seo.path, title: HOME.seo.title, description: HOME.seo.description, siteName: SITE.name, locale: SITE.locale },
  twitter: { card: "summary_large_image", title: HOME.seo.title, description: HOME.seo.description },
};

const SERVICE_ICONS: Record<CoreServiceKey, PortalIconName> = {
  marketing: "chart",
  producao: "video",
  fotografia: "camera",
  drone: "drone",
  podcast: "mic",
  redes: "share",
};

const SECTION = "mx-auto flex max-w-7xl scroll-mt-20 flex-col gap-8 px-4 py-14 md:px-8 md:py-20";

/** Título de secção do Stitch: «◆ etiqueta», título e introdução. */
function HomeHeading({ id, eyebrow, heading, intro, center = false }: { id: string; eyebrow: string; heading: string; intro?: string; center?: boolean }) {
  return (
    <div className={`flex max-w-3xl flex-col gap-3 ${center ? "mx-auto items-center text-center" : ""}`}>
      <p className="label-caps flex items-center gap-2 text-gold">
        <span aria-hidden="true" className="text-[10px]">◆</span>
        {eyebrow}
      </p>
      <h2 id={id} className="font-display text-3xl leading-tight font-bold text-cream md:text-4xl">{heading}</h2>
      {intro ? <p className="text-lg text-on-surface-variant">{intro}</p> : null}
    </div>
  );
}

function ExampleNote({ children }: { children: string }) {
  return <p className="self-start rounded-full bg-warning-container px-3 py-1 text-xs font-semibold text-warning">{children}</p>;
}

export default function HomePage() {
  const logos = visibleItems(TRUST_LOGOS, SHOW_EXAMPLES);
  const stats = visibleItems(STATS, SHOW_EXAMPLES);
  const portfolio = visibleItems(PORTFOLIO, SHOW_EXAMPLES);
  const testimonials = visibleItems(TESTIMONIALS, SHOW_EXAMPLES);
  const episode = visibleItems([PODCAST_EPISODE], SHOW_EXAMPLES)[0];
  const heroMedia = findMedia(HOME.heroMedia);

  return (
    <>
      <JsonLdScript data={organizationJsonLd()} />

      {/* 1. Herói */}
      <section id="inicio" aria-labelledby="inicio-titulo" className="relative scroll-mt-20 overflow-hidden">
        <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(184_134_42/0.22),transparent_60%)]" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 pt-14 pb-14 md:px-8 md:pt-20 lg:grid-cols-[1.15fr_0.85fr] lg:pb-24">
          <div className="flex flex-col gap-6">
            <p className="label-caps text-gold">{HOME.kicker}</p>
            <h1 id="inicio-titulo" className="font-display text-4xl leading-[1.1] font-bold text-cream sm:text-5xl lg:text-6xl">
              {HOME.heading}
            </h1>
            <p className="max-w-2xl text-lg text-on-surface-variant md:text-xl">{HOME.tagline}</p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Link href={HOME_QUOTE_HREF} className="btn-prestige flex min-h-12 items-center justify-center gap-2 px-6 py-3">
                Pedir orçamento <PortalIcon name="arrowRight" className="size-4" />
              </Link>
              <a
                href={whatsappUrl("Olá Versão Digital! Gostava de falar sobre um projecto.")}
                rel="noopener"
                className="flex min-h-12 items-center justify-center gap-2 rounded-full border border-gold/40 px-6 py-3 text-cream hover:bg-gold/10"
              >
                <PortalIcon name="chat" className="size-4 text-gold-light" />
                Falar no WhatsApp
              </a>
            </div>
            <ul className="flex flex-col gap-2 text-sm text-on-surface-variant sm:flex-row sm:gap-6">
              {HOME.highlights.map((h, i) => (
                <li key={h} className="flex items-center gap-2">
                  <PortalIcon name={i === 0 ? "video" : "mic"} className="size-4 text-gold" />
                  {h}
                </li>
              ))}
            </ul>
          </div>
          {/* Com uma peça no catálogo da média (ADR-043), o herói mostra-a em todos os ecrãs. Sem ela, o desenho da marca. */}
          {heroMedia ? (
            <SiteMediaView item={heroMedia} priority sizes="(min-width: 1024px) 40vw, 100vw" className="aspect-video w-full rounded-3xl border border-gold/20 lg:aspect-[4/5]" />
          ) : (
          <div aria-hidden="true" className="relative hidden aspect-[4/5] overflow-hidden rounded-3xl border border-gold/20 bg-gradient-to-br from-surface-high via-surface-container to-espresso lg:block">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_70%_20%,rgb(246_189_92/0.3),transparent_55%)]" />
            <BrandLogo variant="watermark" className="absolute inset-0 m-auto scale-[2.2] opacity-25" />
            <div className="glass absolute right-6 bottom-6 left-6 flex items-center gap-3 p-4">
              <span className="flex size-10 items-center justify-center rounded-full bg-gold text-espresso"><PortalIcon name="play" className="size-4" /></span>
              <span className="flex flex-col">
                <span className="label-caps text-gold">Estúdio Versão Digital</span>
                <span className="text-sm text-cream">Luanda, Angola</span>
              </span>
            </div>
          </div>
          )}
        </div>
      </section>

      {/* 2. Sobre nós, marcas e números */}
      <section id="sobre" aria-labelledby="sobre-titulo" className="scroll-mt-20 border-y border-gold/10 bg-espresso-low/60">
        <div className={SECTION}>
          <div className="grid gap-8 lg:grid-cols-2 lg:items-end">
            <HomeHeading id="sobre-titulo" eyebrow={HOME.about.eyebrow} heading={HOME.about.heading} />
            <p className="text-lg text-on-surface-variant">{HOME.about.text}</p>
          </div>
          {/* A equipa (ADR-044): só os nomes e os cargos que o responsável deu. Sem fotografias nem biografias. */}
          <div className="flex flex-col gap-4">
            <h3 className="label-caps text-gold">{TEAM_SECTION.label}</h3>
            <ul className="grid gap-4 sm:grid-cols-2">
              {TEAM.map((person) => (
                <li key={person.name} className="glass flex flex-col gap-1 p-5">
                  <span className="font-display text-xl font-bold text-cream">{person.name}</span>
                  <span className="text-on-surface-variant">{person.title}</span>
                  <ObfuscatedEmail
                    mailbox={person.mailbox}
                    subject={TEAM_SECTION.subject}
                    className="inline-flex min-h-11 items-center text-sm font-semibold text-gold-light hover:text-gold-hover"
                  />
                </li>
              ))}
            </ul>
          </div>
          {logos.length > 0 ? (
            <div className="flex flex-col gap-4">
              <p className="label-caps text-center text-outline">{HOME.about.logosLabel}</p>
              {SHOW_EXAMPLES && logos.some((l) => l.example) ? <ExampleNote>Exemplo: logótipos por pôr</ExampleNote> : null}
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {logos.map((l) => (
                  <li key={l.name} className="flex min-h-16 items-center justify-center rounded-xl border border-gold/10 px-3 text-center text-sm font-semibold tracking-wide text-on-surface-variant uppercase">
                    {l.name}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {stats.length > 0 ? (
            <div className="flex flex-col gap-4">
              {SHOW_EXAMPLES && stats.some((s) => s.example) ? <ExampleNote>Exemplo: números por confirmar</ExampleNote> : null}
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {stats.map((s) => (
                  <div key={s.label} className="glass flex flex-col gap-1 p-5">
                    <dt className="order-2 font-semibold text-cream">{s.label}</dt>
                    <dd className="order-1 font-display text-4xl font-bold text-gold-light">{s.value}</dd>
                    <dd className="order-3 text-sm text-on-surface-variant">{s.note}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
        </div>
      </section>

      {/* 3. Os 6 serviços */}
      <section id="servicos" aria-labelledby="servicos-titulo" className={SECTION}>
        <HomeHeading id="servicos-titulo" eyebrow={HOME.services.eyebrow} heading={HOME.services.heading} intro={HOME.services.intro} />
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CORE_SERVICES.map((s) => (
            <li key={s.key} className="glass flex flex-col gap-3 p-6">
              <span className="flex size-12 items-center justify-center rounded-2xl bg-gold/10 text-gold-light">
                <PortalIcon name={SERVICE_ICONS[s.key]} className="size-6" />
              </span>
              <span className="label-caps text-gold">{s.eyebrow}</span>
              <h3 className="font-display text-xl font-bold text-cream">{s.name}</h3>
              <p className="text-on-surface-variant">{s.text}</p>
              {(CORE_SERVICE_CONTACTS[s.key] ?? []).map((link) => (
                <TeamMailLink key={link.label} link={link} stacked className="text-sm" />
              ))}
              <div className="mt-auto flex flex-wrap gap-x-5 gap-y-2 pt-2">
                {s.href ? (
                  <Link href={s.href} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-gold-light hover:text-gold-hover">
                    Ver detalhes<span className="sr-only"> de {s.name}</span> <PortalIcon name="arrowRight" className="size-4" />
                  </Link>
                ) : null}
                <Link href={homeQuoteHref(s.key)} className="inline-flex min-h-11 items-center gap-1.5 text-cream hover:text-gold-light">
                  Pedir orçamento<span className="sr-only"> de {s.name}</span>
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* 4. Portfólio (só com trabalhos que se possam mostrar) */}
      {portfolio.length > 0 ? (
        <section id="portfolio" aria-labelledby="portfolio-titulo" className={SECTION}>
          <HomeHeading id="portfolio-titulo" eyebrow={HOME.portfolio.eyebrow} heading={HOME.portfolio.heading} intro={HOME.portfolio.intro} />
          <PortfolioGrid items={portfolio} filters={PORTFOLIO_FILTERS} />
        </section>
      ) : null}

      {/* 5. Como trabalhamos */}
      <section id="metodo" aria-labelledby="metodo-titulo" className="scroll-mt-20 border-y border-gold/10 bg-espresso-low/60">
        <div className={SECTION}>
          <HomeHeading id="metodo-titulo" eyebrow={HOME.process.eyebrow} heading={HOME.process.heading} intro={HOME.process.intro} />
          <ol className="grid gap-4 md:grid-cols-5">
            {HOME.process.items.map((step, i) => (
              <li key={step.title} className="flex flex-col gap-2 border-t-2 border-gold/40 pt-4">
                <span className="font-display text-3xl font-bold text-gold/70" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="font-display text-lg font-bold text-cream"><span className="sr-only">Passo {i + 1}: </span>{step.title}</h3>
                <p className="text-on-surface-variant">{step.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 6. Área do Cliente */}
      <section id="portal" aria-labelledby="portal-titulo" className={SECTION}>
        <div className="glass grid gap-10 p-6 md:p-10 lg:grid-cols-2 lg:items-center">
          <div className="flex flex-col gap-6">
            <HomeHeading id="portal-titulo" eyebrow={HOME.portal.eyebrow} heading={HOME.portal.heading} intro={HOME.portal.intro} />
            <ul className="grid gap-4 sm:grid-cols-2">
              {HOME.portal.features.map((f) => (
                <li key={f.title} className="flex gap-3">
                  <PortalIcon name="check" className="mt-1 size-5 text-gold" />
                  <span className="flex flex-col">
                    <span className="font-semibold text-cream">{f.title}</span>
                    <span className="text-sm text-on-surface-variant">{f.text}</span>
                  </span>
                </li>
              ))}
            </ul>
            <Link href={CLIENT_AREA_HREF} className="btn-prestige flex min-h-12 items-center justify-center gap-2 self-start px-6 py-3">
              <PortalIcon name="user" className="size-4" />
              {HOME.portal.cta}
            </Link>
          </div>
          {/* Ilustração da Área do Cliente: decorativa, sem dados de ninguém. */}
          <div aria-hidden="true" className="flex flex-col gap-4 rounded-2xl border border-gold/15 bg-espresso/80 p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="label-caps text-outline">Projecto em curso</span>
              <span className="rounded-full bg-warning-container px-2.5 py-0.5 text-xs font-semibold text-warning">Em revisão</span>
            </div>
            <p className="font-display text-xl font-bold text-cream">Filme institucional</p>
            <div className="h-2 overflow-hidden rounded-full bg-surface-highest"><div className="h-full w-4/5 rounded-full bg-gradient-to-r from-primary-container to-primary" /></div>
            <ol className="grid grid-cols-3 gap-2 text-xs sm:grid-cols-6">
              {["Briefing", "Proposta", "Produção", "Edição", "Revisão", "Entrega"].map((p, i) => (
                <li key={p} className={`rounded-lg px-2 py-1.5 text-center ${i === 4 ? "bg-primary-container text-on-primary-container" : i < 4 ? "bg-surface-container text-on-surface" : "text-on-surface-variant"}`}>{p}</li>
              ))}
            </ol>
            <div className="flex items-center gap-3 rounded-xl bg-surface-low p-3">
              <span className="flex size-10 items-center justify-center rounded-lg bg-surface-high text-primary"><PortalIcon name="video" className="size-5" /></span>
              <span className="flex flex-col text-sm">
                <span className="text-cream">Corte 2, pronto para aprovar</span>
                <span className="text-on-surface-variant">2 comentários no vídeo</span>
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 7. Versão de Negócios Podcast */}
      <section id="podcast" aria-labelledby="podcast-titulo" className="scroll-mt-20 border-y border-gold/10 bg-espresso-low/60">
        <div className={SECTION}>
          <HomeHeading id="podcast-titulo" eyebrow={HOME.podcast.eyebrow} heading={HOME.podcast.heading} intro={HOME.podcast.intro} />
          <div className={`grid gap-6 ${episode ? "lg:grid-cols-2" : ""}`}>
            {episode ? (
              <article aria-labelledby="episodio-titulo" className="glass flex flex-col gap-4 p-6">
                {episode.example ? <ExampleNote>Exemplo: episódio por pôr</ExampleNote> : null}
                <p className="label-caps text-gold">Episódio #{episode.number} · {episode.season}</p>
                <h3 id="episodio-titulo" className="font-display text-2xl font-bold text-cream">{episode.title}</h3>
                <p className="text-on-surface-variant">{episode.text}</p>
                <p className="flex items-center gap-2 text-sm text-on-surface-variant">
                  <PortalIcon name="clock" className="size-4 text-gold" /> Duração: {episode.duration}
                </p>
                <p className="text-sm text-on-surface-variant">
                  Disponível em: {episode.platforms.map((p) => p.name).join(", ")}
                </p>
              </article>
            ) : null}
            <div className="glass flex flex-col gap-4 p-6">
              <span className="flex size-12 items-center justify-center rounded-2xl bg-gold/10 text-gold-light"><PortalIcon name="mic" className="size-6" /></span>
              <h3 className="font-display text-2xl font-bold text-cream">{HOME.podcast.studio.heading}</h3>
              <p className="text-on-surface-variant">{HOME.podcast.studio.text}</p>
              <ul className="flex flex-col gap-2">
                {HOME.podcast.studio.features.map((f) => (
                  <li key={f} className="flex items-center gap-2 text-cream"><PortalIcon name="check" className="size-4 text-gold" />{f}</li>
                ))}
              </ul>
              <Link href={homeQuoteHref("podcast")} className="btn-prestige mt-auto flex min-h-12 items-center justify-center gap-2 self-start px-6 py-3">
                {HOME.podcast.studio.cta} <PortalIcon name="arrowRight" className="size-4" />
              </Link>
              <TeamMailLink link={STUDIO_BOOKING} className="self-start" />
            </div>
          </div>
        </div>
      </section>

      {/* 8. Testemunhos (só com autorização escrita) */}
      {testimonials.length > 0 ? (
        <section id="testemunhos" aria-labelledby="testemunhos-titulo" className={SECTION}>
          <HomeHeading id="testemunhos-titulo" eyebrow={HOME.testimonials.eyebrow} heading={HOME.testimonials.heading} />
          {SHOW_EXAMPLES && testimonials.some((t) => t.example) ? <ExampleNote>Exemplo: testemunhos por pôr</ExampleNote> : null}
          <ul className="grid gap-4 lg:grid-cols-3">
            {testimonials.map((t) => (
              <li key={t.quote}>
                <figure className="glass flex h-full flex-col gap-4 p-6">
                  <PortalIcon name="quote" className="size-8 text-gold/70" />
                  <blockquote className="text-lg text-cream">{t.quote}</blockquote>
                  <figcaption className="mt-auto flex flex-col text-sm">
                    <span className="font-semibold text-gold-light">{t.role}</span>
                    <span className="text-on-surface-variant">{t.company}</span>
                  </figcaption>
                </figure>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* 9. Pedido de orçamento */}
      <section id={HOME_QUOTE_ANCHOR} aria-labelledby="orcamento-titulo" className="scroll-mt-20 border-t border-gold/10 bg-espresso-low/60">
        <div className={`${SECTION} lg:grid lg:grid-cols-[0.8fr_1.2fr] lg:items-start lg:gap-12`}>
          <div className="flex flex-col gap-6">
            <HomeHeading id="orcamento-titulo" eyebrow={HOME.quote.eyebrow} heading={HOME.quote.heading} intro={HOME.quote.intro} />
            <dl className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <dt className="label-caps text-gold">WhatsApp e telefone</dt>
                <dd><a href={`tel:${SITE.phoneE164}`} className="text-cream hover:text-gold-light">{SITE.phone}</a></dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="label-caps text-gold">E-mail</dt>
                <dd><a href={`mailto:${SITE.email}`} className="break-all text-cream hover:text-gold-light">{SITE.email}</a></dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="label-caps text-gold">Horário</dt>
                <dd className="text-on-surface-variant">{SITE.hours.label}<br />{SITE.hours.whatsapp}</dd>
              </div>
            </dl>
          </div>
          <Suspense fallback={<div className="glass min-h-96 p-6" />}>
            <QuoteForm />
          </Suspense>
        </div>
      </section>
    </>
  );
}
