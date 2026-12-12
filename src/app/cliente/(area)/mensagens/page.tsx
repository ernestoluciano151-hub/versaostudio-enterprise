import Link from "next/link";
import { listPortalProjects, listPortalThreads } from "@/application/portal/read-portal";
import { clientConversationHref } from "@/domain/conversations/links";
import { formatDateTime } from "@/domain/portal/format";
import { PortalIcon } from "../../_components/PortalIcon";
import { EmptyState, SectionHeader, StatusPill } from "../../_components/primitives";
import { clientContext } from "../../_lib/portal";
import { SeeAll, ThreadList } from "../_components/blocks";
import { PageTitle } from "../_components/PageTitle";

export const metadata = { title: { absolute: "Mensagens · Área do Cliente" } };

// As conversas da empresa (ADR-048 §6): a de atendimento no topo, sempre, e as dos projectos por baixo.
export default async function MessagesPage() {
  const { actor, clientName, deps } = await clientContext();
  const [threads, projects] = await Promise.all([listPortalThreads(deps, actor), listPortalProjects(deps, actor)]);
  const service = threads.find((t) => t.projectId === null) ?? null;
  const projectThreads = threads.filter((t) => t.projectId !== null);
  const withThread = new Set(projectThreads.map((t) => t.projectId));
  const others = projects.filter((p) => p.active && !withThread.has(p.id));
  return (
    <div className="flex flex-col gap-8">
      <PageTitle company={clientName} title="Mensagens" text="Fale com a equipa. As mensagens ficam guardadas: as de atendimento com a empresa, as de cada projecto com o projecto." />
      <section aria-labelledby="atendimento" className="flex flex-col gap-3">
        <SectionHeader id="atendimento" title="Atendimento" />
        <Link href={clientConversationHref(null)} className="flex min-h-14 items-center justify-between gap-3 rounded-lg border border-outline-variant/60 px-3 py-2 hover:border-primary">
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-label-ui text-on-surface">Conversa com o seu gestor de conta</span>
            <span className="text-body-sm text-on-surface-variant">
              {service ? `Última mensagem a ${formatDateTime(service.lastMessageAt)}` : "Pedidos novos e assuntos que não são de um projecto"}
            </span>
          </span>
          {service && service.unread > 0
            ? <StatusPill tone="accent">{service.unread} {service.unread === 1 ? "nova" : "novas"}</StatusPill>
            : <PortalIcon name="arrowRight" className="size-4 text-outline" />}
        </Link>
      </section>
      <section aria-labelledby="conversas" className="flex flex-col gap-4">
        <SectionHeader id="conversas" title="Projectos" />
        {projectThreads.length > 0 ? <ThreadList threads={projectThreads} /> : <EmptyState title="Ainda sem mensagens nos projectos" text="Escolha um projecto para escrever à equipa dele." />}
      </section>
      {others.length > 0 ? (
        <section aria-labelledby="escrever" className="flex flex-col gap-3">
          <SectionHeader id="escrever" title="Escrever sobre outro projecto" />
          <ul className="flex flex-col gap-1">{others.map((p) => <li key={p.id}><SeeAll href={`/cliente/mensagens/${p.id}`}>{p.name}</SeeAll></li>)}</ul>
        </section>
      ) : null}
    </div>
  );
}
