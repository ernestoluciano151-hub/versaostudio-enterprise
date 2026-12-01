import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { canCreateClients, listClients } from "@/application/clients/manage-clients";
import { CLIENT_LIST_LIMIT, CLIENT_TYPES, clientTypeLabel, luandaDate } from "@/domain/clients/clients";
import { clientsAdmin } from "@/infra/clients/container";
import { ActionForm, KeptField } from "../../_components/action-form";
import { Submit } from "../../_components/submit";
import { Alert } from "../../_components/ui";
import { requireStaff } from "../../_lib/guard";
import { createClientAction } from "./actions";

export const metadata: Metadata = { title: "Clientes" };

// Clientes e acesso à Área do Cliente (ADR-041). Ver: client:read de âmbito total. Criar: client:create (D4).
// Convidar e revogar fica na ficha de cada cliente.

const control = "min-h-11 rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream focus:border-gold";

function portalSummary(users: number, open: number): string {
  const parts = [];
  if (users > 0) parts.push(users === 1 ? "1 pessoa com acesso" : `${users} pessoas com acesso`);
  if (open > 0) parts.push(open === 1 ? "1 convite em aberto" : `${open} convites em aberto`);
  return parts.length > 0 ? parts.join(" · ") : "Sem acesso à Área do Cliente";
}

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { actor } = await requireStaff();
  const sp = await searchParams;
  const raw = typeof sp.q === "string" ? sp.q : "";
  const r = await listClients(clientsAdmin(), actor, raw);
  // Sem client:read de âmbito total: 403, como os painéis (a entrada do menu também não aparece).
  if (!r.ok) forbidden();

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-3xl font-bold text-cream">Clientes</h1>
        <p className="text-sm text-on-surface-variant">
          Abra um cliente para convidar pessoas para a Área do Cliente. {r.query ? "" : `Os mais recentes primeiro (até ${CLIENT_LIST_LIMIT}).`}
        </p>
      </div>

      <form method="get" role="search" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex flex-1 flex-col gap-1.5">
          <span className="text-sm font-semibold text-cream">Procurar</span>
          <input name="q" type="search" defaultValue={r.query} maxLength={80} placeholder="Nome, e-mail ou NIF" className={control} />
        </label>
        <button type="submit" className="min-h-11 rounded-full border border-gold/40 px-5 py-2.5 text-sm font-semibold text-gold-light hover:bg-gold/10">Procurar</button>
        {r.query ? <Link href="/admin/clientes" className="inline-flex min-h-11 items-center text-sm text-gold-light underline underline-offset-4">Ver todos</Link> : null}
      </form>

      {canCreateClients(actor) ? (
        <details className="glass p-5 sm:p-6">
          <summary className="min-h-11 cursor-pointer font-display text-xl font-semibold text-cream">Novo cliente</summary>
          <p className="mt-2 text-sm text-on-surface-variant">Depois de criado, abre-se a ficha para convidar as pessoas da empresa.</p>
          <ActionForm action={createClientAction} className="mt-4 flex flex-col gap-4">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Tipo</span>
              <select name="type" required defaultValue="COMPANY" className={control}>
                {CLIENT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </label>
            <KeptField label="Nome" name="name" required maxLength={120} autoComplete="off" hint="Como a equipa conhece o cliente." />
            <KeptField label="Nome legal (opcional)" name="legalName" maxLength={160} autoComplete="off" hint="O nome da empresa nas facturas. Não se usa para particulares." />
            <div className="grid gap-4 sm:grid-cols-2">
              <KeptField label="NIF (opcional)" name="taxId" maxLength={20} autoComplete="off" autoCapitalize="none" hint="Se ficar vazio, a pessoa pode indicá-lo ao activar o convite." />
              <KeptField label="E-mail" name="email" type="email" inputMode="email" required maxLength={254} autoComplete="off" autoCapitalize="none" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <KeptField label="Telefone (opcional)" name="phone" type="tel" maxLength={20} autoComplete="off" hint="Com indicativo, por exemplo +244 923 000 000." />
              <KeptField label="WhatsApp (opcional)" name="whatsapp" type="tel" maxLength={20} autoComplete="off" />
            </div>
            <div><Submit>Criar cliente</Submit></div>
          </ActionForm>
        </details>
      ) : null}

      {r.rows.length === 0 ? (
        <Alert kind="info">{r.query ? "Nenhum cliente corresponde à pesquisa." : "Ainda não há clientes."}</Alert>
      ) : (
        <ul className="flex flex-col gap-3">
          {r.rows.map((c) => (
            <li key={c.id}>
              <Link href={`/admin/clientes/${encodeURIComponent(c.id)}`} className="glass flex flex-col gap-1 p-4 hover:border-gold/50 sm:p-5">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-display text-lg font-bold text-cream">{c.name}</span>
                  <span className="text-xs text-on-surface-variant">{clientTypeLabel(c.type)} · desde {luandaDate(c.createdAt)}</span>
                </span>
                <span className="break-all text-sm text-on-surface-variant">{[c.email, c.taxId ? `NIF ${c.taxId}` : null].filter(Boolean).join(" · ")}</span>
                <span className="text-sm text-gold-light">{portalSummary(c.portalUsers, c.openInvitations)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
