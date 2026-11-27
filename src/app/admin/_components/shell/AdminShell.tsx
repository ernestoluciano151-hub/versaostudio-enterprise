// Moldura do backoffice (ADR-034, Fase 1): menu lateral fixo a partir de 1024 px, gaveta abaixo disso,
// barra de topo com a hora de Luanda e quem está a usar. Componente de servidor: só o menu activo, a
// gaveta e o relógio correm no browser.
import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { initials } from "../../_lib/initials";
import type { NavSection } from "../../_lib/nav";
import { Icon } from "../panel/Icon";
import { LuandaClock } from "./LuandaClock";
import { MobileNav } from "./MobileNav";
import { NavLinks } from "./NavLinks";

export interface ShellUser {
  readonly name: string;
  readonly roleLabel: string;
}

export function AdminShell(props: {
  sections: readonly NavSection[];
  organizationName: string;
  user: ShellUser;
  /** O formulário «Sair» (server action), desenhado no fundo do menu. */
  signOut: ReactNode;
  children: ReactNode;
}) {
  const { sections, organizationName, user, signOut, children } = props;
  return (
    <div className="min-h-dvh">
      <a
        href="#conteudo"
        className="sr-only z-[60] rounded-lg bg-primary px-4 py-2 font-semibold text-on-primary focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Saltar para o conteúdo
      </a>

      <aside className="fixed inset-y-0 left-0 z-40 hidden w-72 flex-col justify-between overflow-y-auto border-r border-outline-variant/60 bg-surface-lowest/90 backdrop-blur-2xl lg:flex">
        <div className="flex flex-col gap-6 p-6">
          <Link href="/admin" className="self-start rounded-lg">
            <BrandLogo variant="header" />
          </Link>
          <p className="label-caps -mt-2 text-outline">Luanda · {organizationName}</p>
          <div className="h-px w-full bg-surface-high" />
          <NavLinks sections={sections} />
        </div>
        <div className="border-t border-outline-variant/60 p-4">{signOut}</div>
      </aside>

      <div className="lg:pl-72">
        {/* Sem backdrop-filter: tornaria a barra o contentor da gaveta (position: fixed) e prendia-a a 64 px. */}
        <header className="sticky top-0 z-40 h-16 border-b border-outline-variant/60 bg-espresso/95">
          <div className="flex h-16 items-center justify-between gap-3 px-3 sm:px-4 md:px-8">
            <div className="flex min-w-0 items-center gap-2 lg:gap-4">
              <MobileNav>
                <p className="label-caps mb-4 px-3 text-outline">Luanda · {organizationName}</p>
                <NavLinks sections={sections} />
                <div className="mt-6 border-t border-outline-variant/60 pt-4">{signOut}</div>
              </MobileNav>
              <Link href="/admin" className="min-w-0 rounded-lg lg:hidden">
                <BrandLogo variant="header" />
              </Link>
              <p className="hidden items-center gap-2 rounded-full bg-surface-low/80 px-3 py-1.5 md:flex">
                <Icon name="clock" className="size-4 text-secondary" />
                <span className="label-caps text-on-surface-variant">Luanda (WAT)</span>
                <span className="label-caps text-on-surface"><LuandaClock /></span>
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="sr-only sm:hidden">{user.name}, {user.roleLabel}</span>
              <p className="hidden text-right sm:flex sm:flex-col">
                <span className="text-label-ui text-on-surface">{user.name}</span>
                <span className="text-body-sm text-secondary">{user.roleLabel}</span>
              </p>
              <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-full bg-primary text-sm font-bold text-on-primary">
                {initials(user.name)}
              </span>
            </div>
          </div>
        </header>
        <main id="conteudo" className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 md:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
