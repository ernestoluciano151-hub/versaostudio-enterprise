// Salários da equipa (ADR-039), no Centro de Comando › Salários. Só o titular chega aqui (a página só desenha com os
// dados que o caso de uso devolve). Três partes: os salários do mês, com «Autorizar» (cria um salário por membro em
// «Contas a pagar» e uma tarefa para o gestor financeiro creditar); o salário de cada membro, com o formulário para o
// mudar a partir de um mês; e as últimas mudanças. Componentes de servidor; formulários em server actions.
import Link from "next/link";
import type { PayrollView } from "@/application/panels/payroll";
import { formatMinor } from "@/domain/delivery/deliverable-admin";
import { monthKey } from "@/domain/panels/business";
import { PAYROLL_STATUS_LABEL, type PayrollLine, type PayrollStatus } from "@/domain/panels/payroll";
import type { FormState } from "../../_lib/form";
import { ActionForm } from "../action-form";
import { Submit } from "../submit";
import { ROLE_LABELS } from "../ui";
import { control, smallButton } from "./member";
import { DataTable, EmptyState, KpiCard, PanelCard, StatusPill, type Tone } from "./primitives";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

const LUANDA = "Africa/Luanda";
const shortDate = (d: Date) => new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: LUANDA }).format(d);
const monthLabel = (d: Date) => new Intl.DateTimeFormat("pt-AO", { month: "long", year: "numeric", timeZone: "UTC" }).format(d);
const fieldLabel = "flex flex-col gap-1 text-body-sm text-on-surface-variant";
const STATUS_TONE: Record<PayrollStatus, Tone> = { no_salary: "neutral", pending: "warning", authorized: "accent", paid: "success" };

/** O salário em vigor, como se escreve no formulário (Kz inteiros). Fora do JSX: o lint não avalia BigInt. */
const salaryDefault = (amountMinor: bigint | undefined) => (amountMinor === undefined ? "" : (amountMinor / 100n).toString());

