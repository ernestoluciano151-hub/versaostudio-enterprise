// Painel do Comercial (ADR-036 N5) e as metas do Centro de Comando (N4). O painel é pessoal: os negócios de que a pessoa
// é responsável, por etapa, com a mudança de etapa e o valor estimado; os pedidos sem responsável para «Assumir»; os
// follow-ups de hoje e atrasados; as propostas à espera do visto do titular. Componentes de servidor; formulários em
// server actions, sem JavaScript obrigatório.
import Link from "next/link";
import { ACTIVITY_TYPES, ACTIVITY_TYPE_LABEL, type FollowUpRow, type LeadCard, type SalesKpis, type SalesPipeline, type SellerTarget } from "@/application/panels/sales";
import { formatMinor } from "@/domain/delivery/deliverable-admin";
import { LEAD_STATUS_LABEL, type LeadStatus, formatBps, leadIsOpen, leadStageTargets, monthKey } from "@/domain/panels/business";
import { toLuandaLocal } from "@/domain/panels/production";
import type { FormState } from "../../_lib/form";
import { ActionForm } from "../action-form";
import { Submit } from "../submit";
import { Icon } from "./Icon";
import { control, dueLabel, smallButton } from "./member";
import { DataTable, EmptyState, KpiCard, PanelCard, ProgressBar, StatusPill, type Tone } from "./primitives";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

const LUANDA = "Africa/Luanda";
const shortDate = (d: Date) => new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: LUANDA }).format(d);
const monthLabel = (d: Date) => new Intl.DateTimeFormat("pt-AO", { month: "long", year: "numeric", timeZone: "UTC" }).format(d);
const fieldLabel = "flex flex-col gap-1 text-body-sm text-on-surface-variant";
const Back = ({ vista }: { vista: string }) => <input type="hidden" name="vista" value={vista} />;

const STAGE_TONE: Record<LeadStatus, Tone> = {
  NEW: "neutral", CONTACTED: "accent", QUALIFIED: "accent", PROPOSAL_SENT: "warning", NEGOTIATION: "warning", WON: "success", LOST: "danger",
};

const aoa = (rows: readonly { currency: string; amountMinor: bigint }[]) => formatMinor(rows.find((r) => r.currency === "AOA")?.amountMinor ?? 0n, "AOA");
const others = (rows: readonly { currency: string; amountMinor: bigint }[]) =>
  rows.filter((r) => r.currency !== "AOA" && r.amountMinor !== 0n).map((r) => formatMinor(r.amountMinor, r.currency)).join(" · ");

// ── Indicadores ───────────────────────────────────────────────────────────────────────────────

export function SalesKpiCards({ kpis, withValues }: { kpis: SalesKpis; withValues: boolean }) {
  const t = kpis.target;
  return (
    <section aria-label="Os meus indicadores" className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 2xl:grid-cols-4">
      {withValues ? (
        <KpiCard label="Em negociação" value={aoa(kpis.negotiated)} icon="inbox"
          hint={`Valor estimado dos negócios com proposta ou em negociação.${others(kpis.negotiated) ? ` Noutras moedas: ${others(kpis.negotiated)}.` : ""}`} />
      ) : null}
      {withValues ? (
        <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4">
          <p className="label-caps text-on-surface-variant">Meta do mês</p>
          <p className="font-display text-headline-md font-semibold text-on-surface tabular-nums">{aoa(kpis.wonThisMonth)}</p>
          {t ? (
            <>
              <ProgressBar label={`Ganho face à meta de ${formatMinor(t.targetMinor, t.currency)}`} value={t.pct ?? 0} tone={(t.pct ?? 0) >= 100 ? "success" : "accent"} />
              <p className="text-body-sm text-on-surface-variant">Ganho este mês, de {formatMinor(t.targetMinor, t.currency)}.</p>
            </>
          ) : (
            <p className="text-body-sm text-on-surface-variant">Ganho este mês. O titular ainda não definiu a sua meta.</p>
          )}
        </div>
      ) : null}
      <KpiCard label="Taxa de conversão" value={kpis.conversionPct === null ? "—" : `${kpis.conversionPct} %`} icon="chart"
        hint={kpis.closed90 ? `Ganhos sobre fechados (${kpis.closed90}) nos últimos 90 dias.` : "Ainda não fechou negócios nos últimos 90 dias."} />
      {withValues ? (
        <KpiCard label="Comissão estimada" value={kpis.commission ? formatMinor(kpis.commission.commissionMinor, "AOA") : "—"} icon="wallet"
          hint={kpis.commission
            ? `${formatBps(kpis.commission.bps)} de ${formatMinor(kpis.commission.baseMinor, "AOA")} recebidos este mês de clientes que converteu.`
            : "Aparece quando o titular definir a comissão do mês."} />
      ) : null}
    </section>
  );
}

