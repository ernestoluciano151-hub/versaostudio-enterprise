import { listPendingReviews, listPortalProposals } from "@/application/portal/read-portal";
import { EmptyState, SectionHeader } from "../../_components/primitives";
import { Notice } from "../../entrar/_components/fields";
import { clientContext } from "../../_lib/portal";
import { ProposalSummary } from "../_components/blocks";
import { PageTitle } from "../_components/PageTitle";
import { ProposalResponse } from "../_components/ProposalResponse";
import { ReviewPanel } from "../_components/ReviewPanel";

export const metadata = { title: { absolute: "Aprovações · Área do Cliente" } };

const ANSWERED: Readonly<Record<string, string>> = {
  aprovada: "Proposta aprovada. A equipa vai preparar os próximos passos.",
  alteracoes: "Pedido de alterações enviado. A equipa vai preparar uma nova versão.",
};

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ resposta?: string | string[] }> }) {
  const { resposta } = await searchParams;
  const answeredMessage = typeof resposta === "string" ? ANSWERED[resposta] : undefined;
  const { session, actor, clientName, deps, now } = await clientContext();
  const [proposals, reviews] = await Promise.all([listPortalProposals(deps, actor, now), listPendingReviews(deps, actor)]);
  const pending = proposals.filter((p) => p.state === "pendente");
  const answered = proposals.filter((p) => p.state !== "pendente");
  return (
    <div className="flex flex-col gap-8">
      <PageTitle company={clientName} title="Aprovações" text="Aprove o que a equipa lhe enviou ou peça alterações. Ao pedir alterações, diga sempre o que quer mudar." />
      {answeredMessage ? <Notice kind="success">{answeredMessage}</Notice> : null}
      <section aria-labelledby="versoes" className="flex flex-col gap-4">
        <SectionHeader id="versoes" title="Versões para rever" />
        {reviews.length === 0 ? <EmptyState title="Nenhuma versão por rever" text="Quando a equipa lhe enviar um vídeo ou uma selecção de fotografias, aparece aqui." /> : (
          reviews.map((r) => <ReviewPanel key={r.id} review={r} viewerName={session.user.name} />)
        )}
      </section>
      <section aria-labelledby="propostas" className="flex flex-col gap-4">
        <SectionHeader id="propostas" title="Propostas por responder" />
        {pending.length === 0 ? <EmptyState title="Nenhuma proposta por responder" text="As propostas que a equipa lhe enviar aparecem aqui." /> : (
          <div className="grid gap-4 xl:grid-cols-2">
            {pending.map((p) => <ProposalSummary key={p.id} proposal={p}><ProposalResponse proposalId={p.id} title={p.title} /></ProposalSummary>)}
          </div>
        )}
      </section>
      {answered.length > 0 ? (
        <section aria-labelledby="respondidas" className="flex flex-col gap-4">
          <SectionHeader id="respondidas" title="Propostas anteriores" />
          <div className="grid gap-4 xl:grid-cols-2">{answered.map((p) => <ProposalSummary key={p.id} proposal={p} />)}</div>
        </section>
      ) : null}
    </div>
  );
}