export function Payroll({ view, hrefFor, setSalary, authorize }: { view: PayrollView; hrefFor: (monthKey: string) => string; setSalary: Action; authorize: Action }) {
  const { month, current, lines, totals } = view;
  const next = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1));
  const prev = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, 1));
  const members = lines.filter((l) => l.role !== null);
  return (
    <div className="flex flex-col gap-6">
      <PanelCard
        title={`Salários de ${monthLabel(month)}`}
        description="Sem comissões: cada membro recebe o salário que definir aqui. Ao autorizar, cada salário vai para «Contas a pagar» do gestor financeiro, que credita e marca como pago. Só o titular vê o salário de cada um."
        action={
          <nav aria-label="Mês" className="flex gap-2">
            <Link href={hrefFor(monthKey(prev))} className={smallButton}>Mês anterior</Link>
            <Link href={hrefFor(monthKey(next))} className={smallButton}>Mês seguinte</Link>
          </nav>
        }
      >
        <section aria-label="Totais do mês" className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3">
          <KpiCard label="Por autorizar" value={formatMinor(totals.pendingMinor, "AOA")} icon="clock"
            hint={totals.pendingCount ? `${totals.pendingCount} ${totals.pendingCount === 1 ? "membro" : "membros"}.` : "Nada por autorizar."} />
          <KpiCard label="Autorizado, por creditar" value={formatMinor(totals.authorizedMinor, "AOA")} icon="wallet" hint="À espera do gestor financeiro." />
          <KpiCard label="Creditado" value={formatMinor(totals.paidMinor, "AOA")} icon="check" hint="Marcado como pago pelo gestor financeiro." />
        </section>
        <DataTable
          caption={`Salários de ${monthLabel(month)}`}
          rows={lines}
          rowKey={(l) => l.userId}
          empty={<EmptyState icon="users" title="Ainda não há membros na equipa" description="Os convites estão em «Equipa»." />}
          columns={[
            { key: "name", header: "Membro", primary: true, cell: (l) => <span className="flex flex-col"><span>{l.name}</span><span className="text-xs text-on-surface-variant">{l.role ? ROLE_LABELS[l.role] ?? l.role : "Já não está na equipa"}</span></span> },
            { key: "status", header: "Estado", cell: (l) => <StatusPill tone={STATUS_TONE[l.status]}>{l.status === "paid" && l.paidAt ? `Creditado a ${shortDate(l.paidAt)}` : PAYROLL_STATUS_LABEL[l.status]}</StatusPill> },
            { key: "amount", header: "Valor", align: "right", cell: (l) => (l.amountMinor === null ? "—" : formatMinor(l.amountMinor, "AOA")) },
          ]}
        />
        {totals.noSalaryCount > 0 ? (
          <p className="text-body-sm text-on-surface-variant">
            {totals.noSalaryCount === 1 ? "Um membro não tem" : `${totals.noSalaryCount} membros não têm`} salário definido para este mês: defina-o em «Salário de cada membro», mais abaixo.
          </p>
        ) : null}
        <AuthorizeForm view={view} action={authorize} />
      </PanelCard>

      <PanelCard
        title="Salário de cada membro"
        description="O valor a creditar por mês, a partir do mês que escolher (o corrente ou um seguinte). O que já foi autorizado não muda. Cada alteração fica no histórico e no registo de auditoria."
      >
        {members.length === 0 ? (
          <EmptyState icon="users" title="Ainda não há membros na equipa" description="Os convites estão em «Equipa»." />
        ) : (
          <ul className="flex flex-col gap-3">
            {members.map((l) => <SalaryRow key={l.userId} line={l} view={view} current={current} action={setSalary} />)}
          </ul>
        )}
      </PanelCard>

      <PanelCard title="Últimas alterações" description="As 20 mais recentes, da mais nova para a mais antiga.">
        {view.history.length === 0 ? (
          <EmptyState icon="inbox" title="Ainda não definiu nenhum salário" />
        ) : (
          <ul className="flex flex-col gap-2 text-body-sm">
            {view.history.map((h, i) => (
              // A lista é só de leitura e chega já ordenada: a posição torna a chave única mesmo com a mesma hora.
              <li key={`${i}-${h.userId}-${h.createdAt.toISOString()}`} className="flex flex-wrap justify-between gap-2 border-b border-outline-variant/40 pb-2">
                <span className="text-on-surface">{h.name}: {formatMinor(h.amountMinor, h.currency)} a partir de {monthLabel(h.effectiveFrom)}</span>
                <span className="text-on-surface-variant">{h.setBy}, {shortDate(h.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
    </div>
  );
}

function AuthorizeForm({ view, action }: { view: PayrollView; action: Action }) {
  const { month, totals, financeManagers, canAuthorize, inRange } = view;
  if (!inRange) return <p className="text-body-sm text-on-surface-variant">Autorizam-se os salários dos últimos 12 meses ou do mês seguinte.</p>;
  if (!canAuthorize) {
    return <p className="text-body-sm text-on-surface-variant">{totals.pendingCount === 0 && totals.noSalaryCount === 0 ? "Os salários deste mês estão todos autorizados." : "Não há salários por autorizar neste mês."}</p>;
  }
  return (
    <ActionForm action={action} className="grid gap-3 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
      <input type="hidden" name="month" value={monthKey(month)} />
      <input type="hidden" name="vista" value="salarios" />
      {financeManagers.length > 0 ? (
        <label className={fieldLabel}>
          Quem credita
          <select name="assigneeId" required defaultValue={financeManagers.length === 1 ? financeManagers[0]!.id : ""} className={control}>
            {financeManagers.length > 1 ? <option value="" disabled>Escolha o gestor financeiro</option> : null}
            {financeManagers.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
      ) : (
        <p className="text-body-sm text-on-surface-variant">
          <input type="hidden" name="assigneeId" value="" />
          Não há gestor financeiro activo: os salários ficam em «Contas a pagar», sem tarefa.
        </p>
      )}
      <label className={fieldLabel}>
        Creditar até
        <input type="date" name="dueOn" required defaultValue={view.dueDefault} className={control} />
      </label>
      <div>
        <Submit>{`Autorizar ${totals.pendingCount} ${totals.pendingCount === 1 ? "salário" : "salários"} (${formatMinor(totals.pendingMinor, "AOA")})`}</Submit>
      </div>
    </ActionForm>
  );
}

function SalaryRow({ line, view, current, action }: { line: PayrollLine; view: PayrollView; current: Date; action: Action }) {
  // O salário em vigor hoje (não o do mês que se está a ver), para o formulário partir do valor actual.
  const s = view.salaryNow.find((x) => x.userId === line.userId);
  const now = s?.now ?? null;
  const next = s?.next ?? null;
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-label-ui text-on-surface">{line.name} <span className="text-body-sm text-on-surface-variant">· {line.role ? ROLE_LABELS[line.role] ?? line.role : ""}</span></p>
        {now ? <StatusPill tone="success">{`${formatMinor(now.amountMinor, now.currency)} desde ${monthLabel(now.effectiveFrom)}`}</StatusPill> : <StatusPill tone="warning">Sem salário</StatusPill>}
      </div>
      {next ? <p className="text-xs text-on-surface-variant">Passa a {formatMinor(next.amountMinor, next.currency)} em {monthLabel(next.effectiveFrom)}.</p> : null}
      <ActionForm action={action} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <input type="hidden" name="userId" value={line.userId} />
        <input type="hidden" name="vista" value="salarios" />
        <label className={fieldLabel}>
          Salário em Kz
          <input name="amount" required inputMode="decimal" autoComplete="off" placeholder="250 000" defaultValue={salaryDefault((next ?? now)?.amountMinor)} className={control} />
        </label>
        <label className={fieldLabel}>
          A partir de
          <input type="month" name="from" required min={monthKey(current)} defaultValue={monthKey(current)} className={control} />
        </label>
        <div><Submit variant="ghost">Guardar</Submit></div>
      </ActionForm>
    </li>
  );
}
