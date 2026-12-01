import { listPortalProjects, listPortalRequests } from "@/application/portal/read-portal";
import { EmptyState, PortalCard, SectionHeader } from "../../_components/primitives";
import { clientContext } from "../../_lib/portal";
import { requestFormProps } from "../../_lib/request-form-data";
import { RequestList } from "../_components/blocks";
import { ContactHint } from "../_components/ContactHint";
import { PageTitle } from "../_components/PageTitle";
import { RequestForm } from "../_components/RequestForm";

export const metadata = { title: { absolute: "Pedidos · Área do Cliente" } };

export default async function RequestsPage() {
  const { actor, clientName, deps, now } = await clientContext();
  const [projects, requests] = await Promise.all([listPortalProjects(deps, actor), listPortalRequests(deps, actor)]);
  return (
    <div className="flex flex-col gap-8">
      <PageTitle company={clientName} title="Pedidos" text="Peça um serviço novo ou um trabalho num projecto que já tem. O seu gestor de conta analisa o pedido e responde-lhe." />
      <div className="grid gap-8 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="novo-pedido" className="flex scroll-mt-24 flex-col gap-4" id="novo-pedido-seccao">
          <SectionHeader id="novo-pedido" title="Novo pedido de serviço" />
          <PortalCard><RequestForm {...requestFormProps(projects, now)} /></PortalCard>
          <ContactHint topic="requests" />
        </section>
        <section aria-labelledby="enviados" className="flex flex-col gap-4">
          <SectionHeader id="enviados" title="Pedidos enviados" />
          {requests.length === 0 ? <EmptyState title="Ainda sem pedidos" text="Os pedidos que enviar ficam aqui, com o estado de cada um." /> : <RequestList requests={requests} />}
        </section>
      </div>
    </div>
  );
}
