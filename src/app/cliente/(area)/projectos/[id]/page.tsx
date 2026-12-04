import Link from "next/link";
import { notFound } from "next/navigation";
import { getPortalProject, listPendingReviews, listPortalDeliverables, listPortalPayments } from "@/application/portal/read-portal";
import { formatShortDate } from "@/domain/portal/format";
import { PortalIcon } from "../../../_components/PortalIcon";
import { EmptyState, PortalCard, ProgressBar, SectionHeader, StatusPill } from "../../../_components/primitives";
import { clientContext, clientOverview } from "../../../_lib/portal";
import { DeliverableList, PhasePipeline, ProjectDueNotice, SeeAll } from "../../_components/blocks";
import { ContactHint } from "../../_components/ContactHint";
import { ReviewPanel } from "../../_components/ReviewPanel";

export const metadata = { title: { absolute: "Projecto · Área do Cliente" } };

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session, actor, clientName, deps, now } = await clientContext();
  // Um id de outra empresa, inexistente ou cancelado dá 404: nunca se diz que existe.
  const project = /^[A-Za-z0-9_-]{1,64}$/.test(id) ? await getPortalProject(deps, actor, id) : null;
  if (!project) notFound();
  const [deliverables, reviews, overview, payments] = await Promise.all([
    listPortalDeliverables(deps, actor, now), listPendingReviews(deps, actor), clientOverview(), listPortalPayments(deps, actor, now),
  ]);
  const mine = deliverables.filter((d) => d.projectId === project.id);
  const myReviews = reviews.filter((r) => r.projectId === project.id);
  return (
    <div className="flex flex-col gap-8">
      <Link href="/cliente/projectos" className="flex min-h-11 items-center gap-1.5 self-start text-label-ui text-on-surface-variant hover:text-primary">
        <PortalIcon name="arrowLeft" className="size-4" /> Os meus projectos
      </Link>
      <div className="flex flex-col gap-1">
        <p className="label-caps text-outline">{clientName} · {project.code} · {project.typeLabel}</p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-headline-md font-bold text-on-surface sm:text-headline-lg">{project.name}</h1>
          <StatusPill tone={project.active ? "accent" : "success"}>{project.phaseLabel}</StatusPill>
        </div>
      </div>

      <PortalCard className="flex flex-col gap-5">
        <ProgressBar value={project.progress} label={`Progresso de ${project.name}`} />
        <PhasePipeline phase={project.phase} />
        <dl className="grid grid-cols-2 gap-4 text-body-sm sm:grid-cols-4">
          <div><dt className="text-on-surface-variant">Início</dt><dd className="text-on-surface">{project.startDate ? formatShortDate(project.startDate) : "A definir"}</dd></div>
          <div><dt className="text-on-surface-variant">Entrega prevista</dt><dd className="text-on-surface">{project.targetDate ? formatShortDate(project.targetDate) : "A definir"}</dd></div>
          <div><dt className="text-on-surface-variant">Próxima etapa</dt><dd className="text-on-surface">{project.nextMilestone ? `${project.nextMilestone.title} · ${formatShortDate(project.nextMilestone.dueAt)}` : "—"}</dd></div>
          <div><dt className="text-on-surface-variant">Gestor</dt><dd className="text-on-surface">{overview.accountManager?.name ?? "Equipa Versão Digital"}</dd></div>
        </dl>
        <SeeAll href={`/cliente/mensagens/${project.id}`}>Mensagens deste projecto</SeeAll>
        <ContactHint topic="projects" context={`${project.code} ${project.name}`} />
      </PortalCard>

      {myReviews.length > 0 ? (
        <section aria-labelledby="aprovar" className="flex flex-col gap-4">
          <SectionHeader id="aprovar" title="Aguardam a sua aprovação" />
          {myReviews.map((r) => <ReviewPanel key={r.id} review={r} viewerName={session.user.name} />)}
        </section>
      ) : null}

      <section aria-labelledby="entregas" className="flex flex-col gap-4">
        <SectionHeader id="entregas" title="Entregáveis" />
        <ProjectDueNotice payments={payments.filter((p) => p.projectId === project.id)} />
        <PortalCard>
          {mine.some((d) => d.files.length > 0) ? <DeliverableList deliverables={mine} /> : <EmptyState title="Ainda sem entregas" text="Os ficheiros finais deste projecto ficam aqui quando a equipa os publicar." />}
        </PortalCard>
      </section>
    </div>
  );
}
