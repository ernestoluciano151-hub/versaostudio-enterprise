import Link from "next/link";
import { PortalIcon } from "@/app/cliente/_components/PortalIcon";
import { ObfuscatedEmail } from "@/components/contact/ObfuscatedEmail";
import type { MailLink } from "@/domain/content/contacts";
import { packageRequestName, priceText } from "@/domain/content/prices";
import { type QuoteServiceKey, quoteHref, urgentHref } from "@/domain/content/quote";
import { serializeJsonLd } from "@/domain/content/seo";
import type { CallToAction, Faq, Packages, Section } from "@/domain/content/types";

// Blocos das páginas públicas. Servidor apenas: nada aqui precisa de JavaScript no browser.

/**
 * Os dois botões de orçamento (SP-3, pedido do responsável a 24/11): «Pedir orçamento» leva ao formulário, já
 * com o serviço e o pacote; ao lado, «Orçamento urgente» abre o WhatsApp com a mensagem escrita.
 */
export function QuoteButtons({ service, pkg, stacked = false, className = "" }: { service?: QuoteServiceKey; pkg?: string; stacked?: boolean; className?: string }) {
  const what = pkg ? ` do pacote ${pkg}` : "";
  return (
    <div className={`flex flex-col gap-3 ${stacked ? "" : "sm:flex-row"} ${className}`}>
      <Link href={quoteHref(service, pkg)} className="btn-prestige px-6 py-3 text-center">Pedir orçamento<span className="sr-only">{what}</span></Link>
      <a href={urgentHref(service, pkg)} rel="noopener" className="rounded-full border border-gold/40 px-6 py-3 text-center text-cream hover:bg-gold/10">Orçamento urgente<span className="sr-only">{what} no WhatsApp</span></a>
    </div>
  );
}

export function SectionHeading({ eyebrow, heading, intro, id }: { eyebrow: string; heading: string; intro?: string; id?: string }) {
  return (
    <div className="flex max-w-3xl flex-col gap-3">
      <p className="label-caps text-gold">{eyebrow}</p>
      <h2 id={id} className="font-display text-3xl leading-tight font-bold text-cream md:text-4xl">{heading}</h2>
      {intro ? <p className="text-lg text-on-surface-variant">{intro}</p> : null}
    </div>
  );
}

export function Hero({ kicker, heading, tagline, children }: { kicker: string; heading: string; tagline: string; children?: React.ReactNode }) {
  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-6 px-4 pt-16 pb-12 md:px-8 md:pt-24">
      <p className="label-caps text-gold">◆ {kicker}</p>
      <h1 className="max-w-4xl font-display text-4xl leading-tight font-bold text-cream md:text-6xl">{heading}</h1>
      <p className="max-w-2xl text-lg text-on-surface-variant md:text-xl">{tagline}</p>
      {children ? <div className="flex flex-col gap-3 sm:flex-row">{children}</div> : null}
    </section>
  );
}

