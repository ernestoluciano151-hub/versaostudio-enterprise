// Início da Área do Cliente (ADR-036 Fase 5, ecrã «Área do Cliente: Painel» do Stitch): saudação e gestor de conta,
// os 4 indicadores, projectos em curso, o que aguarda aprovação, entregáveis, novo pedido e relatório, facturas e
// mensagens. Tudo da empresa do cliente, lido no servidor; cada secção liga à sua página.
import Link from "next/link";
import {
  listPendingReviews, listPortalDeliverables, listPortalInvoices, listPortalProjects, listPortalProposals, listPortalThreads, getPortalMonthlyReport,
} from "@/application/portal/read-portal";
import { whatsappUrl } from "@/domain/content/site";
import { daysUntil, formatShortDate, greeting, initials } from "@/domain/portal/format";
import { PortalIcon } from "../_components/PortalIcon";
import { EmptyState, PortalCard, SectionHeader, StatusPill, SummaryCard } from "../_components/primitives";
import { clientContext, clientOverview } from "../_lib/portal";
import { requestFormProps } from "../_lib/request-form-data";
import { DeliverableList, InvoiceList, money, ProjectCard, ProposalSummary, ReportSummary, SeeAll, ThreadList } from "./_components/blocks";
import { ProposalResponse } from "./_components/ProposalResponse";
import { RequestForm } from "./_components/RequestForm";
import { ReviewPanel } from "./_components/ReviewPanel";

