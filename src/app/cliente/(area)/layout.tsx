// Área do Cliente, parte protegida (ADR-036 Fase 3). O proxy só exige o cookie; aqui o servidor resolve o actor
// do portal a cada pedido (sessão → utilizador activo → sem Membership → empresa cliente). Equipa ou sem sessão
// não passam. O menu completo chega na Fase 5, com as páginas.
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PortalIcon } from "../_components/PortalIcon";
import { PortalShell } from "../_components/PortalShell";
import { PORTAL_HOME, type PortalNavItem } from "../_lib/nav";
import { requireClient } from "../_lib/guard";
import { clientSignOutAction } from "../entrar/actions";

export const metadata: Metadata = { title: { absolute: "Área do Cliente · Versão Digital" }, robots: { index: false, follow: false } };

// TODO(ADR-036 Fase 5): buildPortalNav com os números reais, quando as páginas existirem.
const NAV: readonly PortalNavItem[] = [{ href: PORTAL_HOME, label: "Início", icon: "home" }];

export default async function ClientAreaLayout({ children }: { children: ReactNode }) {
  const { session, clientName } = await requireClient();
  return (
    <PortalShell
      nav={NAV}
      user={{ name: session.user.name, companyName: clientName }}
      unreadNotifications={0}
      signOut={
        <form action={clientSignOutAction}>
          <button type="submit" className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-label-ui text-on-surface-variant hover:bg-surface-high hover:text-on-surface">
            <PortalIcon name="logout" className="size-[18px]" />
            Sair
          </button>
        </form>
      }
    >
      {children}
    </PortalShell>
  );
}
