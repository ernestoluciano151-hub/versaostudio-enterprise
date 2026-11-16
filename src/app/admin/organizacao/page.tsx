import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { chooseOrganizationAction } from "../actions";
import { Submit } from "../_components/submit";
import { AuthShell, ROLE_LABELS } from "../_components/ui";
import { currentResolution } from "../_lib/guard";

export const metadata: Metadata = { title: "Escolher organização" };

export default async function ChooseOrganizationPage() {
  const r = await currentResolution();
  if (r.status === "anonymous") redirect("/admin/entrar");
  if (r.status !== "choose_organization") redirect("/admin");
  return (
    <AuthShell title="Escolher organização" subtitle="A sua conta pertence a mais de uma organização.">
      <ul className="flex flex-col gap-3">
        {r.options.map((o) => (
          <li key={o.organizationId}>
            <form action={chooseOrganizationAction} className="flex items-center justify-between gap-3 rounded-xl border border-gold/20 p-3">
              <input type="hidden" name="organizationId" value={o.organizationId} />
              <span className="flex flex-col"><span className="text-cream">{o.organizationName}</span><span className="text-xs text-on-surface-variant">{ROLE_LABELS[o.role]}</span></span>
              <Submit variant="ghost">Abrir</Submit>
            </form>
          </li>
        ))}
      </ul>
    </AuthShell>
  );
}
