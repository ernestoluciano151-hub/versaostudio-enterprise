import { listCompanyUsers } from "@/application/portal/write-portal";
import { formatDateTime } from "@/domain/portal/format";
import { PortalCard, SectionHeader, StatusPill } from "../../_components/primitives";
import { clientContext } from "../../_lib/portal";
import { PageTitle } from "../_components/PageTitle";
import { SecondStepForm } from "../_components/SecondStepForm";

export const metadata = { title: { absolute: "Definições · Área do Cliente" } };

export default async function SettingsPage() {
  const { session, actor, clientName, deps } = await clientContext();
  const users = await listCompanyUsers(deps, actor);
  const enabled = session.user.twoFactorEnabled;
  return (
    <div className="flex flex-col gap-8">
      <PageTitle company={clientName} title="Definições" text="Quem da sua empresa tem acesso a esta área e como protege a sua entrada." />

      <section aria-labelledby="pessoas" className="flex flex-col gap-4">
        <SectionHeader id="pessoas" title="Pessoas da empresa com acesso" />
        <PortalCard>
          <ul className="flex flex-col divide-y divide-outline-variant/60">
            {users.map((u) => (
              <li key={u.email} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-col">
                  <span className="text-label-ui text-on-surface">{u.name}{u.isMe ? " (eu)" : ""}</span>
                  <span className="break-all text-body-sm text-on-surface-variant">{u.email}</span>
                  <span className="text-body-sm text-outline">{u.lastLoginAt ? `Última entrada a ${formatDateTime(u.lastLoginAt)}` : "Ainda não entrou"}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {u.isPrimary ? <StatusPill tone="accent">Contacto principal</StatusPill> : null}
                  <StatusPill tone={u.twoFactorEnabled ? "success" : "neutral"}>{u.twoFactorEnabled ? "Segundo passo ligado" : "Sem segundo passo"}</StatusPill>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-body-sm text-on-surface-variant">Para dar acesso a outra pessoa ou retirá-lo, fale com o seu gestor de conta.</p>
        </PortalCard>
      </section>

      <section aria-labelledby="segundo-passo" className="flex flex-col gap-4">
        <SectionHeader id="segundo-passo" title="Segundo passo na entrada" />
        <PortalCard className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <StatusPill tone={enabled ? "success" : "neutral"}>{enabled ? "Ligado" : "Desligado"}</StatusPill>
            <p className="text-body-sm text-on-surface-variant">
              {enabled
                ? "Cada vez que entra com a palavra-passe, enviamos um código de 6 dígitos para o seu e-mail."
                : "Opcional. Ligado, além da palavra-passe pedimos um código de 6 dígitos enviado para o seu e-mail."}
            </p>
          </div>
          <div className="max-w-md"><SecondStepForm enabled={enabled} /></div>
        </PortalCard>
      </section>
    </div>
  );
}
