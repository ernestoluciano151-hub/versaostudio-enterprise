import { listPortalInvoices, listPortalPayments } from "@/application/portal/read-portal";
import { EmptyState, PortalCard, SectionHeader } from "../../_components/primitives";
import { clientContext, clientOverview } from "../../_lib/portal";
import { InvoiceList, PaymentRequestList, money } from "../_components/blocks";
import { ContactHint } from "../_components/ContactHint";
import { PageTitle } from "../_components/PageTitle";

export const metadata = { title: { absolute: "Facturas · Área do Cliente" } };

export default async function InvoicesPage() {
  const { actor, clientName, deps, now } = await clientContext();
  const [invoices, payments, overview] = await Promise.all([listPortalInvoices(deps, actor, now), listPortalPayments(deps, actor, now), clientOverview()]);
  const open = overview.openInvoices;
  return (
    <div className="flex flex-col gap-8">
      <PageTitle
        company={clientName}
        title="Facturas"
        text="Todas as facturas emitidas para a sua empresa, com o estado, o PDF e a referência Multicaixa das que estão por pagar."
        aside={open.count > 0 ? (
          <p className="rounded-xl bg-surface-container/70 px-4 py-3 text-body-sm text-on-surface">
            Em aberto: <strong className="tabular-nums">{open.totals.map((t) => money(t.amountMinor, t.currency)).join(" · ")}</strong>
          </p>
        ) : undefined}
      />
      {payments.length > 0 ? (
        <section aria-labelledby="pedidos-pagamento" className="flex flex-col gap-4">
          <SectionHeader id="pedidos-pagamento" title="Pedidos de pagamento" />
          <PortalCard><PaymentRequestList payments={payments} /></PortalCard>
        </section>
      ) : null}
      <PortalCard>
        {invoices.length > 0 ? <InvoiceList invoices={invoices} /> : <EmptyState title="Sem facturas" text="As facturas emitidas para a sua empresa aparecem aqui." />}
      </PortalCard>
      <ContactHint topic="billing" />
    </div>
  );
}
