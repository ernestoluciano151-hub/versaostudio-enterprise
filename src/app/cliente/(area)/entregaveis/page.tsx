import { listPortalDeliverables, listPortalPayments } from "@/application/portal/read-portal";
import { formatShortDate } from "@/domain/portal/format";
import { EmptyState, PortalCard, StatusPill } from "../../_components/primitives";
import { clientContext } from "../../_lib/portal";
import { DeliverableList, ProjectDueNotice } from "../_components/blocks";
import { PageTitle } from "../_components/PageTitle";

export const metadata = { title: { absolute: "Entregáveis · Área do Cliente" } };

export default async function DeliverablesPage() {
  const { actor, clientName, deps, now } = await clientContext();
  const [all, payments] = await Promise.all([listPortalDeliverables(deps, actor, now), listPortalPayments(deps, actor, now)]);
  const deliverables = all.filter((d) => d.files.length > 0);
  // O aviso do que falta pagar aparece uma vez por projecto, no primeiro entregável dele (ADR-046, requisito 8).
  const firstOfProject = new Set(deliverables.filter((d, i) => deliverables.findIndex((x) => x.projectId === d.projectId) === i).map((d) => d.id));
  return (
    <div className="flex flex-col gap-8">
      <PageTitle company={clientName} title="Entregáveis" text="Os ficheiros finais dos seus projectos. Cada download abre um link temporário, só para a sua empresa." />
      {deliverables.length === 0 ? <EmptyState title="Ainda sem entregas" text="Quando a equipa publicar os ficheiros finais de um projecto, ficam aqui para descarregar." /> : (
        deliverables.map((d) => (
          <section key={d.id} aria-labelledby={`d-${d.id}`} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-col">
                <p className="label-caps text-outline">{d.projectName} · publicado a {formatShortDate(d.publishedAt)}</p>
                <h2 id={`d-${d.id}`} className="font-display text-headline-sm font-semibold text-on-surface">{d.title}</h2>
              </div>
              <StatusPill tone={d.awaitingPayment ? "warning" : "success"}>{d.statusLabel}</StatusPill>
            </div>
            {d.description ? <p className="whitespace-pre-line text-body-sm text-on-surface-variant">{d.description}</p> : null}
            {firstOfProject.has(d.id) ? <ProjectDueNotice payments={payments.filter((p) => p.projectId === d.projectId)} /> : null}
            <PortalCard><DeliverableList deliverables={[d]} /></PortalCard>
          </section>
        ))
      )}
    </div>
  );
}
