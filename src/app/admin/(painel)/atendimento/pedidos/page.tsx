import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { type RequestItem, canOpenInbox, countUnreadConversations, listServiceRequests } from "@/application/conversations/inbox";
import { panelSignal } from "@/application/panels/live";
import { formatShortDate } from "@/domain/portal/format";
import { conversationDeps } from "@/infra/conversations/container";
import { liveDeps } from "@/infra/realtime/panel-signal";
import { LiveRefresh } from "../../../_components/panel/LiveRefresh";
import { DataTable, EmptyState, LinkTabs, PanelCard, StatusPill, type Column } from "../../../_components/panel/primitives";
import { requireStaff } from "../../../_lib/guard";
import { REQUESTS_PATH, REQUEST_FILTERS, REQUEST_STATUS, currentRequestFilter, inboxTabs, requestFilterHref, requestHref } from "../labels";

export const metadata: Metadata = { title: "Pedidos de serviço" };

// Pedidos de serviço feitos na Área do Cliente (ADR-048, Etapa 1), com filtro por estado. Vê os pedidos das
// conversas que pode ler (conversation:read); muda o estado quem tem service_request:review nessa empresa.

const columns: readonly Column<RequestItem>[] = [
  {
    key: "pedido", header: "Pedido", primary: true,
    cell: (r) => (
      <span className="flex min-w-0 flex-col">
        <Link href={requestHref(r.id)} className="break-words text-primary underline-offset-4 hover:underline">{r.serviceName}</Link>
        <span className="break-words text-body-sm text-on-surface-variant">{r.clientName}</span>
      </span>
    ),
  },
  { key: "projecto", header: "Projecto", cell: (r) => (r.projectCode ? `${r.projectCode} · ${r.projectName}` : "Serviço novo") },
  { key: "para", header: "Para", cell: (r) => <span className="tabular-nums">{r.desiredBy ? formatShortDate(r.desiredBy) : "—"}</span> },
  { key: "estado", header: "Estado", cell: (r) => <StatusPill tone={REQUEST_STATUS[r.status].tone}>{REQUEST_STATUS[r.status].label}</StatusPill> },
  { key: "data", header: "Recebido", cell: (r) => <span className="tabular-nums">{formatShortDate(r.createdAt)}</span> },
];

export default async function RequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { actor } = await requireStaff();
  if (!canOpenInbox(actor)) forbidden();
  const live = await panelSignal(liveDeps(), actor);
  const filter = currentRequestFilter((await searchParams).estado);
  const deps = conversationDeps();
  const r = await listServiceRequests(deps, actor, filter === "" ? null : filter);
  if (!r.ok) forbidden();
  const waiting = await countUnreadConversations(deps, actor);

  return (
    <div className="flex flex-col gap-4">
      <LiveRefresh token={live.token} />
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-headline-md font-bold text-on-surface">Atendimento</h1>
        <p className="text-body-sm text-on-surface-variant">Os pedidos de serviço feitos na Área do Cliente, os mais recentes primeiro.</p>
      </div>
      <LinkTabs label="Atendimento" current={REQUESTS_PATH} items={inboxTabs(waiting)} />
      <LinkTabs label="Filtrar por estado" current={requestFilterHref(filter)} items={REQUEST_FILTERS.map((f) => ({ href: requestFilterHref(f.key), label: f.label }))} />
      <PanelCard title={REQUEST_FILTERS.find((f) => f.key === filter)?.label ?? "Todos"}>
        <DataTable
          caption="Pedidos de serviço"
          columns={columns}
          rows={r.items}
          rowKey={(row) => row.id}
          empty={<EmptyState icon="inbox" title={filter === "" ? "Ainda sem pedidos" : "Nenhum pedido neste estado"} />}
        />
      </PanelCard>
    </div>
  );
}
