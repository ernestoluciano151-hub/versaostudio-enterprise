import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signOutAction } from "../actions";
import { Submit } from "../_components/submit";
import { AuthShell } from "../_components/ui";
import { currentResolution } from "../_lib/guard";
import { MfaEnrollment } from "./enrollment";

export const metadata: Metadata = { title: "Configurar verificação em dois passos" };

export default async function MfaSetupPage() {
  const r = await currentResolution();
  if (r.status === "anonymous") redirect("/admin/entrar");
  if (r.status === "ok") redirect("/admin");
  if (r.status === "no_access") redirect("/admin/sem-acesso");
  if (r.status === "choose_organization") redirect("/admin/organizacao");
  return (
    <AuthShell title="Verificação em dois passos" subtitle="Obrigatória para toda a equipa. Sem ela, o backoffice não abre.">
      <MfaEnrollment />
      <form action={signOutAction}><Submit variant="ghost">Sair</Submit></form>
    </AuthShell>
  );
}
