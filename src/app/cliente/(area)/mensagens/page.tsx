import { listPortalProjects, listPortalThreads } from "@/application/portal/read-portal";
import { EmptyState, SectionHeader } from "../../_components/primitives";
import { clientContext } from "../../_lib/portal";
import { SeeAll, ThreadList } from "../_components/blocks";
import { PageTitle } from "../_components/PageTitle";

export const metadata = { title: { absolute: "Mensagens · Área do Cliente" } };

export default async function MessagesPage() {
  const { actor, clientName, deps } = await clientContext();
  const [threads, projects] = await Promise.all([listPortalThreads(deps, actor), listPortalProjects(deps, actor)]);
  const withThread = new Set(threads.map((t) => t.projectId));
  const others = projects.filter((p) => p.active && !withThread.has(p.id));
  return (
    <div className="flex flex-col gap-8">
      <PageTitle company={clientName} title="Mensagens" text="Fale com a equipa de cada projecto. As mensagens ficam guardadas com o projecto." />
      <section aria-labelledby="conversas" className="flex flex-col gap-4">
        <SectionHeader id="conversas" title="Conversas" />
        {threads.length > 0 ? <ThreadList threads={threads} /> : <EmptyState title="Ainda sem mensagens" text="Escolha um projecto para escrever à equipa." />}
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
