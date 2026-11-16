import type { Metadata } from "next";
import { effectivePermissions } from "@/domain/identity/authorization";
import { Section } from "../_components/ui";
import { requireStaff } from "../_lib/guard";

export const metadata: Metadata = { title: "Backoffice" };

export default async function AdminHome() {
  const { actor, session } = await requireStaff();
  const permissions = effectivePermissions(actor);
  return (
    <>
      <h1 className="font-display text-3xl font-bold text-cream">Olá, {session.user.name.split(" ")[0]}</h1>
      <Section title="Estado da plataforma" description="Os módulos de negócio (reservas, faturação, entregas) entram nas próximas etapas.">
        <p className="text-sm text-on-surface-variant">A sua função dá-lhe {permissions.size} permissões nesta organização.</p>
      </Section>
    </>
  );
}
