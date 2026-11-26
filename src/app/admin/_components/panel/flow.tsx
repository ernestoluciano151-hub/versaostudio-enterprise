// Fluxo entre painéis (ADR-037, Fase 8): «Proposta ganha → Passar para Produção» no painel do Comercial, «Prontos a
// facturar» no do Gestor financeiro, e o Mapa de Fluxo do Titular e do Administrador (sem valores). Componentes de
// servidor; os formulários são server actions e o filtro do mapa é um GET: tudo funciona sem JavaScript.
import Link from "next/link";
import type { FlowMap, FlowStageView, ReadyToInvoiceRow, WonLead } from "@/application/panels/flow";
import type { StaffRole } from "@/domain/identity/permissions";
import { FLOW_PATH, panelPath } from "@/domain/panels/access";
import { FLOW_STEPS, FLOW_STEP_PANELS, type FlowRole, PROJECT_STATUS_LABEL, PROJECT_TYPES, PROJECT_TYPE_LABEL, STAGE_CAUSE_LABEL } from "@/domain/panels/flow";
import type { FormState } from "../../_lib/form";
import { ActionForm } from "../action-form";
import { Submit } from "../submit";
import { ROLE_LABELS } from "../ui";
import { Icon } from "./Icon";
import { control, smallButton } from "./member";
import { DataTable, EmptyState, PanelCard, SectionLabel, StatusPill } from "./primitives";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

const LUANDA = "Africa/Luanda";
const shortDate = (d: Date) => new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: LUANDA }).format(d);
const dateTime = (d: Date) => new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: LUANDA }).format(d);
const isoDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: LUANDA }).format(d);
const fieldLabel = "flex flex-col gap-1 text-body-sm text-on-surface-variant";
const linkClass = "inline-flex min-h-11 items-center gap-1 text-label-ui text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

// ── Comercial: «Proposta ganha → Passar para Produção» ────────────────────────────────────────

