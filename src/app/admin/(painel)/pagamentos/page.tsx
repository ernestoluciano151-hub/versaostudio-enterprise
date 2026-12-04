import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { REQUEST_LIST_LIMIT, canBrowsePayments, canRequestPayments, listPaymentRequests } from "@/application/billing/payment-requests";
import type { PaymentRequestRow } from "@/application/billing/ports";
import { formatRequestAmount } from "@/domain/billing/payment-request";
import { paymentsDeps } from "@/infra/payments/container";
import { DataTable, EmptyState, LinkTabs, PanelCard, StatusPill, type Column } from "../../_components/panel/primitives";
import { formatDate } from "../../_components/ui";
import { requireStaff } from "../../_lib/guard";
import { REQUEST_STATUS, STATUS_FILTERS, currentFilter, filterHref } from "./labels";

export const metadata: Metadata = { title: "Pagamentos" };

// Pedidos de pagamento por referência (ADR-046). Ver: payment:read de âmbito total (titular e Financeiro e
// comercial). Criar, cancelar e gerar outra referência: payment:request. Quem protege são os casos de uso.

const columns: readonly Column<PaymentRequestRow>[] = [
  {
    key: "pedido", header: "Pedido", primary: true,
    cell: (r) => (
      <span className="flex min-w-0 flex-col">
        <Link href={`/admin/pagamentos/${encodeURIComponent(r.id)}`} className="break-words text-primary underline-offset-4 hover:underline">{r.description}</Link>
        <span className="text-body-sm text-on-surface-variant">{r.clientName}</span>
      </span>
    ),
  },
  { key: "projecto", header: "Projecto", cell: (r) => r.projectCode ?? "—" },
  { key: "montante", header: "Montante", align: "right", cell: (r) => <span className="tabular-nums">{formatRequestAmount(r.amountMinor, r.currency)}</span> },
  { key: "estado", header: "Estado", cell: (r) => <StatusPill tone={REQUEST_STATUS[r.status].tone}>{REQUEST_STATUS[r.status].label}</StatusPill> },
  { key: "data", header: "Criado", cell: (r) => <span className="tabular-nums">{formatDate(r.createdAt)}</span> },
];

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { actor } = await requireStaff();
  if (!canBrowsePayments(actor)) forbidden();
  const filter = currentFilter((await searchParams).estado);
  const deps = paymentsDeps();
  const creates = canRequestPayments(actor);

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-headline-md font-bold text-on-surface">Pagamentos</h1>
        <p className="text-body-sm text-on-surface-variant">Pedidos de pagamento por referência Multicaixa. Os mais recentes primeiro (até {REQUEST_LIST_LIMIT}).</p>
      </div>
      {creates && deps !== null ? <Link href="/admin/pagamentos/novo" className="btn-prestige inline-flex min-h-11 items-center px-5 text-sm font-semibold">Novo pedido</Link> : null}
    </div>
  );

  if (deps === null) {
    return (
      <>
        {header}
        <EmptyState icon="wallet" title="Pagamentos desligados" description="Neste ambiente não há gateway de pagamentos configurado. Em produção ligam-se com deploy/configure-payments.sh." />
      </>
    );
  }
  const r = await listPaymentRequests(deps, actor, { status: filter });
  if (!r.ok) forbidden();

  return (
    <>
      {header}
      <LinkTabs label="Filtrar por estado" current={filterHref(filter)} items={STATUS_FILTERS.map((f) => ({ href: filterHref(f.key), label: f.label }))} />
      <PanelCard title={STATUS_FILTERS.find((f) => f.key === filter)?.label ?? "Todos"}>
        <DataTable
          caption="Pedidos de pagamento"
          columns={columns}
          rows={r.rows}
          rowKey={(row) => row.id}
          empty={
            <EmptyState
              icon="wallet"
              title={filter === "" ? "Ainda não há pedidos de pagamento" : "Nenhum pedido neste estado"}
              description={filter === "" && creates ? "Crie um pedido para dar ao cliente a entidade, a referência e o link de pagamento." : undefined}
            />
          }
        />
      </PanelCard>
    </>
  );
}
