// Área do Cliente, parte protegida (ADR-042 Fases 3 e 5). O proxy só exige o cookie; aqui o servidor resolve o actor
// do portal a cada pedido (sessão → utilizador activo → sem Membership → empresa cliente). Equipa ou sem sessão
// não passam. O menu leva os números reais da empresa (aprovações pendentes, mensagens novas). O sinal da empresa
// (lido no clientContext, antes de qualquer dado) arma a actualização automática (ADR-048 §3.5, Etapa 3).
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PortalIcon } from "../_components/PortalIcon";
import { PortalShell } from "../_components/PortalShell";
import { buildPortalNav } from "../_lib/nav";
import { clientContext, clientHasReports, clientOverview } from "../_lib/portal";
import { clientSignOutAction } from "../entrar/actions";
import { ClientLive } from "./_components/ClientLive";

export const metadata: Metadata = { title: { absolute: "Área do Cliente · Versão Digital" }, robots: { index: false, follow: false } };

export default async function ClientAreaLayout({ children }: { children: ReactNode }) {
  const { session, clientName, live } = await clientContext();
  const [overview, hasReports] = await Promise.all([clientOverview(), clientHasReports()]);
  return (
    <ClientLive token={live.token}>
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
    </ClientLive>
  );
}
