// Moldura da Área do Cliente (ADR-042, ecrã «Área do Cliente: Painel» do Stitch): menu lateral fixo a partir de
// 1024 px e gaveta abaixo disso; barra de topo com «Versão Digital · Portal do Cliente», a hora de Luanda, as
// notificações e quem está a usar. Componente de servidor: só o menu activo, a gaveta e a hora correm no browser.
import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { PORTAL_CONTACTS, mailboxAddress, mailtoHref, portalSupportBody } from "@/domain/content/contacts";
import { SITE, whatsappUrl } from "@/domain/content/site";
import { initials } from "@/domain/portal/format";
import { PORTAL_HOME, type PortalNavItem } from "../_lib/nav";
import { LuandaTime } from "./LuandaTime";
import { PortalIcon } from "./PortalIcon";
import { PortalMobileNav } from "./PortalMobileNav";
import { PortalNavLinks } from "./PortalNavLinks";

export interface PortalShellUser {
  readonly name: string;
  /** Cargo na empresa cliente, quando o sabemos. */
  readonly jobTitle?: string;
  readonly companyName: string;
}

/** «Ajuda / Suporte» (ADR-044): escreve para o suporte, já com o assunto e a empresa de quem pede. */
function supportHref(companyName: string): string {
  return mailtoHref(PORTAL_CONTACTS.support.mailbox, { subject: PORTAL_CONTACTS.support.subject, body: portalSupportBody(companyName) });
}

function SupportCard({ companyName }: { companyName: string }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-xl bg-surface-lowest/80 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="label-caps text-outline">Atendimento</span>
        <span className="label-caps text-secondary">Luanda (WAT)</span>
      </div>
      <p className="text-body-sm text-on-surface">{SITE.hours.label}</p>
      <a href={supportHref(companyName)} className="flex min-h-11 items-center gap-2 text-body-sm font-semibold text-primary hover:text-gold-light">
        <PortalIcon name="mail" className="size-4" />
        {PORTAL_CONTACTS.support.label}<span className="sr-only"> por e-mail</span>
      </a>
      <a
        href={whatsappUrl("Olá, sou cliente e preciso de ajuda na Área do Cliente.")}
        className="flex min-h-11 items-center gap-2 text-body-sm font-semibold text-primary hover:text-gold-light"
        rel="noopener noreferrer"
        target="_blank"
      >
        <PortalIcon name="phone" className="size-4" />
        Falar no WhatsApp<span className="sr-only"> (abre numa nova janela)</span>
      </a>
    </div>
  );
}

