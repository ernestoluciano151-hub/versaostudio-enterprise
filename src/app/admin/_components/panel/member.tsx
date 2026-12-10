// Elementos comuns dos painéis da equipa (ADR-034, Fase 4): cabeçalho do membro, «Reportar ao Titular»,
// tarefas, «O que fiz hoje», notificações, atalhos e desempenho do mês. Componentes de servidor; os formulários
// são server actions (funcionam sem JavaScript). Em supervisão nada disto tem formulários: só leitura.
import Link from "next/link";
import type { ReactNode } from "react";
import type { MemberPanelData, OwnFile, PanelActivity, PanelNotification, PanelTask } from "@/application/panels/work";
import { type MailboxKey, mailboxAddress, mailtoHref } from "@/domain/content/contacts";
import type { RoleMailboxes } from "@/domain/panels/mailboxes";
import {
  REPORT_KINDS, REPORT_KIND_LABEL, TASK_PRIORITY_LABEL, TASK_STATUSES, TASK_STATUS_LABEL, TASK_TABS, TASK_TAB_LABEL, WORK_LIMITS,
  type TaskPriority, type TaskStatus, type TaskTab,
} from "@/domain/panels/work";
import type { FormState } from "../../_lib/form";
import { initials } from "../../_lib/initials";
import { ActionForm } from "../action-form";
import { Submit } from "../submit";
import { Icon, type IconName } from "./Icon";
import { EmptyState, KpiCard, LinkTabs, PanelCard, ProgressBar, StatusPill, type Tone } from "./primitives";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

export interface MemberActions {
  readonly updateTaskStatus: Action;
  readonly logWork: Action;
  readonly report: Action;
  readonly markRead: Action;
}

export const control = "min-h-11 w-full rounded-xl border border-outline-variant bg-surface-container px-3 py-2 text-body-sm text-on-surface focus:border-primary";
export const smallButton = "inline-flex min-h-11 items-center gap-2 rounded-full border border-outline-variant px-4 text-label-ui text-on-surface hover:bg-surface-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

const LUANDA = "Africa/Luanda";
const time = (d: Date) => new Intl.DateTimeFormat("pt-AO", { hour: "2-digit", minute: "2-digit", timeZone: LUANDA }).format(d);
const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: LUANDA }).format(d);

/** «hoje às 18:00», «amanhã às 09:00» ou «27/11 às 10:00». */
export function dueLabel(due: Date, now: Date): string {
  const today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getTime() + 24 * 3600_000));
  const yesterday = dayKey(new Date(now.getTime() - 24 * 3600_000));
  const key = dayKey(due);
  const day = key === today ? "hoje" : key === tomorrow ? "amanhã" : key === yesterday ? "ontem"
    : new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", timeZone: LUANDA }).format(due);
  return `${day} às ${time(due)}`;
}

// ── Cabeçalho ─────────────────────────────────────────────────────────────────────────────────

const mailLink = "font-semibold break-all text-primary hover:text-gold-light";

/**
 * As caixas da área (ADR-044 D7): de onde a pessoa escreve a um cliente e o endereço a dar-lhe. Só informação:
 * a aplicação não envia e-mails a partir dos painéis.
 */
export function AreaMailboxes({ mailboxes }: { mailboxes: RoleMailboxes }) {
  const link = (key: MailboxKey) => <a key={key} href={mailtoHref(key)} className={mailLink}>{mailboxAddress(key)}</a>;
  return (
    <dl className="flex flex-col gap-1 text-body-sm text-on-surface-variant sm:flex-row sm:flex-wrap sm:gap-x-6">
      <div className="flex flex-wrap gap-x-2">
        <dt>Remetente sugerido:</dt>
        <dd className="flex flex-wrap gap-x-3">{mailboxes.senders.map(link)}</dd>
      </div>
      <div className="flex flex-wrap gap-x-2">
        <dt>Contacto para o cliente:</dt>
        <dd>{link(mailboxes.clientFacing)}</dd>
      </div>
    </dl>
  );
}

