import type { ReactNode } from "react";
import { countUnreadConversations } from "@/application/conversations/inbox";
import { canSeeDeletions, countPendingDeletions } from "@/application/governance/deletions";
import { conversationDeps } from "@/infra/conversations/container";
import { deletionDeps } from "@/infra/governance/container";
import { signOutAction } from "../actions";
import { AdminShell } from "../_components/shell/AdminShell";
import { Submit } from "../_components/submit";
import { ROLE_LABELS } from "../_components/ui";
import { requireStaff } from "../_lib/guard";
import { buildNav } from "../_lib/nav";

// Camada 2 (ADR-014 §2.6): sem actor da equipa com 2FA, nada abaixo deste layout é desenhado.
export default async function PanelLayout({ children }: { children: ReactNode }) {
  const { actor, session, organizationName } = await requireStaff();
  // ADR-033: o titular vê quantas eliminações esperam por ele.
  const seeDeletions = canSeeDeletions(actor);
  const pendingDeletions = seeDeletions ? await countPendingDeletions(deletionDeps(), actor) : 0;
  // ADR-048: as conversas por ler em que a pessoa pode responder. Sem conversation:read, 0 sem tocar na base.
  const unreadConversations = await countUnreadConversations(conversationDeps(), actor);
  // A UI esconde o que não se pode usar; quem protege é o requirePermission (ADR-034 menu lateral).
  const sections = buildNav(actor, { canSeeDeletions: seeDeletions, pendingDeletions, unreadConversations });
  return (
    <AdminShell
      sections={sections}
      organizationName={organizationName}
      user={{ name: session.user.name, roleLabel: ROLE_LABELS[actor.role] ?? actor.role }}
      signOut={<form action={signOutAction}><Submit variant="ghost">Sair</Submit></form>}
    >
      {children}
    </AdminShell>
  );
}
