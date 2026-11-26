// Área do Cliente, parte protegida (ADR-036 Fases 3 e 5). O proxy só exige o cookie; aqui o servidor resolve o actor
// do portal a cada pedido (sessão → utilizador activo → sem Membership → empresa cliente). Equipa ou sem sessão
// não passam. O menu leva os números reais da empresa (aprovações pendentes, mensagens novas).
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PortalIcon } from "../_components/PortalIcon";
import { PortalShell } from "../_components/PortalShell";
import { buildPortalNav } from "../_lib/nav";
import { clientContext, clientHasReports, clientOverview } from "../_lib/portal";
import { clientSignOutAction } from "../entrar/actions";

export const metadata: Metadata = { title: { absolute: "Área do Cliente · Versão Digital" }, robots: { index: false, follow: false } };

export default async function ClientAreaLayout({ children }: { children: ReactNode }) {
  const { session, clientName } = await clientContext();
  const [overview, hasReports] = await Promise.all([clientOverview(), clientHasReports()]);
  return (
    <PortalShell
      nav={buildPortalNav({ hasReports, pendingApprovals: overview.pendingApprovals, unreadMessages: overview.unreadMessages })}
      user={{ name: session.user.name, companyName: clientName }}
      unreadNotifications={overview.unreadMessages}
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