export default async function ClientHomePage() {
  const { session, actor, clientName, deps, now } = await clientContext();
  const [overview, projects, proposals, reviews, deliverables, invoices, threads, report] = await Promise.all([
    clientOverview(),
    listPortalProjects(deps, actor),
    listPortalProposals(deps, actor, now),
    listPendingReviews(deps, actor),
    listPortalDeliverables(deps, actor, now),
    listPortalInvoices(deps, actor, now),
    listPortalThreads(deps, actor),
    getPortalMonthlyReport(deps, actor, now),
  ]);
  const firstName = session.user.name.split(" ")[0] ?? session.user.name;
  const manager = overview.accountManager;
  const active = projects.filter((p) => p.active);
  const pendingProposals = proposals.filter((p) => p.state === "pendente");
  const open = overview.openInvoices;
  const aoa = open.totals.find((t) => t.currency === "AOA");
  const others = open.totals.filter((t) => t.currency !== "AOA");
  const next = overview.nextDelivery;
  const nextDays = next ? daysUntil(next.dueAt, now) : null;

  return (
    <div className="flex flex-col gap-10">
      {/* Saudação e gestor de conta */}
      <section aria-labelledby="ola" className="flex flex-col gap-5 rounded-2xl border border-outline-variant/60 bg-gradient-to-br from-surface-low to-surface-lowest p-5 sm:p-7 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <p className="label-caps text-primary">{clientName} <span aria-hidden="true">·</span> Área do Cliente</p>
          <h1 id="ola" className="font-display text-headline-md font-bold text-on-surface sm:text-headline-lg">{greeting(now)}, {firstName}</h1>
          <p className="max-w-xl text-body-md text-on-surface-variant">
            Aqui acompanha os seus projectos, aprova o que a equipa lhe envia, descarrega as entregas e vê as facturas.
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center lg:flex-col lg:items-stretch">
          <div className="flex items-center gap-3 rounded-xl bg-surface-container/70 p-3">
            <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-on-primary">
              {manager ? initials(manager.name) : "VD"}
            </span>
            <div className="flex min-w-0 flex-col">
              <span className="label-caps text-outline">Gestor de conta</span>
              <span className="truncate text-label-ui text-on-surface">{manager?.name ?? "Equipa Versão Digital"}</span>
            </div>
            <a
              href={whatsappUrl("Olá, sou cliente e queria falar com o meu gestor de conta.")}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-auto flex min-h-11 items-center gap-1.5 rounded-lg border border-primary px-3 text-label-ui text-primary hover:bg-primary hover:text-on-primary"
            >
              <PortalIcon name="phone" className="size-4" /> Falar com {manager ? manager.firstName : "o gestor"}
              <span className="sr-only"> no WhatsApp (abre numa nova janela)</span>
            </a>
          </div>
          <Link href="/cliente/pedidos#novo-pedido" className="btn-prestige flex min-h-12 items-center justify-center gap-2 px-5 text-label-ui font-semibold">
            <PortalIcon name="plusSquare" className="size-[18px]" /> Pedir novo serviço
          </Link>
        </div>
      </section>

      {/* Os 4 indicadores */}
      <section aria-label="Resumo" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard label="Projectos activos" value={String(overview.activeProjects)} icon="layers" note={overview.activeProjects === 1 ? "1 projecto em curso" : `${overview.activeProjects} projectos em curso`} />
        <SummaryCard
          label="Aprovações pendentes"
          value={String(overview.pendingApprovals)}
          icon="badgeCheck"
          badge={overview.pendingApprovals > 0 ? <StatusPill tone="warning">Por rever</StatusPill> : undefined}
          action={overview.pendingApprovals > 0 ? <SeeAll href="/cliente/aprovacoes">Rever agora</SeeAll> : undefined}
        />
        <SummaryCard
          label="Próxima entrega"
          value={next ? formatShortDate(next.dueAt) : "—"}
          icon="calendar"
          note={next ? `${next.title} · ${next.projectName}${nextDays !== null && nextDays >= 0 ? ` · ${nextDays === 0 ? "hoje" : nextDays === 1 ? "amanhã" : `faltam ${nextDays} dias`}` : ""}` : "Sem entregas marcadas"}
        />
        <SummaryCard
          label="Facturas em aberto"
          value={aoa ? money(aoa.amountMinor, "AOA") : open.count === 0 ? "Kz 0" : "—"}
          icon="receipt"
          note={`${open.count === 0 ? "Nenhuma por pagar" : open.count === 1 ? "1 factura por pagar" : `${open.count} facturas por pagar`}${others.length ? ` · ${others.map((o) => money(o.amountMinor, o.currency)).join(" · ")}` : ""}`}
          action={open.count > 0 ? <SeeAll href="/cliente/facturas">Ver referências</SeeAll> : undefined}
        />
      </section>

      {/* Projectos em curso */}
      <section aria-labelledby="projectos" className="flex flex-col gap-4">
        <SectionHeader id="projectos" title="Os seus projectos em curso" aside={projects.length > 0 ? <SeeAll href="/cliente/projectos">Todos os projectos</SeeAll> : undefined} />
        {active.length === 0 ? (
          <EmptyState title="Nenhum projecto em curso" text="Quando a equipa iniciar um projecto consigo, vai vê-lo aqui com as fases e os prazos." action={<SeeAll href="/cliente/pedidos#novo-pedido">Pedir novo serviço</SeeAll>} />
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {active.slice(0, 4).map((p) => <ProjectCard key={p.id} project={p} manager={manager?.name ?? null} now={now} />)}
          </div>
        )}
      </section>

      {/* Aguardam a sua aprovação */}
      <section aria-labelledby="aprovar" className="flex flex-col gap-4">
        <SectionHeader id="aprovar" title="Aguardam a sua aprovação" aside={reviews.length + pendingProposals.length > 1 ? <SeeAll href="/cliente/aprovacoes">Ver todas</SeeAll> : undefined} />
        {reviews.length + pendingProposals.length === 0 ? (
          <EmptyState title="Nada por aprovar" text="Quando a equipa lhe enviar uma proposta ou uma versão para rever, aparece aqui." />
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {reviews.slice(0, 1).map((r) => <ReviewPanel key={r.id} review={r} viewerName={session.user.name} />)}
            {pendingProposals.slice(0, 1).map((p) => (
              <ProposalSummary key={p.id} proposal={p}>
                <ProposalResponse proposalId={p.id} title={p.title} />
              </ProposalSummary>
            ))}
          </div>
        )}
      </section>

      {/* Entregáveis */}
      <section aria-labelledby="entregas" className="flex flex-col gap-4">
        <SectionHeader id="entregas" title="Entregáveis" aside={deliverables.length > 0 ? <SeeAll href="/cliente/entregaveis">Todos os entregáveis</SeeAll> : undefined} />
        <PortalCard>
          {deliverables.some((d) => d.files.length > 0) ? <DeliverableList deliverables={deliverables} limit={5} /> : (
            <EmptyState title="Ainda sem entregas" text="Os ficheiros finais de cada projecto ficam aqui para descarregar quando a equipa os publicar." />
          )}
        </PortalCard>
      </section>

      {/* Novo pedido e relatório */}
      <div className={`grid gap-6 ${report ? "xl:grid-cols-2" : ""}`}>
        <section aria-labelledby="novo-pedido-inicio" className="flex flex-col gap-4">
          <SectionHeader id="novo-pedido-inicio" title="Novo pedido de serviço" />
          <PortalCard><RequestForm {...requestFormProps(projects, now)} /></PortalCard>
        </section>
        {report ? (
          <section aria-labelledby="relatorio" className="flex flex-col gap-4">
            <SectionHeader id="relatorio" title="Redes sociais" kicker={report.label} aside={<SeeAll href="/cliente/relatorios">Relatório completo</SeeAll>} />
            <PortalCard className="flex flex-col gap-4">
              <ReportSummary report={report} />
              <a href={`/cliente/relatorio/${report.month.year}-${String(report.month.month).padStart(2, "0")}`} className="flex min-h-11 items-center gap-2 self-start text-label-ui text-primary hover:text-gold-light">
                <PortalIcon name="download" className="size-4" /> Descarregar relatório de {report.label} (PDF)
              </a>
            </PortalCard>
          </section>
        ) : null}
      </div>

      {/* Facturas */}
      <section aria-labelledby="facturas" className="flex flex-col gap-4">
        <SectionHeader id="facturas" title="Facturas" aside={invoices.length > 5 ? <SeeAll href="/cliente/facturas">Todas as facturas</SeeAll> : undefined} />
        <PortalCard>
          {invoices.length > 0 ? <InvoiceList invoices={invoices} limit={5} /> : <EmptyState title="Sem facturas" text="As facturas emitidas para a sua empresa aparecem aqui, com a referência de pagamento." />}
        </PortalCard>
      </section>

      {/* Mensagens */}
      <section aria-labelledby="mensagens" className="flex flex-col gap-4">
        <SectionHeader id="mensagens" title="Mensagens" aside={threads.length > 3 ? <SeeAll href="/cliente/mensagens">Todas as conversas</SeeAll> : undefined} />
        {threads.length > 0 ? <ThreadList threads={threads.slice(0, 3)} /> : (
          <EmptyState
            title="Sem mensagens"
            text={active.length > 0 ? "Pode escrever à equipa de cada projecto." : "As conversas com a equipa ficam aqui, por projecto."}
            action={active[0] ? <SeeAll href={`/cliente/mensagens/${active[0].id}`}>Escrever sobre {active[0].name}</SeeAll> : undefined}
          />
        )}
      </section>
    </div>
  );
}