export function ItemGrid({ section, numbered = false, id }: { section: Section; numbered?: boolean; id?: string }) {
  return (
    <section aria-labelledby={id} className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-12 md:px-8">
      <SectionHeading eyebrow={section.eyebrow} heading={section.heading} intro={section.intro} id={id} />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {section.items.map((item, i) => (
          <li key={item.title} className="glass flex flex-col gap-2 p-5">
            {numbered ? <span className="label-caps text-gold">{String(i + 1).padStart(2, "0")}</span> : null}
            <h3 className="font-display text-xl font-bold text-cream">{item.title}</h3>
            <p className="text-on-surface-variant">{item.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PackagesView({ packages, service, id }: { packages: Packages; service?: QuoteServiceKey; id?: string }) {
  return (
    <section aria-labelledby={id} className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-12 md:px-8">
      <SectionHeading eyebrow={packages.eyebrow} heading={packages.heading} intro={packages.intro} id={id} />
      <ul className="grid gap-4 lg:grid-cols-3">
        {packages.items.map((p) => (
          <li key={p.name} data-package={packageRequestName(packages, p)} className={`glass flex flex-col gap-4 p-6 ${p.featured ? "border-gold/70" : ""}`}>
            {p.featured ? <span className="label-caps text-gold-light">★ {p.featured}</span> : null}
            <div className="flex flex-col gap-1">
              <h3 className="font-display text-2xl font-bold text-cream">{p.name}</h3>
              <p className="text-sm text-on-surface-variant">{p.subtitle}</p>
            </div>
            {/* O preço sai do conteúdo (ADR-045); sem preço, fica o texto do bloco («A Negociar»). */}
            <p className={`font-display text-gold-light ${p.price ? "text-3xl font-bold" : "text-xl"}`}>{p.price ? priceText(p.price) : packages.priceLabel}</p>
            <ul className="flex flex-col gap-2 text-on-surface-variant">
              {p.features.map((f) => (
                <li key={f} className="flex gap-2"><span aria-hidden="true" className="text-gold">✓</span>{f}</li>
              ))}
            </ul>
            <QuoteButtons service={service} pkg={packageRequestName(packages, p)} stacked className="mt-auto" />
          </li>
        ))}
      </ul>
      {packages.extras ? (
        <div className="glass flex flex-col gap-3 p-6">
          <h3 className="label-caps text-gold">{packages.extras.heading}</h3>
          <ul className="flex flex-col gap-2 text-on-surface-variant sm:flex-row sm:flex-wrap sm:gap-x-8">
            {packages.extras.items.map((e) => (
              <li key={e.label}>{e.label}: <span className="font-semibold text-cream">{priceText(e.price, e.from)}</span></li>
            ))}
          </ul>
        </div>
      ) : null}
      {packages.notes?.length ? (
        <ul className="flex flex-col gap-1 text-sm text-on-surface-variant">
          {packages.notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      ) : null}
    </section>
  );
}

export function FaqList({ faq }: { faq: readonly Faq[] }) {
  if (faq.length === 0) return null;
  return (
    <section aria-labelledby="perguntas" className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-12 md:px-8">
      <SectionHeading eyebrow="Dúvidas" heading="Perguntas frequentes" id="perguntas" />
      <div className="flex flex-col gap-3">
        {faq.map((f) => (
          <details key={f.question} className="glass p-5">
            <summary className="cursor-pointer font-semibold text-cream">{f.question}</summary>
            <p className="mt-3 text-on-surface-variant">{f.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/** Ligação para a caixa de uma equipa (ADR-044): o texto do botão e o endereço, montado no browser. */
export function TeamMailLink({ link, stacked = false, className = "" }: { link: MailLink; stacked?: boolean; className?: string }) {
  return (
    <ObfuscatedEmail
      mailbox={link.mailbox}
      subject={link.subject}
      label={link.label}
      stacked={stacked}
      className={`inline-flex min-h-11 items-center gap-2 text-cream hover:text-gold-light ${className}`}
    >
      <PortalIcon name="mail" className="size-4 text-gold-light" />
    </ObfuscatedEmail>
  );
}

export function CtaBlock({ cta, service, contact }: { cta: CallToAction; service?: QuoteServiceKey; contact?: MailLink }) {
  return (
    <section className="mx-auto max-w-6xl px-4 py-12 md:px-8">
      <div className="glass flex flex-col gap-4 p-8 md:p-12">
        <p className="label-caps text-gold">{cta.eyebrow}</p>
        <h2 className="font-display text-3xl font-bold text-cream md:text-4xl">{cta.heading}</h2>
        <p className="text-lg text-on-surface-variant">{cta.text}</p>
        <QuoteButtons service={service} />
        {contact ? <TeamMailLink link={contact} className="self-start" /> : null}
      </div>
    </section>
  );
}

export function JsonLdScript({ data }: { data: Record<string, unknown> }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
