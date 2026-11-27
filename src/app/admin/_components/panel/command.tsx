// Centro de Comando do Titular (ADR-034, Fase 5): indicadores, alertas, fila de aprovações, reportes por ler,
// pipeline, equipa ao vivo, feed, ranking e receita vs custos. Componentes de servidor; as decisões são server
// actions (funcionam sem JavaScript). Só se mostra o que o caso de uso devolveu: secção a null não aparece.
import Link from "next/link";
import type {
  Amount, CommandOverview, FeedItem, LiveMember, PendingApproval, PendingExpense, PerformanceView, UnreadReport,
} from "@/application/panels/command-center";
import type { StaffRole } from "@/domain/identity/permissions";
import type { Alert } from "@/domain/panels/command";
import { formatMinor } from "@/domain/delivery/deliverable-admin";
import { REPORT_KIND_LABEL, WORK_LIMITS } from "@/domain/panels/work";
import { panelPath } from "@/domain/panels/access";
import type { FormState } from "../../_lib/form";
import { compactNumber, percentOf, ticks } from "../../_lib/chart";
import { initials } from "../../_lib/initials";
import { ActionForm } from "../action-form";
import { Submit } from "../submit";
import { ROLE_LABELS } from "../ui";
import { Icon } from "./Icon";
import { control, dueLabel } from "./member";
import { DataTable, EmptyState, KpiCard, LinkTabs, PanelCard, ProgressBar, StatusPill, type TabItem } from "./primitives";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

const money = (rows: readonly Amount[] | null) => {
  const aoa = rows?.find((r) => r.currency === "AOA")?.amountMinor ?? 0n;
  const others = (rows ?? []).filter((r) => r.currency !== "AOA" && r.amountMinor !== 0n);
  return { main: formatMinor(aoa, "AOA"), others: others.map((r) => formatMinor(r.amountMinor, r.currency)).join(" · ") };
};

// ── Indicadores ───────────────────────────────────────────────────────────────────────────────

export function CommandKpis({ kpis }: { kpis: CommandOverview["kpis"] }) {
  const invoiced = kpis.invoiced ? money(kpis.invoiced) : null;
  return (
    <section aria-label="Indicadores do mês" className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3">
      {invoiced ? (
        <KpiCard label="Facturação do mês" value={invoiced.main} icon="wallet"
          hint={`Facturas emitidas menos notas de crédito.${invoiced.others ? ` Noutras moedas: ${invoiced.others}.` : ""}`} />
      ) : null}
      {kpis.openLeads !== null ? <KpiCard label="Pedidos em curso" value={String(kpis.openLeads)} icon="inbox" hint="Novos, contactados, qualificados ou com proposta." /> : null}
      {kpis.lateProjects !== null ? <KpiCard label="Projectos atrasados" value={String(kpis.lateProjects)} icon="clock" hint="Passaram da data prevista sem entrega." /> : null}
      {kpis.pendingProposals !== null ? <KpiCard label="Propostas pendentes" value={String(kpis.pendingProposals)} icon="package" hint="Enviadas, ainda válidas, sem resposta." /> : null}
      {kpis.teamDeadlines !== null ? (
        <KpiCard label="Prazos cumpridos" value={kpis.onTimePct === null ? "—" : `${kpis.onTimePct} %`} icon="check"
          hint={kpis.teamDeadlines.withDue ? `${kpis.teamDeadlines.onTime} de ${kpis.teamDeadlines.withDue} tarefas com prazo, este mês.` : "Ainda não há tarefas com prazo concluídas este mês."} />
      ) : null}
      {kpis.invoiced ? (
        <KpiCard label="Margem estimada" value={kpis.marginPct === null ? "—" : `${kpis.marginPct} %`} icon="chart"
          hint="Facturado menos despesas aprovadas da equipa, em AOA. Não inclui salários nem fornecedores." />
      ) : null}
    </section>
  );
}

