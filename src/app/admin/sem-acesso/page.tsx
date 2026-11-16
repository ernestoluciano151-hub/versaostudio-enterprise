import type { Metadata } from "next";
import { signOutAction } from "../actions";
import { Submit } from "../_components/submit";
import { AuthShell } from "../_components/ui";

export const metadata: Metadata = { title: "Sem acesso" };

export default function NoAccessPage() {
  return (
    <AuthShell title="Sem acesso" subtitle="A sua conta não tem nenhuma função activa na equipa. Se acha que é um engano, fale com um titular da organização.">
      <form action={signOutAction}><Submit variant="ghost">Sair</Submit></form>
    </AuthShell>
  );
}
