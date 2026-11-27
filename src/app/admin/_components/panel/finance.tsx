// Painel do Gestor financeiro (ADR-036 N2 e N3): indicadores do mês, fluxo de caixa previsto a 90 dias, facturas, contas a
// pagar, despesas por aprovar e rentabilidade. Componentes de servidor; os formulários são server actions e funcionam sem
// JavaScript. Os valores só chegam aqui depois de o caso de uso confirmar `finance:amounts` com âmbito «all».
import type { Amount, Option } from "@/application/panels/business-common";
import type { FinanceOverview, InvoiceRow, PayableRow } from "@/application/panels/finance";
import { formatMinor } from "@/domain/delivery/deliverable-admin";
import {
  type CashWeek, INVOICE_STATUS_LABEL, INVOICE_TYPE_LABEL, MANUAL_PAYABLE_KINDS, PAYABLE_KIND_LABEL, PAYABLE_LIMITS, PAYABLE_STATUS_LABEL, type ProfitRow,
  invoiceIsOverdue, profit,
} from "@/domain/panels/business";
import type { FormState } from "../../_lib/form";
import { compactNumber, percentOf, ticks } from "../../_lib/chart";
import { ActionForm } from "../action-form";
import { Submit } from "../submit";
import { Icon } from "./Icon";
import { control, smallButton } from "./member";
import { DataTable, EmptyState, KpiCard, PanelCard, StatusPill, type Tone } from "./primitives";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

const LUANDA = "Africa/Luanda";
/** Datas sem hora (DATE, 00:00 UTC): formatam-se em UTC para não recuarem um dia. */
const dateOnly = (d: Date) => new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(d);
const shortDate = (d: Date) => new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: LUANDA }).format(d);
const dayMonth = (d: Date) => new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", timeZone: LUANDA }).format(d);
const fieldLabel = "flex flex-col gap-1 text-body-sm text-on-surface-variant";
const Back = ({ vista }: { vista: string }) => <input type="hidden" name="vista" value={vista} />;

/** O valor em AOA em destaque e as outras moedas numa nota (nunca somadas). */
function money(rows: readonly Amount[]) {
  const aoa = rows.find((r) => r.currency === "AOA")?.amountMinor ?? 0n;
  const others = rows.filter((r) => r.currency !== "AOA" && r.amountMinor !== 0n).map((r) => formatMinor(r.amountMinor, r.currency)).join(" · ");
  return { main: formatMinor(aoa, "AOA"), others };
}
const withOthers = (hint: string, others: string) => (others ? `${hint} Noutras moedas: ${others}.` : hint);

// ── Indicadores ───────────────────────────────────────────────────────────────────────────────

export function FinanceKpis({ kpis }: { kpis: FinanceOverview["kpis"] }) {
  const received = money(kpis.received);
  const receivable = money(kpis.receivable);
  const overdue = money(kpis.overdue);
  const expenses = money(kpis.expenses);
  return (
    <section aria-label="Indicadores financeiros" className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3">
      <KpiCard label="Recebido no mês" value={received.main} icon="wallet" hint={withOthers("Pagamentos confirmados, menos reembolsos.", received.others)} />
      <KpiCard label="A receber" value={receivable.main} icon="inbox" hint={withOthers("Facturas emitidas dentro do prazo.", receivable.others)} />
      <KpiCard label="Vencido" value={overdue.main} icon="alert" hint={withOthers("Facturas com o prazo passado e valor em dívida.", overdue.others)} />
      <KpiCard label="Despesas do mês" value={expenses.main} icon="package" hint={withOthers("Despesas da equipa aprovadas e contas pagas.", expenses.others)} />
      <KpiCard
        label="Saldo previsto a 90 dias" value={formatMinor(kpis.projectedBalanceMinor, "AOA")} icon="chart"
        hint="A receber menos contas por pagar nos próximos 90 dias, em AOA. Não é o saldo bancário."
      />
    </section>
  );
}

// ── Fluxo de caixa previsto ───────────────────────────────────────────────────────────────────