export function AlertList({ alerts }: { alerts: readonly Alert[] }) {
  if (alerts.length === 0) return null;
  return (
    <section aria-label="Alertas operacionais" className="flex flex-col gap-2">
      {alerts.map((a) => {
        const body = (
          <>
            <Icon name="alert" className={`size-5 shrink-0 ${a.tone === "danger" ? "text-danger" : "text-warning"}`} />
            <span className="min-w-0 flex-1">{a.text}</span>
            <StatusPill tone={a.tone}>{a.tone === "danger" ? "Urgente" : "Atenção"}</StatusPill>
          </>
        );
        const cls = "flex min-h-11 items-center gap-3 rounded-xl border border-outline-variant/60 bg-surface-low/80 px-4 py-2 text-body-sm text-on-surface";
        return a.href ? (
          <Link key={a.key} href={a.href} className={`${cls} hover:bg-surface-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`}>{body}</Link>
        ) : (
          <div key={a.key} className={cls}>{body}</div>
        );
      })}
    </section>
  );
}

// ── Fila «Aguardam a minha aprovação» ─────────────────────────────────────────────────────────

const APPROVAL_KIND_LABEL: Record<PendingApproval["kind"], string> = { PROPOSAL: "Proposta", QUOTE: "Orçamento", FINAL_DELIVERABLE: "Entregável final" };
const EXPENSE_CATEGORY_LABEL: Record<string, string> = {
  TRANSPORT: "Transporte", EQUIPMENT: "Equipamento", MEALS: "Refeições", ACCOMMODATION: "Alojamento", SUPPLIES: "Material", SERVICES: "Serviços", OTHER: "Outra",
};
const day = (d: Date) => new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(d);

/** Aprovar ou rejeitar: a escolha é explícita (rádio), e rejeitar pede o motivo, que chega a quem pediu. */
function DecisionForm({ action, id, label }: { action: Action; id: string; label: string }) {
  return (
    <ActionForm action={action} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
        <legend className="sr-only">Decisão sobre {label}</legend>
        <label className="flex min-h-11 items-center gap-2 text-body-sm text-on-surface">
          <input type="radio" name="decision" value="approve" required className="size-4 accent-[var(--color-primary)]" /> Aprovar
        </label>
        <label className="flex min-h-11 items-center gap-2 text-body-sm text-on-surface">
          <input type="radio" name="decision" value="reject" className="size-4 accent-[var(--color-primary)]" /> Rejeitar
        </label>
      </fieldset>
      <label className="flex flex-col gap-1 text-body-sm text-on-surface-variant">
        Comentário (obrigatório para rejeitar)
        <textarea name="note" rows={2} maxLength={300} className={control} />
      </label>
      <div><Submit variant="ghost">Confirmar decisão</Submit></div>
    </ActionForm>
  );
}

