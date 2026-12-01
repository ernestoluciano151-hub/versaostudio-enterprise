// Entrada da Área do Cliente (ADR-036 Fase 3, ecrã «Entrada» do Stitch): à esquerda a marca, o subtítulo e os
// três benefícios; à direita o cartão de acesso (cada página da entrada preenche-o). No telemóvel o cartão vem
// primeiro, logo a seguir à marca, e os benefícios descem. Textos corrigidos face ao Stitch: sem «Talatona
// Corporate», sem «apoio 24/7» (o horário é o do site), sem a imagem de estúdio inventada nem «e-mail
// institucional». Público: o proxy deixa passar /cliente/entrar/*.
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { ObfuscatedEmail } from "@/components/contact/ObfuscatedEmail";
import { PORTAL_CONTACTS } from "@/domain/content/contacts";
import { SITE, whatsappUrl } from "@/domain/content/site";
import { LuandaTime } from "../_components/LuandaTime";
import { PortalIcon, type PortalIconName } from "../_components/PortalIcon";

export const metadata: Metadata = {
  title: { absolute: "Entrar · Área do Cliente · Versão Digital" },
  description: "Área do Cliente da Versão Digital: acompanhe os seus projectos, aprove vídeos e fotos, descarregue as entregas e consulte as facturas.",
  robots: { index: false, follow: false },
};

const BENEFITS: readonly { icon: PortalIconName; title: string; text: string }[] = [
  { icon: "clock", title: "Acompanhamento em tempo real", text: "Veja em que fase está cada projecto, do briefing à entrega." },
  { icon: "video", title: "Aprovação ágil", text: "Aprove vídeos e fotos, ou peça alterações com comentários." },
  { icon: "receipt", title: "Facturas em Kz", text: "Consulte e descarregue as suas facturas e recibos em kwanzas." },
];

export default function ClientEntryLayout({ children }: { children: ReactNode }) {
  const help = whatsappUrl("Olá, sou cliente e preciso de ajuda para entrar na Área do Cliente.");
  return (
    <div className="relative min-h-dvh overflow-hidden bg-espresso">
      <div aria-hidden="true" className="pointer-events-none absolute -left-40 -top-40 size-[36rem] rounded-full bg-gold/10 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-48 right-0 size-[30rem] rounded-full bg-brown-mid/30 blur-3xl" />

      <header className="relative mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-4 md:px-8">
        <Link href="/" className="flex min-w-0 items-center gap-3 rounded-lg">
          <BrandLogo variant="header" />
          <span className="sr-only">Voltar ao site</span>
        </Link>
        <span className="hidden items-center gap-2 rounded-full border border-outline-variant/60 bg-surface-lowest/60 px-3 py-1.5 text-body-sm text-on-surface-variant sm:flex">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
          Luanda · <LuandaTime />
        </span>
      </header>

      <main id="conteudo" className="relative mx-auto grid max-w-7xl gap-8 px-4 pb-10 pt-2 md:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:items-start lg:gap-12 lg:pt-8">
        <section aria-labelledby="entrada-titulo" className="flex flex-col gap-3 sm:gap-5 lg:pt-6">
          <Link href="/" className="flex min-h-11 items-center gap-2 self-start rounded-lg text-body-sm text-on-surface-variant hover:text-cream">
            <PortalIcon name="arrowLeft" className="size-[18px]" />
            Voltar ao site
          </Link>
          <p className="flex items-center gap-2 self-start rounded-full border border-primary/30 bg-primary/10 px-3 py-1 label-caps text-primary">
            <PortalIcon name="shield" className="size-4" />
            Área do Cliente
          </p>
          <h1 id="entrada-titulo" className="font-display text-headline-md font-bold text-cream sm:text-headline-lg md:text-[3.25rem] md:leading-[1.1]">
            Bem-vindo à sua <span className="italic text-primary">Área do Cliente</span>
          </h1>
          <p className="max-w-2xl text-body-sm text-on-surface-variant sm:text-body-md md:text-lg">
            O seu espaço para acompanhar cada projecto com a Versão Digital: aprove vídeos e fotos, descarregue as entregas e consulte as suas facturas.
          </p>
          <ul className="mt-2 hidden gap-3 md:grid md:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            {BENEFITS.map((b) => (
              <li key={b.title} className="flex flex-col gap-2 rounded-xl border border-outline-variant/50 bg-surface-low/70 p-4">
                <span className="flex size-10 items-center justify-center rounded-lg bg-surface-high text-primary"><PortalIcon name={b.icon} className="size-5" /></span>
                <h2 className="flex items-center gap-1.5 text-label-ui font-semibold text-on-surface"><span aria-hidden="true" className="text-[10px] text-primary">◆</span>{b.title}</h2>
                <p className="text-body-sm text-on-surface-variant">{b.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <div className="flex flex-col gap-4">
          <div className="relative rounded-2xl border border-outline-variant/60 bg-surface-low/90 p-5 shadow-[0_20px_60px_rgb(0_0_0/0.45)] backdrop-blur sm:p-7">
            <span aria-hidden="true" className="absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-primary/60 to-transparent" />
            {children}
          </div>
          <aside aria-label="Ajuda para entrar" className="flex flex-col gap-3 rounded-xl border border-outline-variant/50 bg-surface-lowest/70 p-4">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-high text-primary"><PortalIcon name="phone" className="size-5" /></span>
              <div className="min-w-0">
                <p className="text-label-ui font-semibold text-on-surface">Problemas para entrar?</p>
                <p className="text-body-sm text-on-surface-variant">Fale com o seu gestor de conta. {SITE.hours.label}.</p>
              </div>
            </div>
            <a href={help} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-primary/40 px-4 text-label-ui font-semibold text-primary hover:bg-primary/10">
              WhatsApp {SITE.phone}<span className="sr-only"> (abre numa nova janela)</span>
            </a>
            {/* «Não consegue entrar?» (ADR-044): página pública, por isso o endereço é montado no browser. */}
            <ObfuscatedEmail
              mailbox={PORTAL_CONTACTS.access.mailbox}
              subject={PORTAL_CONTACTS.access.subject}
              label={PORTAL_CONTACTS.access.label}
              className="flex min-h-11 flex-wrap items-center justify-center gap-2 text-center text-body-sm text-on-surface-variant hover:text-on-surface"
            >
              <PortalIcon name="mail" className="size-4 text-primary" />
            </ObfuscatedEmail>
          </aside>
        </div>

        <ul className="grid gap-3 md:hidden">
          {BENEFITS.map((b) => (
            <li key={b.title} className="flex items-start gap-3 rounded-xl border border-outline-variant/50 bg-surface-low/70 p-4">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-high text-primary"><PortalIcon name={b.icon} className="size-5" /></span>
              <div className="min-w-0">
                <h2 className="text-label-ui font-semibold text-on-surface">{b.title}</h2>
                <p className="text-body-sm text-on-surface-variant">{b.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </main>

      <footer className="relative border-t border-outline-variant/40 px-4 py-5 text-center text-body-sm text-on-surface-variant md:px-8">
        © {new Date().getFullYear()} {SITE.legalName} · Luanda, Angola
      </footer>
    </div>
  );
}
