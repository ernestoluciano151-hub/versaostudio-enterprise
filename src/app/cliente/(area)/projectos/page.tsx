import { listPortalProjects } from "@/application/portal/read-portal";
import { EmptyState, SectionHeader } from "../../_components/primitives";
import { clientContext, clientOverview } from "../../_lib/portal";
import { ProjectCard, SeeAll } from "../_components/blocks";
import { ContactHint } from "../_components/ContactHint";
import { PageTitle } from "../_components/PageTitle";

export const metadata = { title: { absolute: "Os meus projectos · Área do Cliente" } };

export default async function ProjectsPage() {
  const { actor, clientName, deps, now } = await clientContext();
  const [projects, overview] = await Promise.all([listPortalProjects(deps, actor), clientOverview()]);
  const manager = overview.accountManager?.name ?? null;
  const active = projects.filter((p) => p.active);
  const done = projects.filter((p) => !p.active);
  return (
    <div className="flex flex-col gap-8">
      <PageTitle company={clientName} title="Os meus projectos" text="Cada projecto passa por seis fases, do briefing à entrega. A percentagem conta as etapas já concluídas." />
      {projects.length === 0 ? (
        <EmptyState title="Ainda sem projectos" text="Quando a equipa iniciar um projecto consigo, vai vê-lo aqui." action={<SeeAll href="/cliente/pedidos#novo-pedido">Pedir novo serviço</SeeAll>} />
      ) : null}
      {active.length > 0 ? (
        <section aria-labelledby="em-curso" className="flex flex-col gap-4">
          <SectionHeader id="em-curso" title="Em curso" />
          <div className="grid gap-4 lg:grid-cols-2">{active.map((p) => <ProjectCard key={p.id} project={p} manager={manager} now={now} />)}</div>
        </section>
      ) : null}
      {done.length > 0 ? (
        <section aria-labelledby="entregues" className="flex flex-col gap-4">
          <SectionHeader id="entregues" title="Entregues" />
          <div className="grid gap-4 lg:grid-cols-2">{done.map((p) => <ProjectCard key={p.id} project={p} manager={manager} now={now} />)}</div>
        </section>
      ) : null}
      {projects.length > 0 ? <ContactHint topic="projects" /> : null}
    </div>
  );
}
