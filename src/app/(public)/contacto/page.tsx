import type { Metadata } from "next";
import { Suspense } from "react";
import { PortalIcon, type PortalIconName } from "@/app/cliente/_components/PortalIcon";
import { ObfuscatedEmail } from "@/components/contact/ObfuscatedEmail";
import { CONTACTS_SECTION, DEPARTMENTS, DEPARTMENTS_ANCHOR, type PublicMailboxKey } from "@/domain/content/contacts";
import { CONTACT_PAGE } from "@/domain/content/pages";
import { QUOTE_ANCHOR, urgentHref } from "@/domain/content/quote";
import { webPageJsonLd } from "@/domain/content/seo";
import { SITE, fullAddress, whatsappUrl } from "@/domain/content/site";
import { Hero, JsonLdScript, SectionHeading } from "../_components/sections";
import { QuoteForm } from "./quote-form";

// Pedir orçamento (SP-3, ADR-032) e os contactos por departamento (ADR-044). A página é estática; só o envio
// do formulário chega à base. Os e-mails dos departamentos são montados no browser (ObfuscatedEmail).
const { seo } = CONTACT_PAGE;

const DEPARTMENT_ICONS: Partial<Record<PublicMailboxKey, PortalIconName>> = {
  suporte: "chat",
  comercial: "chart",
  request: "plusSquare",
  financas: "wallet",
  operacoes: "calendar",
  marketing: "share",
  rh: "user",
  studio: "mic",
};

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
            <div><dt className="label-caps text-gold">Estúdio</dt><dd className="text-on-surface-variant">{fullAddress()}</dd></div>
            <div><dt className="label-caps text-gold">Horário</dt><dd className="text-on-surface-variant">{SITE.hours.label}<br />{SITE.hours.whatsapp}</dd></div>
          </dl>
        </aside>
      </section>

      <section id={DEPARTMENTS_ANCHOR} aria-labelledby="departamentos-titulo" className="mx-auto flex max-w-6xl scroll-mt-24 flex-col gap-8 px-4 pb-16 md:px-8">
        <SectionHeading eyebrow={CONTACTS_SECTION.eyebrow} heading={CONTACTS_SECTION.heading} intro={CONTACTS_SECTION.intro} id="departamentos-titulo" />
        <div className="glass flex flex-col gap-5 p-6 md:flex-row md:items-center md:justify-between md:p-8">
          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="font-display text-2xl font-bold text-cream">{CONTACTS_SECTION.mainTitle}</h3>
            <p className="text-on-surface-variant">{CONTACTS_SECTION.mainText}</p>
            <a href={`mailto:${SITE.email}`} className="inline-flex min-h-11 items-center gap-2 self-start font-semibold break-all text-gold-light hover:text-gold-hover">
              <PortalIcon name="mail" className="size-5" />
              {SITE.email}
            </a>
          </div>
          <a
            href={whatsappUrl(CONTACTS_SECTION.whatsappText)}
            rel="noopener"
            className="btn-prestige flex min-h-12 shrink-0 items-center justify-center gap-2 px-6 py-3"
          >
            <PortalIcon name="chat" className="size-4" />
            {CONTACTS_SECTION.whatsappLabel}
          </a>
        </div>
        <ul aria-label={CONTACTS_SECTION.departmentsLabel} className="grid gap-4 sm:grid-cols-2">
          {DEPARTMENTS.map((d) => (
            <li key={d.mailbox} className="glass flex gap-4 p-5">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-gold/10 text-gold-light">
                <PortalIcon name={DEPARTMENT_ICONS[d.mailbox] ?? "mail"} className="size-5" />
              </span>
              {/* Duas colunas, não quatro: um endereço de 30 caracteres não cabe num cartão estreito sem partir a meio. */}
              <div className="flex min-w-0 flex-col gap-1">
                <h3 className="font-display text-xl font-bold text-cream">{d.title}</h3>
                <p className="text-on-surface-variant">{d.text}</p>
                <ObfuscatedEmail
                  mailbox={d.mailbox}
                  subject={d.subject}
                  className="mt-auto inline-flex min-h-11 items-center text-sm font-semibold text-gold-light hover:text-gold-hover"
                />
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
