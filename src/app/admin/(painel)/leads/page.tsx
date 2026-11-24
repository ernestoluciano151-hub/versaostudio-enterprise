import type { Metadata } from "next";
import { listLeads } from "@/application/leads/list-leads";
import { leadReader } from "@/infra/leads/container";
import { Alert, formatDate } from "../../_components/ui";
import { requireStaff } from "../../_lib/guard";

export const metadata: Metadata = { title: "Pedidos de orçamento" };

// Pedidos de orçamento do site (SP-3, ADR-032). Só leitura nesta entrega; quem autoriza é o caso de uso
// (lead:read: OWNER, ADMIN, SALES e CONTENT_MANAGER, rbac.md).
const STATUS: Record<string, string> = {
  NEW: "Novo", CONTACTED: "Contactado", QUALIFIED: "Qualificado", PROPOSAL_SENT: "Proposta enviada", WON: "Ganho", LOST: "Perdido",
};

export default async function LeadsPage() {
  const { actor } = await requireStaff();
  const r = await listLeads(leadReader(), actor);
  if (!r.ok) return <Alert kind="error">Não tem permissão para ver os pedidos de orçamento.</Alert>;
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-3xl font-bold text-cream">Pedidos de orçamento</h1>
        <p className="text-sm text-on-surface-variant">Os que chegaram pelo formulário do site, os mais recentes primeiro (até 100).</p>
      </div>
      {r.rows.length === 0 ? <Alert kind="info">Ainda não chegou nenhum pedido pelo site.</Alert> : null}
      <ul className="flex flex-col gap-4">
        {r.rows.map((l) => (
          <li key={l.id} className="glass flex flex-col gap-3 p-5 sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-xl font-bold text-cream">{l.name}</h2>
              <span className="text-sm text-on-surface-variant">{formatDate(l.createdAt)} · {STATUS[l.status] ?? l.status}</span>
            </div>
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              {l.serviceInterest ? <div><dt className="inline text-on-surface-variant">Serviço: </dt><dd className="inline text-cream">{l.serviceInterest}</dd></div> : null}
              {l.phone ? <div><dt className="inline text-on-surface-variant">Telefone: </dt><dd className="inline"><a href={`tel:${l.phone.replace(/[^\d+]/g, "")}`} className="text-gold-light underline">{l.phone}</a></dd></div> : null}
              {l.email ? <div><dt className="inline text-on-surface-variant">E-mail: </dt><dd className="inline"><a href={`mailto:${l.email}`} className="break-all text-gold-light underline">{l.email}</a></dd></div> : null}
              {l.company ? <div><dt className="inline text-on-surface-variant">Empresa: </dt><dd className="inline text-cream">{l.company}</dd></div> : null}
              {l.utmSource || l.referrer ? <div><dt className="inline text-on-surface-variant">Origem: </dt><dd className="inline break-all text-cream">{[l.utmSource, l.utmCampaign, l.referrer].filter(Boolean).join(" · ")}</dd></div> : null}
              {l.landingPage ? <div><dt className="inline text-on-surface-variant">Entrou por: </dt><dd className="inline break-all text-cream">{l.landingPage}</dd></div> : null}
            </dl>
            {l.message ? <p className="whitespace-pre-wrap text-on-surface">{l.message}</p> : null}
          </li>
        ))}
      </ul>
    </>
  );
}