export function ApprovalQueue(props: {
  approvals: readonly PendingApproval[] | null; expenses: readonly PendingExpense[] | null; actorId: string; now: Date;
  decideApproval: Action; decideExpense: Action;
}) {
  const { approvals, expenses, actorId, now, decideApproval, decideExpense } = props;
  if (!approvals && !expenses) return null;
  const total = (approvals?.length ?? 0) + (expenses?.length ?? 0);
  return (
    <PanelCard title="Aguardam a minha aprovação" description="Propostas, orçamentos, entregáveis finais e despesas da equipa." action={<StatusPill tone={total ? "warning" : "success"}>{total ? `${total} por decidir` : "Nada pendente"}</StatusPill>}>
      {total === 0 ? (
        <EmptyState icon="check" title="Nada à espera da sua decisão" description="Quando a equipa pedir uma aprovação ou submeter uma despesa, aparece aqui." />
      ) : (
        <ul className="flex flex-col gap-3">
          {approvals?.map((a) => (
            <li key={a.id} className="flex flex-col gap-3 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone="accent">{APPROVAL_KIND_LABEL[a.kind]}</StatusPill>
                <span className="text-body-sm text-on-surface-variant">de {a.requestedBy}, {dueLabel(a.createdAt, now)}</span>
              </div>
              <p className="text-body-md text-on-surface">{a.summary}</p>
              {a.target ? <p className="text-body-sm text-on-surface-variant">{a.target}</p> : null}
              {a.requestedById === actorId ? (
                <p className="text-body-sm text-on-surface-variant">Pedido seu: outro titular decide.</p>
              ) : (
                <DecisionForm action={decideApproval} id={a.id} label={a.summary} />
              )}
            </li>
          ))}
          {expenses?.map((e) => (
            <li key={e.id} className="flex flex-col gap-3 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone="accent">Despesa · {EXPENSE_CATEGORY_LABEL[e.category] ?? e.category}</StatusPill>
                <span className="text-body-sm text-on-surface-variant">de {e.submittedBy}, gasto a {day(e.spentOn)}</span>
              </div>
              <p className="text-body-md text-on-surface">{e.description}</p>
              <p className="text-body-sm text-on-surface-variant">
                {e.amount ? <span className="font-semibold text-on-surface tabular-nums">{formatMinor(e.amount.amountMinor, e.amount.currency)}</span> : null}
                {e.amount && e.project ? " · " : null}
                {e.project}
              </p>
              {e.submittedById === actorId ? (
                <p className="text-body-sm text-on-surface-variant">Despesa sua: outra pessoa com autorização decide.</p>
              ) : (
                <DecisionForm action={decideExpense} id={e.id} label={e.description} />
              )}
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

export function ReportsInbox({ reports, now, markRead }: { reports: readonly UnreadReport[]; now: Date; markRead: Action }) {
  return (
    <PanelCard title="Reportes da equipa" description="O que a equipa lhe enviou e ainda não leu." action={reports.length ? <StatusPill tone="warning">{`${reports.length} por ler`}</StatusPill> : undefined}>
      {reports.length === 0 ? (
        <EmptyState icon="bell" title="Sem reportes por ler" />
      ) : (
        <ul className="flex flex-col gap-3">
          {reports.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone={r.urgent || r.kind === "BLOCKER" ? "danger" : "accent"}>{`${REPORT_KIND_LABEL[r.kind]}${r.urgent ? " · urgente" : ""}`}</StatusPill>
                <span className="text-body-sm text-on-surface-variant">{r.author}, {dueLabel(r.createdAt, now)}</span>
              </div>
              <p className="whitespace-pre-line break-words text-body-sm text-on-surface">{r.message}</p>
              {r.attachment ? (
                <p className="flex items-center gap-2 text-body-sm text-on-surface-variant"><Icon name="folder" className="size-4" /> Anexo: {r.attachment.fileName}</p>
              ) : null}
              <ActionForm action={markRead} className="flex">
                <input type="hidden" name="reportId" value={r.id} />
                <Submit variant="ghost">Marcar como lido</Submit>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

export function Pipeline({ stages }: { stages: readonly { key: string; label: string; count: number }[] }) {
  const total = stages.reduce((n, s) => n + s.count, 0);
  return (
    <PanelCard title="Pipeline de produção" description="Projectos em cada fase, agora.">
      {total === 0 ? (
        <EmptyState icon="flow" title="Ainda não há projectos em produção" />
      ) : (
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {stages.map((s, i) => (
            <li key={s.key} className="flex flex-col gap-1 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
              <span className="label-caps text-on-surface-variant">{i + 1}. {s.label}</span>
              <span className="font-display text-headline-md font-semibold text-on-surface tabular-nums">{s.count}</span>
            </li>
          ))}
        </ol>
      )}
    </PanelCard>
  );
}

// ── Equipa ao vivo ────────────────────────────────────────────────────────────────────────────

function presence(last: Date | null, now: Date): { tone: "success" | "neutral"; text: string } {
  if (!last) return { tone: "neutral", text: "Sem actividade registada" };
  return now.getTime() - last.getTime() < 2 * 3600_000 ? { tone: "success", text: "Activo agora" } : { tone: "neutral", text: `Última: ${dueLabel(last, now)}` };
}

export function LiveTeam({ members, now }: { members: readonly (LiveMember & { load: number })[]; now: Date }) {
  return (
    <PanelCard title="Equipa ao vivo" description="A carga compara as tarefas abertas de cada um com quem tem mais. Toque num cartão para supervisionar (só leitura, registado).">
      {members.length === 0 ? (
        <EmptyState icon="users" title="Ainda não há membros na equipa" description="Os convites estão em «Equipa»." />
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {members.map((m) => {
            const p = presence(m.lastActivityAt, now);
            return (
              <li key={m.userId}>
                <Link href={panelPath(m.role, m.userId)} className="flex h-full flex-col gap-3 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-4 hover:bg-surface-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                  <span className="flex items-center gap-3">
                    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-highest text-label-ui text-primary">{initials(m.name)}</span>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-label-ui text-on-surface">{m.name}</span>
                      <span className="text-body-sm text-on-surface-variant">{ROLE_LABELS[m.role] ?? m.role}</span>
                    </span>
                  </span>
                  <StatusPill tone={p.tone}>{p.text}</StatusPill>
                  <span className="text-body-sm text-on-surface-variant">
                    {m.currentTask ? <>Agora: <span className="text-on-surface">{m.currentTask}</span></> : "Sem tarefa em curso"}
                  </span>
                  <ProgressBar label={`Carga (${m.open} abertas)`} value={m.load} tone={m.load >= 90 ? "warning" : "accent"} />
                  {m.overdue || m.urgentReports ? (
                    <span className="flex flex-wrap gap-2">
                      {m.overdue ? <StatusPill tone="danger">{`${m.overdue} atrasada${m.overdue === 1 ? "" : "s"}`}</StatusPill> : null}
                      {m.urgentReports ? <StatusPill tone="danger">{`${m.urgentReports} reporte${m.urgentReports === 1 ? "" : "s"} urgente${m.urgentReports === 1 ? "" : "s"}`}</StatusPill> : null}
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </PanelCard>
  );
}

// ── Feed ──────────────────────────────────────────────────────────────────────────────────────

export function TeamFeed({ items, filters, current, now }: { items: readonly FeedItem[]; filters: readonly TabItem[]; current: string; now: Date }) {
  return (
    <PanelCard title="Actividade da equipa" description="O que cada um registou, mais recente primeiro.">
      <LinkTabs items={filters} current={current} label="Filtrar por papel" />
      {items.length === 0 ? (
        <EmptyState icon="clock" title="Sem actividade registada" />
      ) : (
        <ol className="flex flex-col">
          {items.map((i) => (
            <li key={i.id} className="flex gap-3 border-b border-outline-variant/30 py-3 last:border-0">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-highest text-xs text-primary">{i.actorName ? initials(i.actorName) : "VD"}</span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-body-sm text-on-surface">
                  <span className="font-semibold">{i.actorName ?? "Sistema"}</span>
                  {i.actorRole ? <span className="text-on-surface-variant"> · {ROLE_LABELS[i.actorRole] ?? i.actorRole}</span> : null}
                </span>
                <span className="break-words text-body-sm text-on-surface">{i.summary}</span>
                <span className="text-xs text-on-surface-variant">{dueLabel(i.occurredAt, now)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </PanelCard>
  );
}

export function feedFilters(roles: readonly StaffRole[], hrefFor: (role: StaffRole | null) => string): TabItem[] {
  return [{ href: hrefFor(null), label: "Todos" }, ...roles.map((r) => ({ href: hrefFor(r), label: ROLE_LABELS[r] ?? r }))];
}

// ── Desempenho ────────────────────────────────────────────────────────────────────────────────

export function Ranking({ rows }: { rows: NonNullable<PerformanceView["ranking"]> }) {
  const ranked = rows.map((r, i) => ({ ...r, position: i + 1 }));
  return (
    <PanelCard title="Ranking do mês" description="Tarefas concluídas este mês; em empate, a percentagem de prazos cumpridos.">
      <DataTable
        caption="Ranking do mês"
        rows={ranked}
        rowKey={(r) => r.userId}
        empty={<EmptyState icon="users" title="Ainda não há membros na equipa" />}
        columns={[
          { key: "pos", header: "#", cell: (r) => <span className="tabular-nums">{r.position}</span> },
          { key: "name", header: "Membro", primary: true, cell: (r) => <span>{r.position}. {r.name}</span> },
          { key: "done", header: "Concluídas", align: "right", cell: (r) => r.completed },
          { key: "ontime", header: "Prazos cumpridos", align: "right", cell: (r) => (r.onTimePct === null ? "—" : `${r.onTimePct} %`) },
        ]}
      />
    </PanelCard>
  );
}

const kz = (minor: bigint) => Number(minor / 100n);
const kzLabel = (v: number) => `${compactNumber(v)} Kz`;

/**
 * Receita vs custos por mês: duas barras por mês num só eixo (a partir de zero), receita em dourado e custos em
 * azul (par validado para daltonismo contra o fundo), com legenda, o valor ao lado de cada barra e a tabela.
 */
export function RevenueVsCosts({ months }: { months: NonNullable<PerformanceView["revenueVsCosts"]> }) {
  const data = months.map((m) => ({ label: m.label, revenue: kz(m.revenueMinor), costs: kz(m.costsMinor) }));
  const empty = data.every((d) => d.revenue === 0 && d.costs === 0);
  const marks = ticks(Math.max(1, ...data.map((d) => Math.max(d.revenue, d.costs))));
  const top = marks[marks.length - 1]!;
  const series = [
    { key: "revenue" as const, label: "Receita facturada", swatch: "bg-primary-container" },
    { key: "costs" as const, label: "Despesas aprovadas", swatch: "bg-chart-cool" },
  ];
  return (
    <figure className="flex min-w-0 flex-col gap-4 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4 sm:p-5">
      <figcaption className="flex flex-col gap-1">
        <span className="font-display text-headline-sm font-semibold text-on-surface">Receita vs custos</span>
        <span className="text-body-sm text-on-surface-variant">Últimos 6 meses, em AOA. Custos: só as despesas da equipa aprovadas (sem salários nem fornecedores).</span>
      </figcaption>
      {empty ? (
        <EmptyState icon="chart" title="Ainda não há facturas emitidas nem despesas aprovadas nestes meses" />
      ) : (
        <>
          <ul aria-label="Legenda" className="flex flex-wrap gap-4 text-body-sm text-on-surface-variant">
            {series.map((s) => (
              <li key={s.key} className="flex items-center gap-2"><span aria-hidden="true" className={`size-3 rounded-sm ${s.swatch}`} />{s.label}</li>
            ))}
          </ul>
          <ul aria-hidden="true" className="flex flex-col gap-3">
            {data.map((d) => (
              <li key={d.label} className="grid grid-cols-[3.5rem_1fr] items-center gap-3">
                <span className="text-body-sm text-on-surface-variant">{d.label}</span>
                <span className="flex flex-col gap-0.5">
                  {series.map((s) => (
                    <span key={s.key} className="grid grid-cols-[1fr_auto] items-center gap-2" title={`${d.label} · ${s.label}: ${kzLabel(d[s.key])}`}>
                      <span className="h-3">
                        <span className={`block h-full rounded-r-[4px] ${s.swatch}`} style={{ width: `${percentOf(Math.max(0, d[s.key]), top)}%` }} />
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
            <table className="mt-2 w-full border-collapse">
              <caption className="sr-only">Receita vs custos, por mês</caption>
              <thead>
                <tr className="border-b border-outline-variant/60 text-left text-on-surface-variant">
                  <th scope="col" className="py-1.5 font-semibold">Mês</th>
                  <th scope="col" className="py-1.5 text-right font-semibold">Receita</th>
                  <th scope="col" className="py-1.5 text-right font-semibold">Custos</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.key} className="border-b border-outline-variant/30 last:border-0">
                    <td className="py-1.5 text-on-surface">{m.label}</td>
                    <td className="py-1.5 text-right text-on-surface tabular-nums">{formatMinor(m.revenueMinor, "AOA")}</td>
                    <td className="py-1.5 text-right text-on-surface tabular-nums">{formatMinor(m.costsMinor, "AOA")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </figure>
  );
}

// ── Comentar (na supervisão) ──────────────────────────────────────────────────────────────────

export function CommentToMember({ action, memberId, name }: { action: Action; memberId: string; name: string }) {
  return (
    <PanelCard title={`Comentar a ${name.split(" ")[0]}`} description="Chega às notificações desta pessoa, em seu nome.">
      <ActionForm action={action} className="flex flex-col gap-2">
        <input type="hidden" name="memberId" value={memberId} />
        <label className="flex flex-col gap-1 text-body-sm text-on-surface-variant">
          Comentário
          <textarea name="text" required minLength={3} maxLength={WORK_LIMITS.notificationBody} rows={3} className={control} />
        </label>
        <div><Submit>Enviar comentário</Submit></div>
      </ActionForm>
    </PanelCard>
  );
}