export function PortalShell(props: {
  nav: readonly PortalNavItem[];
  user: PortalShellUser;
  /** Notificações por ler (0 = sem ponto). */
  unreadNotifications: number;
  /** O formulário «Sair» (server action), no fundo do menu. */
  signOut: ReactNode;
  children: ReactNode;
}) {
  const { nav, user, unreadNotifications, signOut, children } = props;
  return (
    <div className="min-h-dvh">
      <a
        href="#conteudo"
        className="sr-only z-[60] rounded-lg bg-primary px-4 py-2 font-semibold text-on-primary focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Saltar para o conteúdo
      </a>

      <aside className="fixed inset-y-0 left-0 z-40 hidden w-72 flex-col justify-between overflow-y-auto bg-surface-low/90 shadow-[0_4px_30px_rgb(0_0_0/0.5)] backdrop-blur-2xl lg:flex">
        <div className="flex flex-col">
          <div className="flex h-20 flex-col justify-center gap-1 bg-surface-lowest/60 px-6">
            <span className="label-caps text-primary">Portal do Cliente</span>
            <Link href={PORTAL_HOME} className="self-start rounded-lg">
              <BrandLogo variant="header" />
            </Link>
          </div>
          <div className="px-6 py-4">
            <p className="flex flex-col gap-0.5 rounded bg-surface-container/60 px-3 py-2">
              <span className="label-caps break-words text-on-surface-variant">{user.companyName}</span>
              <span className="flex items-center gap-1.5 text-body-sm text-secondary">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                Conta activa
              </span>
            </p>
          </div>
          <div className="px-3">
            <PortalNavLinks items={nav} />
          </div>
        </div>
        <div className="mx-3 mb-4 mt-6 flex flex-col gap-3">
          <SupportCard companyName={user.companyName} />
          <div className="border-t border-outline-variant/60 pt-3">{signOut}</div>
        </div>
      </aside>

      <div className="lg:pl-72">
        {/* Sem backdrop-filter: tornaria a barra o contentor da gaveta (position: fixed). */}
        <header className="sticky top-0 z-40 h-16 bg-espresso/95 shadow-[0_1px_16px_rgb(0_0_0/0.35)] lg:h-20">
          <div className="flex h-full items-center justify-between gap-3 px-3 sm:px-4 md:px-8">
            <div className="flex min-w-0 items-center gap-2 lg:gap-6">
              <PortalMobileNav>
                <p className="label-caps mb-4 px-3 text-outline">{user.companyName}</p>
                <PortalNavLinks items={nav} />
                <div className="mt-6 flex flex-col gap-3">
                  <SupportCard companyName={user.companyName} />
                  <div className="border-t border-outline-variant/60 pt-3">{signOut}</div>
                </div>
              </PortalMobileNav>
              <Link href={PORTAL_HOME} className="min-w-0 rounded-lg lg:hidden">
                <span className="sr-only">Versão Digital · Portal do Cliente</span>
                <BrandLogo variant="header" />
              </Link>
              <p className="hidden text-label-ui text-on-surface-variant xl:block">
                Versão Digital <span aria-hidden="true">·</span> Portal do Cliente
              </p>
              <p className="hidden items-center gap-2 rounded-full bg-surface-low/70 px-3.5 py-1.5 shadow-[inset_0_1px_4px_rgb(0_0_0/0.4)] md:flex">
                <PortalIcon name="clock" className="size-4 text-primary" />
                <span className="text-label-ui text-on-surface">
                  Luanda (WAT) <span aria-hidden="true">·</span> <LuandaTime />
                </span>
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2 sm:gap-4">
              <Link
                href="/cliente/mensagens"
                className="relative flex size-11 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant transition-colors hover:bg-surface-high hover:text-on-surface"
              >
                <PortalIcon name="bell" className="size-5" />
                <span className="sr-only">
                  Notificações{unreadNotifications > 0 ? `: ${unreadNotifications} por ler` : ", nenhuma por ler"}
                </span>
                {unreadNotifications > 0 ? (
                  <span aria-hidden="true" className="absolute right-2 top-2 size-2 rounded-full bg-primary ring-2 ring-espresso" />
                ) : null}
              </Link>
              <div className="flex items-center gap-3 rounded-xl bg-surface-low/80 px-2 py-1.5 sm:px-3">
                <p className="hidden flex-col text-right sm:flex">
                  <span className="label-caps text-secondary">{user.companyName}</span>
                  <span className="text-label-ui text-on-surface">{user.name}</span>
                  {user.jobTitle ? <span className="text-body-sm text-on-surface-variant">{user.jobTitle}</span> : null}
                </p>
                <span className="sr-only sm:hidden">
                  {user.name}, {user.companyName}
                </span>
                <span
                  aria-hidden="true"
                  className="flex size-9 items-center justify-center rounded-full bg-primary text-sm font-bold text-on-primary shadow-[0_0_10px_rgb(246_189_92/0.3)]"
                >
                  {initials(user.name)}
                </span>
              </div>
            </div>
          </div>
        </header>
        <main id="conteudo" className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
          {children}
          {/* Sempre à vista, também no telemóvel, onde o menu fica numa gaveta (ADR-044). */}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-outline-variant/40 pt-4 text-body-sm text-on-surface-variant">
            <span>Precisa de ajuda?</span>
            <a href={supportHref(user.companyName)} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary hover:text-gold-light">
              <PortalIcon name="mail" className="size-4" />
              {PORTAL_CONTACTS.support.label}
            </a>
            <span className="break-all">{mailboxAddress(PORTAL_CONTACTS.support.mailbox)}</span>
          </p>
        </main>
      </div>
    </div>
  );
}
