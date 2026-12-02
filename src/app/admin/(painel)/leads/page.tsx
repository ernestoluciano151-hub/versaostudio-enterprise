import type { Metadata } from "next";
import Link from "next/link";
import { deletionMode } from "@/application/governance/deletions";
import { listLeads } from "@/application/leads/list-leads";
import { BACKOFFICE_SERVICES, PRIVACY_PATH, budgetLabel } from "@/domain/content/quote";
import { luandaDay } from "@/domain/governance/deletion";
import { scopeOf } from "@/domain/identity/authorization";
import { MANUAL_LEAD_CHANNELS, manualChannelLabel } from "@/domain/leads/manual-lead";
import { deletionDeps } from "@/infra/governance/container";
import { leadReader } from "@/infra/leads/container";
import { ActionForm, KeptField } from "../../_components/action-form";
import { DeletionReasonFields } from "../../_components/deletion-reason";
import { PendingDeletion } from "../../_components/pending-deletion";
import { Submit } from "../../_components/submit";
import { Alert, Section, formatDate } from "../../_components/ui";
import { requireStaff } from "../../_lib/guard";
import { createLeadAction, deleteLeadAction } from "./actions";
import { doneNotice } from "./done-notice";

export const metadata: Metadata = { title: "Pedidos de orçamento" };

// Pedidos de orçamento (SP-3, ADR-032; ADR-033). Os do site e os registados aqui. Registar: lead:create.
// Eliminar: o OWNER elimina; quem tem lead:delete sem deletion:approve pede. Quem autoriza é o caso de uso.
const STATUS: Record<string, string> = {
  NEW: "Novo", CONTACTED: "Contactado", QUALIFIED: "Qualificado", PROPOSAL_SENT: "Proposta enviada", NEGOTIATION: "Em negociação", WON: "Ganho", LOST: "Perdido",
};