export function MemberHeader(props: {
  name: string; roleLabel: string; panelTitle: string; supervised: boolean; linkedToOwner: boolean;
  lastActivityAt: Date | null; now: Date; mailboxes?: RoleMailboxes; children?: ReactNode;
}) {
  const { name, roleLabel, panelTitle, supervised, linkedToOwner, lastActivityAt, now, mailboxes, children } = props;
  const presence = supervised
    ? lastActivityAt
      ? { tone: "neutral" as Tone, text: `Última actividade: ${dueLabel(lastActivityAt, now)}` }
      : { tone: "neutral" as Tone, text: "Sem actividade registada" }
    : { tone: "success" as Tone, text: "Em linha" };
  return (
    <header className="flex flex-col gap-4 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div className="flex min-w-0 items-center gap-4">
        <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-surface-highest font-display text-headline-sm text-primary">
          {initials(name)}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-ui uppercase tracking-widest text-primary">{panelTitle}</p>
          <h1 className="font-display text-headline-lg text-on-surface">{supervised ? name : `Olá, ${name.split(" ")[0]}`}</h1>
          <div className="flex flex-wrap items-center gap-2 text-body-sm text-on-surface-variant">
            <span>{roleLabel}</span>
            <StatusPill tone={presence.tone}>{presence.text}</StatusPill>
            {linkedToOwner ? <StatusPill tone="accent">Ligado ao Titular</StatusPill> : null}
          </div>
          {mailboxes ? <AreaMailboxes mailboxes={mailboxes} /> : null}
        </div>
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </header>
  );
}

// ── «Reportar ao Titular» ─────────────────────────────────────────────────────────────────────

const sizeLabel = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * Abre por baixo do cabeçalho (details/summary: funciona sem JavaScript e com o teclado). O tipo, a mensagem e
 * um anexo opcional, escolhido entre os ficheiros que a própria pessoa enviou e já foram verificados.
 */
export function ReportToOwner({ action, files }: { action: Action; files: readonly OwnFile[] }) {
  return (
    <details className="group w-full rounded-xl border border-primary/40 bg-surface-low/80 open:p-4 sm:open:p-5">
      <summary className="btn-prestige inline-flex min-h-11 cursor-pointer list-none items-center gap-2 px-5 py-2.5 text-sm font-semibold group-open:mb-4">
        <Icon name="alert" className="size-4" />
        Reportar ao Titular
      </summary>
      <ActionForm action={action} className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-label-ui text-on-surface">Tipo</legend>
          <div className="flex flex-wrap gap-2">
            {REPORT_KINDS.map((k, i) => (
              <label key={k} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-outline-variant px-4 text-body-sm text-on-surface has-[:checked]:border-primary has-[:checked]:bg-surface-high">
                <input type="radio" name="kind" value={k} defaultChecked={i === 0} required className="size-4 accent-primary" />
                {REPORT_KIND_LABEL[k]}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex flex-col gap-1.5">
          <span className="text-label-ui text-on-surface">Mensagem</span>
          <textarea name="message" required minLength={5} maxLength={WORK_LIMITS.reportMessage} rows={4} className={control} />
        </label>
        {files.length > 0 ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-label-ui text-on-surface">Anexo (opcional)</span>
            <select name="attachment" defaultValue="" className={control}>
              <option value="">Sem anexo</option>
              {files.map((f) => <option key={f.id} value={f.id}>{f.fileName} ({sizeLabel(f.sizeBytes)})</option>)}
            </select>
            <span className="text-body-sm text-on-surface-variant">Um ficheiro que enviou e já foi verificado.</span>
          </label>
        ) : null}
        <label className="flex min-h-11 items-center gap-3 text-body-sm text-on-surface">
          <input type="checkbox" name="urgent" value="sim" className="size-5 accent-primary" />
          É urgente
        </label>
        <div><Submit>Enviar ao Titular</Submit></div>
      </ActionForm>
    </details>
  );
}

// ── Atalhos ───────────────────────────────────────────────────────────────────────────────────

export interface Shortcut {
  readonly href: string;
  readonly label: string;
  readonly icon: IconName;
}

export function Shortcuts({ items }: { items: readonly Shortcut[] }) {
  if (items.length === 0) return null;
  return (
    <nav aria-label="Atalhos" className="flex flex-wrap gap-2">
      {items.map((s) => (
        <Link key={s.label} href={s.href} className={smallButton}>
          <Icon name={s.icon} className="size-4 text-primary" />
          {s.label}
        </Link>
      ))}
    </nav>
  );
}

// ── Tarefas ───────────────────────────────────────────────────────────────────────────────────

const PRIORITY_TONE: Record<TaskPriority, Tone> = { LOW: "neutral", NORMAL: "neutral", HIGH: "warning", URGENT: "danger" };
const STATUS_TONE: Record<TaskStatus, Tone> = { TODO: "neutral", IN_PROGRESS: "accent", REVIEW: "warning", DONE: "success", CANCELLED: "neutral" };

export function TaskList(props: {
  tasks: NonNullable<MemberPanelData["tasks"]>; tab: TaskTab; hrefFor: (tab: TaskTab) => string; now: Date;
  /** Só no próprio painel; em supervisão a lista é só de leitura. */
  update?: { action: Action; canCancel: boolean } | undefined;
  supervised: boolean;
}) {
  const { tasks, tab, hrefFor, now, update, supervised } = props;
  const lists: Record<TaskTab, readonly PanelTask[]> = { hoje: tasks.today, semana: tasks.week, atrasadas: tasks.overdue };
  const counts: Record<TaskTab, number> = { hoje: tasks.today.length, semana: tasks.week.length + tasks.noDue.length, atrasadas: tasks.overdue.length };
  const rows = lists[tab];
  const empty: Record<TaskTab, string> = {
    hoje: "Nenhuma tarefa com prazo hoje.",
    semana: "Nenhuma tarefa com prazo esta semana.",
    atrasadas: "Nenhuma tarefa atrasada.",
  };
  return (
    <PanelCard title={supervised ? "Tarefas desta pessoa" : "As minhas tarefas"} description="As abertas, pelo prazo. As concluídas contam no desempenho do mês.">
      <LinkTabs label="Tarefas" current={hrefFor(tab)} items={TASK_TABS.map((t) => ({ href: hrefFor(t), label: TASK_TAB_LABEL[t], count: counts[t] }))} />
      {rows.length === 0 && !(tab === "semana" && tasks.noDue.length > 0) ? (
        <EmptyState icon="tasks" title={empty[tab]} description={tab === "atrasadas" ? undefined : "Quando lhe atribuírem trabalho com prazo, aparece aqui."} />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((t) => <TaskRow key={t.id} task={t} now={now} update={update} />)}
        </ul>
      )}
      {tab === "semana" && tasks.noDue.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="label-caps text-on-surface-variant">Sem prazo</h3>
          <ul className="flex flex-col gap-2">{tasks.noDue.map((t) => <TaskRow key={t.id} task={t} now={now} update={update} />)}</ul>
        </div>
      ) : null}
      {tab === "semana" && tasks.laterCount > 0 ? (
        <p className="text-body-sm text-on-surface-variant">Mais tarde: {tasks.laterCount} {tasks.laterCount === 1 ? "tarefa" : "tarefas"} com prazo depois desta semana.</p>
      ) : null}
    </PanelCard>
  );
}