// ── Pipeline ──────────────────────────────────────────────────────────────────────────────────

export interface SalesActions {
  readonly move: Action;
  readonly value: Action;
  readonly claim: Action;
}

export function SalesPipelineBoard({ pipeline, now, actions, vista }: { pipeline: SalesPipeline; now: Date; actions: SalesActions; vista: string }) {
  const open = pipeline.stages.filter((s) => leadIsOpen(s.status));
  const count = open.reduce((n, s) => n + s.leads.length, 0);
  return (
    <>
      <PanelCard
        title="O meu pipeline"
        description="Os negócios de que é responsável, por etapa. Mudar de etapa fica registado; «Ganho» e «Perdido» fecham o negócio com a data de hoje."
        action={<Link href="/admin/leads" className={smallButton}><Icon name="inbox" className="size-4" /> Todos os pedidos</Link>}
      >
        {count === 0 ? (
          <EmptyState icon="inbox" title="Não tem negócios em curso" description={pipeline.canClaim ? "Assuma um pedido sem responsável, abaixo, ou registe um em «Pedidos»." : "Quando lhe atribuírem um pedido, aparece aqui."} />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
            {open.map((s) => (
              <section key={s.status} aria-label={`${LEAD_STATUS_LABEL[s.status]}: ${s.leads.length}`} className="flex min-w-0 flex-col gap-2">
                <h3 className="flex items-center justify-between gap-2 text-label-ui text-on-surface">
                  {LEAD_STATUS_LABEL[s.status]}
                  <span className="rounded-full bg-surface-high px-2 text-xs tabular-nums text-on-surface-variant">{s.leads.length}</span>
                </h3>
                {s.leads.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-outline-variant px-3 py-4 text-center text-body-sm text-on-surface-variant">Vazio</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {s.leads.map((l) => <li key={l.id}><LeadCardView lead={l} now={now} withValues={pipeline.withValues} actions={actions} vista={vista} /></li>)}
                  </ul>
                )}
              </section>
            ))}
          </div>
        )}
      </PanelCard>
      <div className="grid gap-6 xl:grid-cols-2">
        {pipeline.unassigned ? (
          <PanelCard title="Pedidos sem responsável" description="Os mais recentes. Ao assumir, passa a ser o responsável e o pedido entra no seu pipeline.">
            <DataTable
              caption="Pedidos sem responsável"
              rows={pipeline.unassigned}
              rowKey={(l) => l.id}
              empty={<EmptyState icon="check" title="Todos os pedidos têm responsável" />}
              columns={[
                { key: "name", header: "Pedido", primary: true, cell: (l) => <span className="flex flex-col"><span>{l.name}</span>{l.company ? <span className="text-xs text-on-surface-variant">{l.company}</span> : null}</span> },
                { key: "stage", header: "Etapa", cell: (l) => <StatusPill tone={STAGE_TONE[l.status]}>{LEAD_STATUS_LABEL[l.status]}</StatusPill> },
                ...(pipeline.unassignedWithValues ? [{ key: "value", header: "Valor estimado", align: "right" as const, cell: (l: LeadCard) => (l.estimatedValueMinor === null ? "—" : formatMinor(l.estimatedValueMinor, l.currency)) }] : []),
                { key: "claim", header: "Acção", cell: (l) => (
                  <ActionForm action={actions.claim} className="flex max-md:justify-end">
                    <Back vista={vista} />
                    <input type="hidden" name="leadId" value={l.id} />
                    <button type="submit" aria-label={`Assumir ${l.name}`} className="btn-prestige min-h-11 px-4 text-sm font-semibold">Assumir</button>
                  </ActionForm>
                ) },
              ]}
            />
          </PanelCard>
        ) : null}
        <PanelCard title="Ganhos este mês" description="Fechados como ganhos desde o dia 1. Os que ainda não têm projecto aparecem em «Passar para Produção».">
          <DataTable
            caption="Negócios ganhos este mês"
            rows={pipeline.wonThisMonth}
            rowKey={(l) => l.id}
            empty={<EmptyState icon="trendUp" title="Ainda sem negócios ganhos este mês" />}
            columns={[
              { key: "name", header: "Negócio", primary: true, cell: (l) => <span className="flex flex-col"><span>{l.name}</span>{l.company ? <span className="text-xs text-on-surface-variant">{l.company}</span> : null}</span> },
              { key: "closed", header: "Fechado", cell: (l) => (l.closedAt ? shortDate(l.closedAt) : "—") },
              ...(pipeline.withValues ? [{ key: "value", header: "Valor", align: "right" as const, cell: (l: LeadCard) => (l.estimatedValueMinor === null ? "—" : formatMinor(l.estimatedValueMinor, l.currency)) }] : []),
            ]}
          />
        </PanelCard>
      </div>
    </>
  );
}