export function PassToProduction({ leads, action, now, vista }: { leads: readonly WonLead[]; action: Action; now: Date; vista: string }) {
  return (
    <PanelCard
      title="Proposta ganha → Passar para Produção"
      description="Os seus negócios ganhos que ainda não estão em produção. Ao passar, nasce o projecto em Briefing e o Produtor e o Titular são avisados."
    >
      {leads.length === 0 ? (
        <EmptyState icon="flow" title="Nenhum negócio ganho por passar" description="Quando marcar um negócio como Ganho, aparece aqui para o passar à produção." />
      ) : (
        <ul className="flex flex-col gap-3">
          {leads.map((l) => (
            <li key={l.id}>
              <details className="rounded-xl border border-outline-variant/60 bg-surface-container/40 open:pb-4">
                <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 p-3">
                  <Icon name="trendUp" className="size-5 text-success" />
                  <span className="min-w-48 flex-1">
                    <span className="block truncate text-label-ui text-on-surface">{l.name}</span>
                    <span className="block text-xs text-on-surface-variant">
                      {[l.company, l.client ? `Cliente: ${l.client}` : null, l.closedAt ? `Ganho a ${shortDate(l.closedAt)}` : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <StatusPill tone="success">Ganho</StatusPill>
                  <span className={smallButton}>Passar para Produção</span>
                </summary>
                <ActionForm action={action} className="grid gap-3 px-3 md:grid-cols-2">
                  <input type="hidden" name="vista" value={vista} />
                  <input type="hidden" name="leadId" value={l.id} />
                  <label className={fieldLabel}>
                    Nome do projecto
                    <input name="name" required minLength={3} maxLength={120} defaultValue={l.company ?? l.name} className={control} />
                  </label>
                  <label className={fieldLabel}>
                    Tipo
                    <select name="type" required defaultValue="AUDIOVISUAL_PRODUCTION" className={control}>
                      {PROJECT_TYPES.map((t) => <option key={t} value={t}>{PROJECT_TYPE_LABEL[t]}</option>)}
                    </select>
                  </label>
                  <label className={fieldLabel}>
                    Prazo de entrega (opcional)
                    <input name="target" type="date" min={isoDay(now)} className={control} />
                  </label>
                  {!l.client && !l.hasEmail ? (
                    <label className={fieldLabel}>
                      E-mail do cliente (o pedido não tem)
                      <input name="email" type="email" required maxLength={254} autoComplete="off" className={control} />
                    </label>
                  ) : <input type="hidden" name="email" value="" />}
                  <p className="text-body-sm text-on-surface-variant md:col-span-2">
                    {l.client
                      ? `O projecto fica no cliente ${l.client}.`
                      : "O cliente cria-se com os dados do pedido (ou usa-se o que já existe com o mesmo e-mail)."}{" "}
                    O valor do contrato define-o o Gestor financeiro.
                  </p>
                  <div className="md:col-span-2"><Submit>Passar para Produção</Submit></div>
                </ActionForm>
              </details>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

// ── Financeiro: «Prontos a facturar» ──────────────────────────────────────────────────────────

export function ReadyToInvoice({ rows }: { rows: readonly ReadyToInvoiceRow[] }) {
  return (
    <PanelCard
      title="Prontos a facturar"
      description="Projectos em Entrega ainda sem factura. A emissão pelo VN INVOICE ainda não está ligada: emita pela via habitual."
    >
      <DataTable
        caption="Projectos prontos a facturar"
        rows={rows}
        rowKey={(r) => r.id}
        empty={<EmptyState icon="check" title="Nada por facturar" description="Quando o Produtor passar um projecto a Entrega, aparece aqui e recebe um aviso." />}
        columns={[
          { key: "project", header: "Projecto", primary: true, cell: (r) => <span className="flex flex-col"><span>{r.code} · {r.name}</span>{r.client ? <span className="text-xs text-on-surface-variant">{r.client}</span> : null}</span> },
          { key: "delivered", header: "Entregue", cell: (r) => (r.deliveredAt ? shortDate(r.deliveredAt) : "—") },
          { key: "vn", header: "VN INVOICE", cell: () => <StatusPill tone="neutral">Por ligar</StatusPill> },
        ]}
      />
    </PanelCard>
  );
}

// ── Mapa de Fluxo ─────────────────────────────────────────────────────────────────────────────

const STEP_COUNT: Record<FlowRole, { key: keyof FlowMap["counts"]; label: string }> = {
  SALES: { key: "wonToProduce", label: "ganhos por passar à produção" },
  PRODUCER: { key: "briefing", label: "projectos em Briefing" },
  CAPTURE: { key: "openShoots", label: "sessões e captações abertas" },
  EDITOR: { key: "openEdits", label: "edições abertas" },
  CONTENT_MANAGER: { key: "readyForContent", label: "peças prontas a agendar" },
  FINANCE_MANAGER: { key: "readyToInvoice", label: "prontos a facturar" },
};

const STEP_ROLES: Record<FlowRole, readonly StaffRole[]> = {
  SALES: ["SALES"], PRODUCER: ["PRODUCER"], CAPTURE: ["VIDEOGRAPHER", "PHOTOGRAPHER", "STAFF"], EDITOR: ["EDITOR"],
  CONTENT_MANAGER: ["CONTENT_MANAGER"], FINANCE_MANAGER: ["FINANCE_MANAGER"],
};

function names(people: FlowMap["people"], roles: readonly StaffRole[]): string {
  const all = roles.flatMap((r) => people[r] ?? []);
  if (all.length === 0) return "Ninguém com este papel";
  return all.length > 3 ? `${all.slice(0, 3).join(", ")} e mais ${all.length - 3}` : all.join(", ");
}

export function FlowMapView({ map }: { map: FlowMap }) {
  return (
    <div className="flex flex-col gap-6">
      <TrackedProject map={map} />
      <AdminLayer people={map.people} />
      <OwnerNode people={map.people} counts={map.counts} />
      <section aria-labelledby="fluxo-passos" className="flex flex-col gap-3">
        <SectionLabel>Fluxo entre papéis</SectionLabel>
        <h2 id="fluxo-passos" className="sr-only">Fluxo entre papéis</h2>
        <ol className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {FLOW_STEPS.map((step, i) => <FlowStepCard key={step.key} step={step} people={map.people} count={map.counts[STEP_COUNT[step.key].key]} next={FLOW_STEPS[i + 1]?.title ?? null} />)}
        </ol>
      </section>
      <Legend />
    </div>
  );
}

function TrackedProject({ map }: { map: FlowMap }) {
  const p = map.project;
  return (
    <PanelCard
      title={p ? `${p.code} · ${p.name}` : "Projecto em monitorização"}
      description={p ? [p.client, p.targetDate ? `Prazo ${shortDate(p.targetDate)}` : null].filter(Boolean).join(" · ") || undefined : undefined}
      action={map.projectOptions.length > 1 ? (
        <form method="get" action={FLOW_PATH} className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
          <label className={`${fieldLabel} min-w-0 flex-1 sm:w-64 sm:flex-none`}>
            Projecto em monitorização
            <select name="projecto" defaultValue={p?.id} className={control}>
              {map.projectOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <button type="submit" className={smallButton}>Ver</button>
        </form>
      ) : undefined}
    >
      {!p ? (
        <EmptyState icon="flow" title="Ainda não há projectos em produção" description="Quando o Comercial passar um negócio ganho à produção, o projecto aparece aqui, fase a fase." />
      ) : (
        <>
          {p.outsidePipeline ? (
            <p className="text-body-sm text-on-surface-variant">Este projecto está «{PROJECT_STATUS_LABEL[p.status]}»: fora das seis fases de produção.</p>
          ) : null}
          <ol aria-label="Fases do projecto" className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:grid-cols-6">
            {p.stages.map((s, i) => <StageCell key={s.status} stage={s} index={i} />)}
          </ol>
          <div className="flex flex-col gap-2">
            <SectionLabel>Histórico</SectionLabel>
            {p.transitions.length === 0 ? (
              <p className="text-body-sm text-on-surface-variant">Sem histórico: o projecto é anterior ao registo das fases.</p>
            ) : (
              <ol className="flex flex-col gap-1">
                {[...p.transitions].reverse().map((t, i) => (
                  <li key={i} className="flex flex-wrap items-baseline gap-x-2 border-l-2 border-outline-variant/60 py-1 pl-3 text-body-sm">
                    <span className="tabular-nums text-on-surface-variant">{dateTime(t.at)}</span>
                    <span className="text-on-surface">
                      {t.from ? `${PROJECT_STATUS_LABEL[t.from]} → ${PROJECT_STATUS_LABEL[t.to]}` : `Nasce em ${PROJECT_STATUS_LABEL[t.to]}`}
                    </span>
                    <span className="text-on-surface-variant">· {STAGE_CAUSE_LABEL[t.cause]} · {t.actor ?? "Sistema"}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </>
      )}
    </PanelCard>
  );
}

function StageCell({ stage, index }: { stage: FlowStageView; index: number }) {
  const box = stage.state === "current"
    ? "border-primary bg-surface-high ring-1 ring-primary"
    : stage.state === "done" ? "border-outline-variant/60 bg-surface-container/60" : "border-dashed border-outline-variant/60";
  return (
    <li aria-current={stage.state === "current" ? "step" : undefined} className={`flex min-w-0 flex-col gap-1 rounded-xl border p-3 ${box}`}>
      <span className="label-caps flex items-center justify-between gap-2 text-outline">
        Fase {index + 1}
        {stage.state === "done" ? <Icon name="check" className="size-4 text-success" /> : null}
      </span>
      <span className={`text-label-ui ${stage.state === "next" ? "text-on-surface-variant" : "text-on-surface"}`}>{stage.label}</span>
      <span className="text-xs text-on-surface-variant">
        {stage.state === "current" ? "Em curso" : stage.state === "done" ? "Feita" : "Por fazer"}
        {stage.enteredAt ? ` · ${shortDate(stage.enteredAt)}` : ""}
        {stage.by ? ` · ${stage.by}` : ""}
      </span>
    </li>
  );
}

function AdminLayer({ people }: { people: FlowMap["people"] }) {
  return (
    <section aria-label="Camada transversal: Administrador" className="flex flex-col gap-3 rounded-xl border border-dashed border-primary/50 bg-surface-low/60 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <SectionLabel>Camada transversal · {ROLE_LABELS.ADMIN}</SectionLabel>
        <p className="text-label-ui text-on-surface">{names(people, ["ADMIN"])}</p>
        <p className="text-body-sm text-on-surface-variant">Equipa e acessos, equipamento e requisições, calendário e auditoria. Supervisiona todos os painéis, sem valores financeiros.</p>
      </div>
      <Link href={panelPath("ADMIN")} className={linkClass}>Abrir painel do Administrador <Icon name="eye" className="size-4" /></Link>
    </section>
  );
}

function OwnerNode({ people, counts }: { people: FlowMap["people"]; counts: FlowMap["counts"] }) {
  return (
    <section aria-label="Nó central: Titular" className="flex flex-col gap-4 rounded-xl border border-primary/60 bg-surface-low/80 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <SectionLabel>Nó central · {ROLE_LABELS.OWNER}</SectionLabel>
        <p className="font-display text-headline-sm font-semibold text-on-surface">{names(people, ["OWNER"])}</p>
        <p className="text-body-sm text-on-surface-variant">Recebe o feed, os reportes e as aprovações de todos os painéis; decide propostas, orçamentos e entregáveis finais.</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:w-auto">
        <div className="rounded-xl bg-surface-container/60 p-3">
          <dt className="label-caps text-on-surface-variant">Projectos activos</dt>
          <dd className="font-display text-headline-md font-semibold tabular-nums text-on-surface">{counts.activeProjects}</dd>
        </div>
        <div className="rounded-xl bg-surface-container/60 p-3">
          <dt className="label-caps text-on-surface-variant">Aprovações por decidir</dt>
          <dd className="font-display text-headline-md font-semibold tabular-nums text-on-surface">{counts.pendingApprovals}</dd>
        </div>
      </dl>
      <Link href={panelPath("OWNER")} className={linkClass}>Abrir Centro de Comando <Icon name="home" className="size-4" /></Link>
    </section>
  );
}

function FlowStepCard({ step, people, count, next }: { step: (typeof FLOW_STEPS)[number]; people: FlowMap["people"]; count: number; next: string | null }) {
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <span className="label-caps text-primary">{step.number} · {step.title}</span>
          <span className="truncate text-label-ui text-on-surface">{names(people, STEP_ROLES[step.key])}</span>
        </div>
        <StatusPill tone={step.automatic ? "accent" : "neutral"}>{step.automatic ? "Automático" : "Notificação"}</StatusPill>
      </div>
      <p className="flex items-baseline gap-2">
        <span className="font-display text-headline-md font-semibold tabular-nums text-on-surface">{count}</span>
        <span className="text-body-sm text-on-surface-variant">{STEP_COUNT[step.key].label}</span>
      </p>
      <dl className="flex flex-col gap-2 text-body-sm">
        <div><dt className="label-caps text-outline">Recebe</dt><dd className="text-on-surface-variant">{step.input}</dd></div>
        <div><dt className="label-caps text-outline">Faz</dt><dd className="text-on-surface-variant">{step.action}</dd></div>
        <div><dt className="label-caps text-outline">Entrega</dt><dd className="text-on-surface">{step.handoff}</dd></div>
      </dl>
      <div className="mt-auto flex flex-wrap items-center gap-x-4">
        {FLOW_STEP_PANELS[step.key].map((role) => (
          <Link key={role} href={panelPath(role)} className={linkClass}>
            Abrir painel{FLOW_STEP_PANELS[step.key].length > 1 ? ` · ${ROLE_LABELS[role]}` : ""}
          </Link>
        ))}
      </div>
      {next ? <p className="flex items-center gap-1 text-xs text-outline"><span aria-hidden="true">↓</span> Passa a: {next}</p> : null}
    </li>
  );
}

function Legend() {
  const items = [
    { line: "border-t-2 border-primary", title: "Passagem automática", text: "O sistema muda a fase ou cria o projecto e regista-o no histórico." },
    { line: "border-t-2 border-dashed border-primary", title: "Notificação", text: "Quem recebe o trabalho é avisado no seu painel." },
    { line: "border-t-2 border-dotted border-outline", title: "Supervisão", text: "Titular e Administrador abrem qualquer painel, só de leitura; o Administrador sem valores." },
  ];
  return (
    <PanelCard title="Legenda">
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {items.map((it) => (
          <li key={it.title} className="flex flex-col gap-1">
            <span aria-hidden="true" className={`block w-12 ${it.line}`} />
            <span className="text-label-ui text-on-surface">{it.title}</span>
            <span className="text-body-sm text-on-surface-variant">{it.text}</span>
          </li>
        ))}
      </ul>
    </PanelCard>
  );
}