function TaskRow({ task, now, update }: { task: PanelTask; now: Date; update?: { action: Action; canCancel: boolean } | undefined }) {
  const overdue = task.dueAt !== null && task.dueAt.getTime() < now.getTime();
  const statuses = TASK_STATUSES.filter((s) => s !== "CANCELLED" || update?.canCancel || task.status === "CANCELLED");
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-outline-variant/60 bg-surface-container/60 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-label-ui text-on-surface">{task.title}</p>
        <div className="flex flex-wrap items-center gap-2 text-body-sm text-on-surface-variant">
          <StatusPill tone={PRIORITY_TONE[task.priority]}>Prioridade {TASK_PRIORITY_LABEL[task.priority].toLowerCase()}</StatusPill>
          {task.dueAt ? (
            <span className={`inline-flex items-center gap-1 ${overdue ? "font-semibold text-danger" : ""}`}>
              <Icon name="clock" className="size-4" />
              {overdue ? "Atrasada: " : "Prazo: "}{dueLabel(task.dueAt, now)}
            </span>
          ) : <span>Sem prazo</span>}
        </div>
        <p className="text-body-sm text-on-surface-variant">
          {task.project ? <>{task.project.clientName} · {task.project.name} ({task.project.code})</> : "Sem projecto"}
          {" · "}
          {task.assignedBy ? `Atribuída por ${task.assignedBy}` : "Atribuída pelo sistema"}
        </p>
      </div>
      {update ? (
        <ActionForm action={update.action} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
          <input type="hidden" name="taskId" value={task.id} />
          <label className="sr-only" htmlFor={`estado-${task.id}`}>Estado de «{task.title}»</label>
          <select id={`estado-${task.id}`} name="status" defaultValue={task.status} className={`${control} sm:w-40`}>
            {statuses.map((s) => <option key={s} value={s}>{TASK_STATUS_LABEL[s]}</option>)}
          </select>
          <Submit variant="ghost">Guardar</Submit>
        </ActionForm>
      ) : (
        <StatusPill tone={STATUS_TONE[task.status]}>{TASK_STATUS_LABEL[task.status]}</StatusPill>
      )}
    </li>
  );
}

// ── «O que fiz hoje» ──────────────────────────────────────────────────────────────────────────

const ACTIVITY_LABEL: Record<string, string> = {
  WORK_LOG: "Registo", TASK_STATUS: "Tarefa", REPORT_SENT: "Reporte", TASK_CREATED: "Tarefa", TIME_LOGGED: "Horas",
  EXPENSE_SUBMITTED: "Despesa", APPROVAL_REQUESTED: "Aprovação", FILE_UPLOADED: "Ficheiro",
  SHOOT_CREATED: "Sessão", SHOOT_STATUS: "Sessão", EDIT_STATUS: "Edição", PRODUCTION_NOTE: "Nota",
};

