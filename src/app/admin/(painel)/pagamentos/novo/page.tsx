import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { forbidden } from "next/navigation";
import { newRequestTargets } from "@/application/billing/payment-requests";
import { paymentsDeps } from "@/infra/payments/container";
import { EmptyState, PanelCard } from "../../../_components/panel/primitives";
import { requireStaff } from "../../../_lib/guard";
import { NewRequestForm } from "./new-request-form";

export const metadata: Metadata = { title: "Novo pedido de pagamento" };

// Novo pedido (ADR-046 D2): primeiro o cliente (um formulário GET, funciona sem JavaScript), depois o projecto, a
// descrição e o montante. A chave de idempotência nasce aqui, uma por abertura da página.

const control = "min-h-11 w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-2.5 text-on-surface focus:border-primary";

export default async function NewPaymentRequestPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { actor } = await requireStaff();
  const deps = paymentsDeps();
  const back = <Link href="/admin/pagamentos" className="inline-flex min-h-11 items-center self-start text-body-sm text-primary underline underline-offset-4">← Pagamentos</Link>;
  if (deps === null) {
    return (
      <>
        {back}
        <EmptyState icon="wallet" title="Pagamentos desligados" description="Neste ambiente não há gateway de pagamentos configurado." />
      </>
    );
  }
  const raw = (await searchParams).cliente;
  const r = await newRequestTargets(deps, actor, typeof raw === "string" ? raw : "");
  if (!r.ok) forbidden();
  const client = r.targets.clients.find((c) => c.id === r.clientId) ?? null;

  return (
    <>
      <div className="flex flex-col gap-1">
        {back}
        <h1 className="font-display text-headline-md font-bold text-on-surface">Novo pedido de pagamento</h1>
        <p className="text-body-sm text-on-surface-variant">
          O cliente recebe a entidade, a referência e um link para pagar no Multicaixa Express, num ATM ou no banco.
          {r.canTakeManualPayment ? " Se já pagou ao balcão, em cash ou no TPA, escolha essa forma: o pedido fica logo pago." : ""}
        </p>
      </div>

      <PanelCard title="1. Cliente">
        {r.targets.clients.length === 0 ? (
          <EmptyState icon="building" title="Ainda não há clientes" action={<Link href="/admin/clientes" className="text-primary underline underline-offset-4">Criar um cliente</Link>} />
        ) : (
          <form method="get" className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex flex-1 flex-col gap-1.5">
              <span className="text-label-ui text-on-surface">Cliente</span>
              <select name="cliente" required defaultValue={r.clientId ?? ""} className={control}>
                <option value="" disabled>Escolha o cliente</option>
                {r.targets.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <button type="submit" className="min-h-11 rounded-full border border-primary/50 px-5 text-sm font-semibold text-primary hover:bg-primary/10">
              {client ? "Mudar de cliente" : "Continuar"}
            </button>
          </form>
        )}
      </PanelCard>

      {client ? (
        <PanelCard title={`2. Pedido para ${client.name}`}>
          <NewRequestForm
            clientId={client.id} clientName={client.name} projects={r.targets.projects} idempotencyKey={randomUUID()}
            canTakeManualPayment={r.canTakeManualPayment}
          />
        </PanelCard>
      ) : null}
    </>
  );
}