function LeadCardView({ lead, now, withValues, actions, vista }: { lead: LeadCard; now: Date; withValues: boolean; actions: SalesActions; vista: string }) {
  const targets = leadStageTargets(lead.status);
  const late = lead.nextFollowUpAt !== null && lead.nextFollowUpAt < now;
  return (
    <article className="flex flex-col gap-2 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
      <div className="flex flex-col">
        <h4 className="text-label-ui text-on-surface">{lead.name}</h4>
        {lead.company ? <p className="text-xs text-on-surface-variant">{lead.company}</p> : null}
      </div>
      {withValues ? <p className="text-body-sm font-semibold tabular-nums text-on-surface">{lead.estimatedValueMinor === null ? "Sem valor estimado" : formatMinor(lead.estimatedValueMinor, lead.currency)}</p> : null}
      <p className={`flex items-center gap-1 text-xs ${late ? "text-danger" : "text-on-surface-variant"}`}>
        <Icon name="clock" className="size-3.5" />
        {lead.nextFollowUpAt ? `${late ? "Follow-up atrasado: " : "Follow-up "}${dueLabel(lead.nextFollowUpAt, now)}` : "Sem follow-up marcado"}
      </p>
      <ActionForm action={actions.move} className="flex flex-col gap-2">
        <Back vista={vista} />
        <input type="hidden" name="leadId" value={lead.id} />
        <label className="flex flex-col gap-1 text-xs text-on-surface-variant">
          Mover para
          <select name="to" required defaultValue="" className={control}>
            <option value="" disabled>Escolha a etapa</option>
            {targets.map((s) => <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>)}
          </select>
        </label>
        <div><Submit variant="ghost">Mover</Submit></div>
      </ActionForm>
      {withValues ? (
        <details className="text-body-sm">
          <summary className="cursor-pointer text-on-surface-variant hover:text-on-surface">Valor estimado</summary>
          <ActionForm action={actions.value} className="mt-2 flex flex-col gap-2">
            <Back vista={vista} />
            <input type="hidden" name="leadId" value={lead.id} />
            <label className="flex flex-col gap-1 text-xs text-on-surface-variant">
              Em Kz (vazio = sem valor)
              <input name="amount" inputMode="decimal" autoComplete="off" placeholder="500 000" className={control} />
            </label>
            <div><Submit variant="ghost">Guardar</Submit></div>
          </ActionForm>
        </details>
      ) : null}
    </article>
  );
}