const kz = (minor: bigint) => Number(minor / 100n);
const kzLabel = (v: number) => `${compactNumber(v)} Kz`;
const SERIES = [
  { key: "in" as const, label: "Entradas previstas", swatch: "bg-primary-container" },
  { key: "out" as const, label: "Saídas previstas", swatch: "bg-chart-cool" },
];

/**
 * 13 semanas a partir de hoje: barras horizontais agrupadas (entradas e saídas no mesmo eixo, em Kz) e o saldo da semana
 * em texto. O vencido conta na primeira semana. A tabela tem os valores exactos.
 */
export function CashFlowChart({ weeks, otherCurrencies }: { weeks: readonly CashWeek[]; otherCurrencies: readonly string[] }) {
  const data = weeks.map((w) => ({ label: `${dayMonth(w.start)}–${dayMonth(new Date(w.end.getTime() - 1))}`, in: kz(w.inflowMinor), out: kz(w.outflowMinor), net: kz(w.inflowMinor - w.outflowMinor), w }));
  const empty = data.every((d) => d.in === 0 && d.out === 0);
  const marks = ticks(Math.max(1, ...data.map((d) => Math.max(d.in, d.out))));
  const top = marks[marks.length - 1]!;
  return (
    <figure className="flex min-w-0 flex-col gap-4 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4 sm:p-5">
      <figcaption className="flex flex-col gap-1">
        <span className="font-display text-headline-sm font-semibold text-on-surface">Fluxo de caixa previsto: 90 dias</span>
        <span className="text-body-sm text-on-surface-variant">
          Por semana, em AOA. Entradas: facturas por receber pelo vencimento (as vencidas contam já na primeira semana). Saídas: contas a pagar abertas.
          {otherCurrencies.length ? ` Ficam de fora os valores em ${otherCurrencies.join(", ")}.` : ""}
        </span>
      </figcaption>
      {empty ? (
        <EmptyState icon="chart" title="Sem entradas nem saídas previstas nos próximos 90 dias" description="Aparecem aqui as facturas por receber e as contas a pagar registadas." />
      ) : (
        <>
          <ul aria-label="Legenda" className="flex flex-wrap gap-4 text-body-sm text-on-surface-variant">
            {SERIES.map((s) => <li key={s.key} className="flex items-center gap-2"><span aria-hidden="true" className={`size-3 rounded-sm ${s.swatch}`} />{s.label}</li>)}
          </ul>
          <ul aria-hidden="true" className="flex flex-col gap-3">
            {data.map((d) => (
              <li key={d.label} className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[7.5rem_1fr] sm:gap-3">
                <span className="flex flex-wrap gap-x-3 whitespace-nowrap text-xs text-on-surface-variant sm:flex-col">
                  <span>{d.label}</span>
                  <span className={`tabular-nums ${d.net < 0 ? "text-danger" : "text-on-surface"}`}>saldo {d.net < 0 ? "−" : ""}{kzLabel(Math.abs(d.net))}</span>
                </span>
                <span className="flex flex-col gap-0.5">
                  {SERIES.map((s) => (
                    <span key={s.key} className="grid grid-cols-[1fr_auto] items-center gap-2" title={`${d.label} · ${s.label}: ${kzLabel(d[s.key])}`}>
                      <span className="h-3">
                        <span className={`block h-full rounded-r-[4px] ${s.swatch}`} style={{ width: `${percentOf(d[s.key], top)}%` }} />
                      </span>
                      <span className="w-20 text-right text-xs text-on-surface tabular-nums">{kzLabel(d[s.key])}</span>
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <details className="text-body-sm">
            <summary className="cursor-pointer text-on-surface-variant hover:text-on-surface">Ver os valores em tabela</summary>
            <div className="overflow-x-auto">
              <table className="mt-2 w-full border-collapse">
                <caption className="sr-only">Fluxo de caixa previsto, por semana</caption>
                <thead>
                  <tr className="border-b border-outline-variant/60 text-left text-on-surface-variant">
                    <th scope="col" className="py-1.5 font-semibold">Semana</th>
                    <th scope="col" className="py-1.5 text-right font-semibold">Entradas</th>
                    <th scope="col" className="py-1.5 text-right font-semibold">Saídas</th>
                    <th scope="col" className="py-1.5 text-right font-semibold">Saldo</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((d) => (
                    <tr key={d.label} className="border-b border-outline-variant/30 last:border-0">
                      <td className="py-1.5 pr-2 text-on-surface">{d.label}</td>
                      <td className="py-1.5 text-right text-on-surface tabular-nums">{formatMinor(d.w.inflowMinor, "AOA")}</td>
                      <td className="py-1.5 text-right text-on-surface tabular-nums">{formatMinor(d.w.outflowMinor, "AOA")}</td>
                      <td className="py-1.5 text-right text-on-surface tabular-nums">{formatMinor(d.w.inflowMinor - d.w.outflowMinor, "AOA")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </figure>
  );
}

/** O relatório vai como reporte (só o titular o lê); o feed da equipa regista só que houve um reporte. */
export function FinanceReportForm({ action }: { action: Action }) {
  return (
    <details className="group w-full rounded-xl border border-primary/40 bg-surface-low/80 open:p-4 sm:open:p-5">
      <summary className="btn-prestige inline-flex min-h-11 cursor-pointer list-none items-center gap-2 px-5 py-2.5 text-sm font-semibold group-open:mb-4">
        <Icon name="chart" className="size-4" /> Enviar relatório ao Titular
      </summary>
      <ActionForm action={action} className="flex flex-col gap-3">
        <p className="text-body-sm text-on-surface-variant">Leva os indicadores do mês e o fluxo a 90 dias tal como estão agora. Só o titular o lê.</p>
        <label className={fieldLabel}>
          Nota (opcional)
          <textarea name="note" rows={3} maxLength={1000} className={control} />
        </label>
        <div><Submit>Enviar ao Titular</Submit></div>
      </ActionForm>
    </details>
  );
}

// ── Facturas ──────────────────────────────────────────────────────────────────────────────────

function invoiceTone(row: InvoiceRow, now: Date): Tone {
  if (invoiceIsOverdue(row, now)) return "danger";
  if (row.status === "PAID") return "success";
  if (row.status === "VOID") return "neutral";
  if (row.status === "DRAFT") return "neutral";
  return "warning";
}

export function InvoiceList({ rows, now }: { rows: readonly InvoiceRow[]; now: Date }) {
  return (
    <PanelCard
      title="Facturas"
      description="As 100 mais recentes. A emissão continua em «Facturação»; aqui é para acompanhar o que falta receber."
      action={<StatusPill tone="neutral">VN INVOICE: por ligar</StatusPill>}
    >
      <p className="rounded-xl border border-dashed border-outline-variant px-3 py-2 text-body-sm text-on-surface-variant">
        A ligação ao VN INVOICE (facturação certificada) ainda não está feita. Quando estiver, cada factura mostra aqui o número certificado.
      </p>
      <DataTable
        caption="Facturas"
        rows={rows}
        rowKey={(r) => r.id}
        empty={<EmptyState icon="wallet" title="Ainda não há facturas" description="As facturas emitidas em «Facturação» aparecem aqui." />}
        columns={[
          { key: "n", header: "Factura", primary: true, cell: (r) => <span className="flex flex-col"><span>{r.number ?? "Rascunho"} · {INVOICE_TYPE_LABEL[r.type] ?? r.type}</span><span className="text-xs text-on-surface-variant">{[r.client, r.project].filter(Boolean).join(" · ")}</span></span> },
          { key: "status", header: "Estado", cell: (r) => <StatusPill tone={invoiceTone(r, now)}>{invoiceIsOverdue(r, now) ? "Vencida" : (INVOICE_STATUS_LABEL[r.status] ?? r.status)}</StatusPill> },
          { key: "issued", header: "Emitida", cell: (r) => (r.issuedAt ? shortDate(r.issuedAt) : "—") },
          { key: "due", header: "Vence", cell: (r) => (r.dueAt ? shortDate(r.dueAt) : "—") },
          { key: "total", header: "Total", align: "right", cell: (r) => formatMinor(r.totalMinor, r.currency) },
          { key: "open", header: "Em dívida", align: "right", cell: (r) => formatMinor(r.dueMinor, r.currency) },
          { key: "vn", header: "VN INVOICE", cell: (r) => r.vnInvoiceId ?? <span className="text-on-surface-variant">Por ligar</span> },
        ]}
      />
    </PanelCard>
  );
}

// ── Contas a pagar ────────────────────────────────────────────────────────────────────────────

export function Payables(props: { open: readonly PayableRow[]; recent: readonly PayableRow[]; projects: readonly Option[]; today: string; create: Action; settle: Action; vista: string }) {
  const { open, recent, projects, today, create, settle, vista } = props;
  const todayStart = new Date(`${today}T00:00:00Z`);
  const total = open.reduce((n, p) => (p.currency === "AOA" ? n + p.amountMinor : n), 0n);
  return (
    <>
      <PanelCard
        title="Contas a pagar"
        description="Fornecedores e freelancers registam-se aqui. Os salários chegam autorizados pelo titular, com o valor de cada membro: credite-os e marque-os como pagos. Tudo entra no fluxo de caixa pelo vencimento, fica no AuditLog e nunca no feed da equipa."
        action={<StatusPill tone={open.length ? "warning" : "success"}>{open.length ? `${open.length} por pagar · ${formatMinor(total, "AOA")}` : "Nada por pagar"}</StatusPill>}
      >
        <details className="rounded-xl border border-outline-variant/60 open:p-4">
          <summary className={`${smallButton} cursor-pointer list-none`}><Icon name="wallet" className="size-4" /> Nova conta a pagar</summary>
          <ActionForm action={create} className="mt-3 grid gap-3 md:grid-cols-2">
            <Back vista={vista} />
            <label className={fieldLabel}>
              Tipo
              <select name="kind" required className={control}>
                {MANUAL_PAYABLE_KINDS.map((k) => <option key={k} value={k}>{PAYABLE_KIND_LABEL[k]}</option>)}
              </select>
            </label>
            <label className={fieldLabel}>
              A quem se paga
              <input name="payee" required minLength={2} maxLength={PAYABLE_LIMITS.payee} autoComplete="off" className={control} />
            </label>
            <label className={fieldLabel}>
              Valor em Kz
              <input name="amount" required inputMode="decimal" autoComplete="off" placeholder="150 000" className={control} />
            </label>
            <label className={fieldLabel}>
              Vencimento
              <input type="date" name="dueOn" required defaultValue={today} className={control} />
            </label>
            {projects.length ? (
              <label className={fieldLabel}>
                Projecto (opcional)
                <select name="projectId" defaultValue="" className={control}>
                  <option value="">Sem projecto</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
            ) : null}
            <label className={`${fieldLabel} md:col-span-2`}>
              Descrição (opcional)
              <textarea name="description" rows={2} maxLength={PAYABLE_LIMITS.description} className={control} />
            </label>
            <div className="md:col-span-2"><Submit>Registar</Submit></div>
          </ActionForm>
        </details>
        <DataTable
          caption="Contas por pagar"
          rows={open}
          rowKey={(p) => p.id}
          empty={<EmptyState icon="check" title="Não há contas por pagar" description="Registe aqui o que a empresa tem de pagar, para entrar no fluxo de caixa." />}
          columns={[
            { key: "payee", header: "A quem", primary: true, cell: (p) => <span className="flex flex-col"><span>{p.payee}</span><span className="text-xs text-on-surface-variant">{[PAYABLE_KIND_LABEL[p.kind], p.project, p.description].filter(Boolean).join(" · ")}</span></span> },
            { key: "due", header: "Vence", cell: (p) => (p.dueOn < todayStart ? <StatusPill tone="danger">{`Venceu a ${dateOnly(p.dueOn)}`}</StatusPill> : dateOnly(p.dueOn)) },
            { key: "amount", header: "Valor", align: "right", cell: (p) => formatMinor(p.amountMinor, p.currency) },
            { key: "act", header: "Acção", cell: (p) => <SettleForm id={p.id} payee={p.payee} action={settle} vista={vista} /> },
          ]}
        />
      </PanelCard>
      <PanelCard title="Pagas e canceladas" description="As 30 mais recentes.">
        <DataTable
          caption="Contas pagas e canceladas"
          rows={recent}
          rowKey={(p) => p.id}
          empty={<EmptyState icon="inbox" title="Ainda nenhuma conta foi paga ou cancelada" />}
          columns={[
            { key: "payee", header: "A quem", primary: true, cell: (p) => <span className="flex flex-col"><span>{p.payee}</span><span className="text-xs text-on-surface-variant">{PAYABLE_KIND_LABEL[p.kind]}</span></span> },
            { key: "status", header: "Estado", cell: (p) => <StatusPill tone={p.status === "PAID" ? "success" : "neutral"}>{PAYABLE_STATUS_LABEL[p.status]}</StatusPill> },
            { key: "when", header: "Quando", cell: (p) => (p.paidAt ? shortDate(p.paidAt) : dateOnly(p.dueOn)) },
            { key: "amount", header: "Valor", align: "right", cell: (p) => formatMinor(p.amountMinor, p.currency) },
          ]}
        />
      </PanelCard>
    </>
  );
}

function SettleForm({ id, payee, action, vista }: { id: string; payee: string; action: Action; vista: string }) {
  return (
    <ActionForm action={action} className="flex flex-wrap gap-2 max-md:justify-end">
      <Back vista={vista} />
      <input type="hidden" name="payableId" value={id} />
      <button type="submit" name="to" value="PAID" aria-label={`Marcar como paga: ${payee}`} className="btn-prestige min-h-11 px-4 text-sm font-semibold">Paga</button>
      <button type="submit" name="to" value="CANCELLED" aria-label={`Cancelar: ${payee}`} className="min-h-11 rounded-full border border-danger/50 px-4 text-sm font-semibold text-danger hover:bg-danger/10">Cancelar</button>
    </ActionForm>
  );
}

// ── Rentabilidade ─────────────────────────────────────────────────────────────────────────────

function ProfitTable({ title, rows, labelHeader }: { title: string; rows: readonly ProfitRow[]; labelHeader: string }) {
  return (
    <PanelCard title={title} description="Últimos 12 meses. Resultado = facturado − despesas aprovadas − contas pagas. Sem salários lançados fora das contas a pagar.">
      <DataTable
        caption={title}
        rows={rows}
        rowKey={(r) => `${r.key}-${r.currency}`}
        empty={<EmptyState icon="chart" title="Ainda não há facturação nem custos nestes 12 meses" />}
        columns={[
          { key: "label", header: labelHeader, primary: true, cell: (r) => r.label },
          { key: "inv", header: "Facturado", align: "right", cell: (r) => formatMinor(r.invoicedMinor, r.currency) },
          { key: "cost", header: "Custos", align: "right", cell: (r) => formatMinor(r.expensesMinor + r.payablesMinor, r.currency) },
          { key: "res", header: "Resultado", align: "right", cell: (r) => { const p = profit(r); return <span className={p.resultMinor < 0n ? "text-danger" : ""}>{formatMinor(p.resultMinor, r.currency)}</span>; } },
          { key: "margin", header: "Margem", align: "right", cell: (r) => { const p = profit(r); return p.marginPct === null ? "—" : `${p.marginPct.toLocaleString("pt-AO")} %`; } },
        ]}
      />
    </PanelCard>
  );
}

export function Profitability({ projects, clients }: { projects: readonly ProfitRow[]; clients: readonly ProfitRow[] }) {
  return (
    <div className="grid gap-6 2xl:grid-cols-2">
      <ProfitTable title="Por projecto" rows={projects} labelHeader="Projecto" />
      <ProfitTable title="Por cliente" rows={clients} labelHeader="Cliente" />
    </div>
  );
}