export function ActivityTimeline({ items, logAction, supervised }: { items: readonly PanelActivity[]; logAction?: Action | undefined; supervised: boolean }) {
  return (
    <PanelCard
      title={supervised ? "O que fez hoje" : "O que fiz hoje"}
      description={supervised ? "O registo do dia desta pessoa, mais recente primeiro." : "Um registo rápido do que fez. Aparece no feed do titular."}
    >
      {logAction ? (
        <ActionForm action={logAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="text-label-ui text-on-surface">O que fez</span>
            <input name="summary" required minLength={3} maxLength={WORK_LIMITS.workLog} autoComplete="off" className={control} />
          </label>
          <div><Submit>Registar</Submit></div>
        </ActionForm>
      ) : null}
      {items.length === 0 ? (
        <EmptyState icon="clock" title="Nada registado hoje" description={supervised ? undefined : "O que registar aqui, e as mudanças nas suas tarefas, aparecem nesta lista."} />
      ) : (
        <ol className="flex flex-col">
          {items.map((a) => (
            <li key={a.id} className="flex gap-3 border-l-2 border-outline-variant/60 py-2 pl-3">
              <time dateTime={a.occurredAt.toISOString()} className="w-12 shrink-0 text-body-sm tabular-nums text-on-surface-variant">{time(a.occurredAt)}</time>
              <p className="min-w-0 flex-1 break-words text-body-sm text-on-surface">
                <span className="text-on-surface-variant">{ACTIVITY_LABEL[a.kind] ?? "Actividade"} · </span>{a.summary}
              </p>
            </li>
          ))}
        </ol>
      )}
    </PanelCard>
  );
}

// ── Notificações ──────────────────────────────────────────────────────────────────────────────

export function NotificationsPanel({ items, unread, markRead, now }: { items: readonly PanelNotification[]; unread: number; markRead: Action; now: Date }) {
  return (
    <PanelCard
      title="Notificações"
      description={unread > 0 ? `${unread} por ler.` : "Tudo lido."}
      action={unread > 1 ? (
        <ActionForm action={markRead} className="flex">
          <input type="hidden" name="notificationId" value="" />
          <Submit variant="ghost">Marcar todas como lidas</Submit>
        </ActionForm>
      ) : undefined}
    >
      {items.length === 0 ? (
        <EmptyState icon="bell" title="Sem notificações" description="Avisos do titular, do administrador e do sistema aparecem aqui." />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((n) => (
            <li key={n.id} className={`flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-start sm:justify-between ${n.readAt ? "border-outline-variant/40" : "border-primary/50 bg-surface-container/60"}`}>
              <div className="flex min-w-0 flex-col gap-1">
                <p className="flex flex-wrap items-center gap-2 text-label-ui text-on-surface">
                  {n.readAt ? null : <StatusPill tone="accent">Nova</StatusPill>}
                  <span className="min-w-0 break-words">{n.title}</span>
                </p>
                {n.body ? <p className="whitespace-pre-wrap break-words text-body-sm text-on-surface">{n.body}</p> : null}
                <p className="text-body-sm text-on-surface-variant">{n.from ?? "Sistema"} · {dueLabel(n.createdAt, now)}</p>
                {n.href ? <Link href={n.href} className="flex min-h-11 items-center self-start text-label-ui text-primary underline-offset-4 hover:underline">Abrir e responder</Link> : null}
              </div>
              {n.readAt ? null : (
                <ActionForm action={markRead} className="flex shrink-0">
                  <input type="hidden" name="notificationId" value={n.id} />
                  <Submit variant="ghost">Marcar como lida</Submit>
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

// ── Desempenho do mês ─────────────────────────────────────────────────────────────────────────

export function MonthPerformanceCard({ performance, supervised }: { performance: NonNullable<MemberPanelData["tasks"]>["performance"]; supervised: boolean }) {
  const { completed, withDue, onTime, onTimePct } = performance;
  return (
    <PanelCard title={supervised ? "Desempenho deste mês" : "O meu mês"} description="Desde o dia 1, hora de Luanda.">
      <div className="grid gap-3 sm:grid-cols-2">
        <KpiCard label="Tarefas concluídas" value={String(completed)} icon="check" />
        <KpiCard
          label="Prazos cumpridos"
          value={onTimePct === null ? "—" : `${onTimePct} %`}
          icon="clock"
          hint={onTimePct === null ? "Ainda não há tarefas com prazo concluídas este mês." : `${onTime} de ${withDue} com prazo.`}
        />
      </div>
      {onTimePct !== null ? <ProgressBar label="Prazos cumpridos" value={onTimePct} tone={onTimePct >= 75 ? "success" : onTimePct >= 50 ? "warning" : "danger"} /> : null}
    </PanelCard>
  );
}