// ── Follow-ups ────────────────────────────────────────────────────────────────────────────────

export function FollowUps(props: {
  followUps: readonly FollowUpRow[]; leads: readonly LeadCard[]; pendingProposals: readonly { id: string; summary: string; createdAt: Date }[] | null;
  now: Date; actions: { add: Action; complete: Action }; vista: string;
}) {
  const { followUps, leads, pendingProposals, now, actions, vista } = props;
  const late = followUps.filter((f) => f.dueAt && f.dueAt < now).length;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <PanelCard
        title="Follow-ups de hoje"
        description="Os marcados para hoje e os atrasados. Concluir tira-o da lista."
        action={<StatusPill tone={late ? "danger" : followUps.length ? "warning" : "success"}>{late ? `${late} atrasados` : followUps.length ? `${followUps.length} para hoje` : "Em dia"}</StatusPill>}
      >
        {leads.length > 0 ? (
          <details className="rounded-xl border border-outline-variant/60 open:p-4">
            <summary className={`${smallButton} cursor-pointer list-none`}><Icon name="calendar" className="size-4" /> Marcar follow-up</summary>
            <ActionForm action={actions.add} className="mt-3 grid gap-3 md:grid-cols-2">
              <Back vista={vista} />
              <label className={fieldLabel}>
                Negócio
                <select name="leadId" required className={control}>
                  {leads.map((l) => <option key={l.id} value={l.id}>{l.name}{l.company ? ` (${l.company})` : ""}</option>)}
                </select>
              </label>
              <label className={fieldLabel}>
                Tipo
                <select name="type" required className={control}>
                  {ACTIVITY_TYPES.map((t) => <option key={t} value={t}>{ACTIVITY_TYPE_LABEL[t]}</option>)}
                </select>
              </label>
              <label className={fieldLabel}>
                Assunto
                <input name="subject" required minLength={3} maxLength={200} autoComplete="off" className={control} />
              </label>
              <label className={fieldLabel}>
                Quando
                <input type="datetime-local" name="dueAt" required min={toLuandaLocal(now).slice(0, 11) + "00:00"} className={control} />
              </label>
              <div className="md:col-span-2"><Submit>Marcar</Submit></div>
            </ActionForm>
          </details>
        ) : null}
        {followUps.length === 0 ? (
          <EmptyState icon="check" title="Nenhum follow-up para hoje" description={leads.length ? "Marque o próximo contacto de cada negócio para não o perder." : "Quando tiver negócios em curso, pode marcar aqui os contactos."} />
        ) : (
          <ul className="flex flex-col gap-2">
            {followUps.map((f) => {
              const isLate = f.dueAt !== null && f.dueAt < now;
              return (
                <li key={f.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="text-body-sm text-on-surface">{ACTIVITY_TYPE_LABEL[f.type]} · {f.subject}</p>
                    <p className="text-xs text-on-surface-variant">{[f.lead?.name, f.client].filter(Boolean).join(" · ") || "—"}</p>
                  </div>
                  {f.dueAt ? <StatusPill tone={isLate ? "danger" : "warning"}>{isLate ? `Atrasado: ${dueLabel(f.dueAt, now)}` : dueLabel(f.dueAt, now)}</StatusPill> : null}
                  <ActionForm action={actions.complete}>
                    <Back vista={vista} />
                    <input type="hidden" name="activityId" value={f.id} />
                    <button type="submit" aria-label={`Concluir: ${f.subject}`} className={smallButton}><Icon name="check" className="size-4" /> Concluir</button>
                  </ActionForm>
                </li>
              );
            })}
          </ul>
        )}
      </PanelCard>
      {pendingProposals ? (
        <PanelCard title="Propostas à espera do visto" description="Pediu a aprovação ao titular; ainda não decidiu.">
          {pendingProposals.length === 0 ? (
            <EmptyState icon="package" title="Nenhuma proposta à espera" />
          ) : (
            <ul className="flex flex-col gap-2">
              {pendingProposals.map((p) => (
                <li key={p.id} className="flex flex-col gap-1 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
                  <p className="text-body-sm text-on-surface">{p.summary}</p>
                  <p className="text-xs text-on-surface-variant">Pedido a {shortDate(p.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </PanelCard>
      ) : null}
    </div>
  );
}

// ── Metas (Centro de Comando) ─────────────────────────────────────────────────────────────────

/** Valores já guardados, como se escrevem no formulário (Kz inteiros; % com vírgula). Fora do JSX: o lint não avalia BigInt. */
function targetDefaults(t: SellerTarget["target"]): { target: string; commission: string } {
  if (!t) return { target: "", commission: "" };
  return { target: (t.targetMinor / 100n).toString(), commission: String(t.commissionBps / 100).replace(".", ",") };
}

export function SalesTargets({ month, sellers, current, hrefFor, action }: { month: Date; sellers: readonly SellerTarget[]; current: Date; hrefFor: (monthKey: string) => string; action: Action }) {
  const next = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1));
  const prev = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, 1));
  const editable = month >= current;
  return (
    <PanelCard
      title={`Metas comerciais: ${monthLabel(month)}`}
      description="Meta em Kz e comissão por comercial. A comissão calcula-se sobre o que foi recebido no mês dos clientes que cada um converteu. Fica no registo de auditoria e o comercial recebe um aviso."
      action={
        <nav aria-label="Mês" className="flex gap-2">
          <Link href={hrefFor(monthKey(prev))} className={smallButton}>Mês anterior</Link>
          <Link href={hrefFor(monthKey(next))} className={smallButton}>Mês seguinte</Link>
        </nav>
      }
    >
      {sellers.length === 0 ? (
        <EmptyState icon="users" title="Ainda não há comerciais activos" description="Convide membros com o papel Comercial em «Equipa»." />
      ) : (
        <ul className="flex flex-col gap-3">
          {sellers.map((s) => (
            <li key={s.userId} className="flex flex-col gap-3 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-label-ui text-on-surface">{s.name}</p>
                {s.target ? (
                  <StatusPill tone="success">{`${formatMinor(s.target.targetMinor, s.target.currency)} · ${formatBps(s.target.commissionBps)}`}</StatusPill>
                ) : (
                  <StatusPill tone="warning">Sem meta</StatusPill>
                )}
              </div>
              {s.target ? <p className="text-xs text-on-surface-variant">Definida por {s.target.setBy} a {shortDate(s.target.updatedAt)}.</p> : null}
              {editable ? (
                <ActionForm action={action} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                  <input type="hidden" name="userId" value={s.userId} />
                  <input type="hidden" name="month" value={monthKey(month)} />
                  <label className={fieldLabel}>
                    Meta em Kz
                    <input name="target" required inputMode="decimal" autoComplete="off" placeholder="2 000 000" defaultValue={targetDefaults(s.target).target} className={control} />
                  </label>
                  <label className={fieldLabel}>
                    Comissão em %
                    <input name="commission" required inputMode="decimal" autoComplete="off" placeholder="5" defaultValue={targetDefaults(s.target).commission} className={control} />
                  </label>
                  <div><Submit variant="ghost">Guardar</Submit></div>
                </ActionForm>
              ) : (
                <p className="text-body-sm text-on-surface-variant">Mês passado: as metas ficam como estavam.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}