const control = "min-h-11 rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream focus:border-gold";

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { actor } = await requireStaff();
  const sp = await searchParams;
  const r = await listLeads(leadReader(), actor);
  if (!r.ok) return <Alert kind="error">Não tem permissão para ver os pedidos de orçamento.</Alert>;
  const canCreate = scopeOf(actor, "lead:create") !== null;
  const deleteAs = deletionMode(actor, "LEAD");
  const now = new Date();
  const today = luandaDay(now);
  const pending = deleteAs ? await deletionDeps().deletions.pendingFor(actor, "LEAD", r.rows.map((l) => l.id), now) : new Map();
  const notice = doneNotice(sp.feito);
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-3xl font-bold text-cream">Pedidos de orçamento</h1>
        <p className="text-sm text-on-surface-variant">Os que chegaram pelo site e os registados aqui, os mais recentes primeiro (até 100).</p>
      </div>
      {notice ? <Alert kind="success">{notice}</Alert> : null}

      {canCreate ? (
        <details className="glass p-5 sm:p-6">
          <summary className="min-h-11 cursor-pointer font-display text-xl font-semibold text-cream">Novo pedido</summary>
          <p className="mt-2 text-sm text-on-surface-variant">Para quem chega ao estúdio, liga ou escreve. Fica na lista como os do site, com a origem e consigo como responsável.</p>
          <ActionForm action={createLeadAction} className="mt-4 flex flex-col gap-4">
            <KeptField label="Nome" name="name" required maxLength={120} autoComplete="off" />
            <div className="grid gap-4 sm:grid-cols-2">
              <KeptField label="Telefone" name="phone" type="tel" maxLength={20} autoComplete="off" hint="Com indicativo, por exemplo +244 923 000 000." />
              <KeptField label="E-mail" name="email" type="email" maxLength={200} autoComplete="off" hint="O telefone ou o e-mail: pelo menos um." />
            </div>
            <KeptField label="Empresa (opcional)" name="company" maxLength={120} autoComplete="off" />
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-sm font-semibold text-cream">Serviço</span>
                <select name="service" required defaultValue="" className={control}>
                  <option value="" disabled>Escolha o serviço</option>
                  {BACKOFFICE_SERVICES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </label>
              <KeptField label="Pacote (opcional)" name="package" maxLength={80} autoComplete="off" />
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Como chegou</span>
              <select name="channel" required defaultValue="" className={control}>
                <option value="" disabled>Escolha</option>
                {MANUAL_LEAD_CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Mensagem ou notas (opcional)</span>
              <textarea name="message" rows={4} maxLength={2000} className={control} />
            </label>
            <label className="flex items-start gap-3 text-sm text-cream">
              <input type="checkbox" name="informed" value="sim" required className="mt-1 size-5 accent-gold" />
              <span>
                A pessoa foi informada de como tratamos os dados (<Link href={PRIVACY_PATH} target="_blank" className="text-gold-light underline underline-offset-4">política de privacidade</Link>).
              </span>
            </label>
            <div><Submit>Registar o pedido</Submit></div>
          </ActionForm>
        </details>
      ) : null}

      {r.rows.length === 0 ? <Alert kind="info">Ainda não há pedidos de orçamento.</Alert> : null}
      <ul className="flex flex-col gap-4">
        {r.rows.map((l) => {
          const manual = manualChannelLabel(l.utmSource);
          const wait = pending.get(l.id);
          return (
            <li key={l.id} id={`lead-${l.id}`} className="glass flex flex-col gap-3 p-5 sm:p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-xl font-bold text-cream">{l.name}</h2>
                <span className="text-sm text-on-surface-variant">{formatDate(l.createdAt)} · {STATUS[l.status] ?? l.status}</span>
              </div>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {l.serviceInterest ? <div><dt className="inline text-on-surface-variant">Serviço: </dt><dd className="inline text-cream">{l.serviceInterest}</dd></div> : null}
                {l.phone ? <div><dt className="inline text-on-surface-variant">Telefone: </dt><dd className="inline"><a href={`tel:${l.phone.replace(/[^\d+]/g, "")}`} className="text-gold-light underline">{l.phone}</a></dd></div> : null}
                {l.email ? <div><dt className="inline text-on-surface-variant">E-mail: </dt><dd className="inline"><a href={`mailto:${l.email}`} className="break-all text-gold-light underline">{l.email}</a></dd></div> : null}
                {l.company ? <div><dt className="inline text-on-surface-variant">Empresa: </dt><dd className="inline text-cream">{l.company}</dd></div> : null}
                {l.taxId ? <div><dt className="inline text-on-surface-variant">NIF: </dt><dd className="inline text-cream">{l.taxId}</dd></div> : null}
                {budgetLabel(l.budgetRange) ? <div><dt className="inline text-on-surface-variant">Orçamento: </dt><dd className="inline text-cream">{budgetLabel(l.budgetRange)}</dd></div> : null}
                {manual ? (
                  <div><dt className="inline text-on-surface-variant">Origem: </dt><dd className="inline text-cream">Registado no backoffice · {manual}</dd></div>
                ) : l.utmSource || l.referrer ? (
                  <div><dt className="inline text-on-surface-variant">Origem: </dt><dd className="inline break-all text-cream">{[l.utmSource, l.utmCampaign, l.referrer].filter(Boolean).join(" · ")}</dd></div>
                ) : null}
                {l.landingPage ? <div><dt className="inline text-on-surface-variant">Entrou por: </dt><dd className="inline break-all text-cream">{l.landingPage}</dd></div> : null}
                {l.ownerName ? <div><dt className="inline text-on-surface-variant">Responsável: </dt><dd className="inline text-cream">{l.ownerName}</dd></div> : null}
              </dl>
              {l.message ? <p className="whitespace-pre-wrap text-on-surface">{l.message}</p> : null}
              {wait ? <PendingDeletion pending={wait} /> : deleteAs ? (
                <details className="rounded-xl border border-danger/30 p-4">
                  <summary className="min-h-11 cursor-pointer text-sm font-semibold text-danger">{deleteAs === "request" ? "Pedir a eliminação" : "Eliminar"}</summary>
                  <ActionForm action={deleteLeadAction} className="mt-3 flex flex-col gap-4">
                    <input type="hidden" name="leadId" value={l.id} />
                    <p className="text-sm text-on-surface-variant">Apaga o pedido e os contactos da pessoa da base. Não se desfaz. Fica só o registo de que foi eliminado, sem os dados.</p>
                    <KeptField label={`Para confirmar, escreva o nome: ${l.name}`} name="confirm" required maxLength={120} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                    <DeletionReasonFields target="LEAD" mode={deleteAs} today={today} />
                    <div><Submit variant="danger">{deleteAs === "request" ? "Pedir a eliminação" : "Eliminar o pedido"}</Submit></div>
                  </ActionForm>
                </details>
              ) : null}
            </li>
          );
        })}
      </ul>
      {deleteAs ? (
        <Section title="Autorizações" description="As eliminações pedidas e decididas ficam registadas.">
          <div><Link href="/admin/autorizacoes" className="text-sm text-gold-light underline underline-offset-4">Ver as autorizações</Link></div>
        </Section>
      ) : null}
    </>
  );
}
