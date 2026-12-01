// Painel do Administrador (ADR-034, Fase 5): quadro de tarefas com atribuição, calendário, equipamento, membros e
// auditoria. Sem valores financeiros (nenhum dado daqui os traz). Componentes de servidor; criar e reatribuir
// tarefas são server actions (funcionam sem JavaScript).
import Link from "next/link";
import type { AuditRow, Board, BoardTask, EquipmentView, MemberOption, MemberRow, ProjectOption } from "@/application/panels/admin-panel";
import { type CalendarItem, EQUIPMENT_STATE_LABEL, type EquipmentState } from "@/domain/panels/command";
import { TASK_PRIORITIES, TASK_PRIORITY_LABEL, TASK_STATUS_LABEL } from "@/domain/panels/work";
import type { FormState } from "../../_lib/form";
import { ActionForm } from "../action-form";
import { Submit } from "../submit";
import { ROLE_LABELS, formatDate } from "../ui";
import { Icon, type IconName } from "./Icon";
import { control, dueLabel, smallButton } from "./member";
import { DataTable, EmptyState, PanelCard, StatusPill, type Tone } from "./primitives";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

const PRIORITY_TONE: Record<BoardTask["priority"], Tone> = { LOW: "neutral", NORMAL: "neutral", HIGH: "warning", URGENT: "danger" };

// ── Quadro de tarefas ─────────────────────────────────────────────────────────────────────────

function TaskCard({ task, members, now, reassign }: { task: BoardTask; members: readonly MemberOption[] | null; now: Date; reassign: Action }) {
  const late = task.dueAt !== null && task.status !== "DONE" && task.dueAt < now;
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
      <p className="break-words text-label-ui text-on-surface">{task.title}</p>
      <div className="flex flex-wrap items-center gap-2">
        {task.priority !== "NORMAL" ? <StatusPill tone={PRIORITY_TONE[task.priority]}>{TASK_PRIORITY_LABEL[task.priority]}</StatusPill> : null}
        {task.dueAt ? <StatusPill tone={late ? "danger" : "neutral"}>{`${late ? "Atrasada · " : ""}${dueLabel(task.dueAt, now)}`}</StatusPill> : null}
        {task.project ? <span className="text-xs text-on-surface-variant">{task.project}</span> : null}
      </div>
      {members && task.status !== "DONE" ? (
        <ActionForm action={reassign} className="flex flex-col gap-2">
          <input type="hidden" name="taskId" value={task.id} />
          <label htmlFor={`resp-${task.id}`} className="text-xs text-on-surface-variant">Responsável</label>
          <div className="flex gap-2">
            <select id={`resp-${task.id}`} name="assigneeId" defaultValue={task.assigneeId ?? ""} className={control}>
              <option value="">Sem responsável</option>
              {members.map((m) => <option key={m.userId} value={m.userId}>{m.name} · {ROLE_LABELS[m.role] ?? m.role}</option>)}
            </select>
            <Submit variant="ghost">Atribuir</Submit>
          </div>
        </ActionForm>
      ) : (
        <p className="text-body-sm text-on-surface-variant">{task.assignee ?? "Sem responsável"}</p>
      )}
    </li>
  );
}

export function TaskBoard({ board, now, reassign }: { board: Board; now: Date; reassign: Action }) {
  const total = board.columns.reduce((n, c) => n + c.tasks.length, 0);
  return (
    <PanelCard title="Tarefas da equipa" description="Abertas e as concluídas nos últimos 7 dias.">
      {total === 0 ? (
        <EmptyState icon="tasks" title="Ainda não há tarefas" description={board.members ? "Crie a primeira acima e atribua-a a alguém da equipa." : undefined} />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {board.columns.map((c) => (
            <section key={c.status} aria-label={TASK_STATUS_LABEL[c.status]} className="flex min-w-0 flex-col gap-2 rounded-xl bg-surface-lowest/40 p-2">
              <h3 className="flex items-center justify-between px-1 text-label-ui text-on-surface">
                {TASK_STATUS_LABEL[c.status]}
                <span className="rounded-full bg-surface-high px-2 text-xs tabular-nums text-on-surface-variant">{c.tasks.length}</span>
              </h3>
              {c.tasks.length === 0 ? (
                <p className="px-1 py-3 text-body-sm text-on-surface-variant">Nada aqui.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {c.tasks.map((t) => <TaskCard key={t.id} task={t} members={board.members} now={now} reassign={reassign} />)}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </PanelCard>
  );
}

export function NewTaskForm({ action, members, projects, today }: { action: Action; members: readonly MemberOption[]; projects: readonly ProjectOption[] | null; today: string }) {
  return (
    <details className="group w-full rounded-xl border border-primary/40 bg-surface-low/80 open:p-4 sm:open:p-5">
      <summary className="btn-prestige inline-flex min-h-11 cursor-pointer list-none items-center gap-2 px-5 py-2.5 text-sm font-semibold group-open:mb-4">
        <Icon name="tasks" className="size-4" /> Nova tarefa
      </summary>
      <ActionForm action={action} className="grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-body-sm text-on-surface-variant md:col-span-2">
          Título
          <input name="title" required minLength={3} maxLength={200} className={control} />
        </label>
        <label className="flex flex-col gap-1 text-body-sm text-on-surface-variant md:col-span-2">
          Descrição (opcional)
          <textarea name="description" maxLength={4000} rows={3} className={control} />
        </label>
        <label className="flex flex-col gap-1 text-body-sm text-on-surface-variant">
          Responsável
          <select name="assigneeId" defaultValue="" className={control}>
            <option value="">Sem responsável (fica no alerta)</option>
            {members.map((m) => <option key={m.userId} value={m.userId}>{m.name} · {ROLE_LABELS[m.role] ?? m.role}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-body-sm text-on-surface-variant">
          Prioridade
          <select name="priority" defaultValue="NORMAL" className={control}>
            {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{TASK_PRIORITY_LABEL[p]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-body-sm text-on-surface-variant">
          Prazo (opcional, até às 23:59)
          <input type="date" name="due" min={today} className={control} />
        </label>
        {projects ? (
          <label className="flex flex-col gap-1 text-body-sm text-on-surface-variant">
            Projecto (opcional)
            <select name="projectId" defaultValue="" className={control}>
              <option value="">Sem projecto</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
        ) : <input type="hidden" name="projectId" value="" />}
        <div className="md:col-span-2"><Submit>Criar tarefa</Submit></div>
      </ActionForm>
    </details>
  );
}

// ── Calendário ────────────────────────────────────────────────────────────────────────────────

const KIND: Record<CalendarItem["kind"], { label: string; icon: IconName }> = {
  booking: { label: "Captação", icon: "camera" },
  meeting: { label: "Reunião", icon: "users" },
  task: { label: "Prazo", icon: "tasks" },
  project: { label: "Projecto", icon: "package" },
};
const LUANDA = "Africa/Luanda";
const weekday = (d: Date) => new Intl.DateTimeFormat("pt-AO", { weekday: "long", day: "numeric", month: "long", timeZone: LUANDA }).format(d);
const hour = (d: Date) => new Intl.DateTimeFormat("pt-AO", { hour: "2-digit", minute: "2-digit", timeZone: LUANDA }).format(d);

export function CalendarAgenda({ days, total }: { days: readonly { day: Date; items: CalendarItem[] }[]; total: number }) {
  return (
    <PanelCard title="Próximos 14 dias" description="Captações, reuniões, prazos de tarefas e entregas previstas. As folgas ainda não têm registo no sistema.">
      {days.length === 0 ? (
        <EmptyState icon="calendar" title="Nada marcado nos próximos 14 dias" />
      ) : (
        <ol className="flex flex-col gap-4" aria-label={`${total} acontecimentos`}>
          {days.map((d) => (
            <li key={d.day.toISOString()} className="flex flex-col gap-2">
              <h3 className="label-caps text-primary">{weekday(new Date(d.day.getTime() + 3_600_000))}</h3>
              <ul className="flex flex-col gap-2">
                {d.items.map((i, n) => (
                  <li key={`${i.kind}-${n}`} className="flex items-start gap-3 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
                    <Icon name={KIND[i.kind].icon} className="mt-0.5 size-5 shrink-0 text-secondary" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="break-words text-body-sm text-on-surface">{i.title}</span>
                      {i.detail ? <span className="text-xs text-on-surface-variant">{i.detail}</span> : null}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-xs tabular-nums text-on-surface">{hour(i.at)}</span>
                      <span className="text-xs text-on-surface-variant">{KIND[i.kind].label}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </PanelCard>
  );
}

// ── Equipamento ───────────────────────────────────────────────────────────────────────────────

const STATE_TONE: Record<EquipmentState, Tone> = { inactive: "danger", in_use: "warning", reserved: "accent", available: "success" };

export function EquipmentInventory({ items, now }: { items: readonly EquipmentView[]; now: Date }) {
  const counts = (["available", "in_use", "reserved", "inactive"] as const).map((s) => ({ s, n: items.filter((i) => i.state === s).length }));
  return (
    <PanelCard title="Inventário de equipamento" description="O estado agora e as reservas dos próximos 30 dias. «Fora de serviço» é o equipamento desactivado no registo (ainda não há registo de manutenção).">
      {items.length > 0 ? (
        <p className="flex flex-wrap gap-2">{counts.map(({ s, n }) => <StatusPill key={s} tone={STATE_TONE[s]}>{`${EQUIPMENT_STATE_LABEL[s]}: ${n}`}</StatusPill>)}</p>
      ) : null}
      <DataTable
        caption="Equipamento"
        rows={items}
        rowKey={(i) => i.id}
        empty={<EmptyState icon="camera" title="Ainda não há equipamento registado" description="O equipamento regista-se nos recursos das reservas." />}
        columns={[
          { key: "name", header: "Equipamento", primary: true, cell: (i) => <span className="flex flex-col"><span>{i.name}</span>{i.description ? <span className="text-xs text-on-surface-variant">{i.description}</span> : null}</span> },
          { key: "state", header: "Estado", cell: (i) => <StatusPill tone={STATE_TONE[i.state]}>{EQUIPMENT_STATE_LABEL[i.state]}</StatusPill> },
          { key: "next", header: "Reserva", cell: (i) => (i.next ? `${dueLabel(i.next.start, now)} → ${dueLabel(i.next.end, now)}` : "—") },
          { key: "count", header: "Reservas (30 dias)", align: "right", cell: (i) => i.upcoming.length },
        ]}
      />
    </PanelCard>
  );
}

// ── Membros ───────────────────────────────────────────────────────────────────────────────────

export function MemberDirectory({ rows, now }: { rows: readonly MemberRow[]; now: Date }) {
  return (
    <PanelCard
      title="Membros da equipa"
      description="Papel, 2FA, último acesso e estado. Convidar, mudar papéis e suspender faz-se em «Equipa» (fica na auditoria)."
      action={<Link href="/admin/equipa" className={smallButton}><Icon name="users" className="size-4" /> Gerir em «Equipa»</Link>}
    >
      <DataTable
        caption="Membros da equipa"
        rows={rows}
        rowKey={(r) => r.userId}
        empty={<EmptyState icon="users" title="Ainda não há membros" />}
        columns={[
          { key: "name", header: "Membro", primary: true, cell: (r) => <span className="flex min-w-0 flex-col"><span className="break-words">{r.name}</span><span className="break-all text-xs text-on-surface-variant">{r.email}</span></span> },
          { key: "role", header: "Papel", cell: (r) => ROLE_LABELS[r.role] ?? r.role },
          { key: "2fa", header: "2FA", cell: (r) => <StatusPill tone={r.twoFactor ? "success" : "warning"}>{r.twoFactor ? "Activo" : "Por activar"}</StatusPill> },
          { key: "last", header: "Último acesso", cell: (r) => (r.lastLoginAt ? dueLabel(r.lastLoginAt, now) : "Nunca entrou") },
          { key: "state", header: "Estado", cell: (r) => <StatusPill tone={r.isActive ? "success" : "neutral"}>{r.isActive ? "Activo" : "Suspenso"}</StatusPill> },
        ]}
      />
    </PanelCard>
  );
}

// ── Auditoria ─────────────────────────────────────────────────────────────────────────────────

const SEVERITY: Record<string, { tone: Tone; label: string }> = {
  INFO: { tone: "neutral", label: "Informação" }, NOTICE: { tone: "accent", label: "Nota" },
  WARNING: { tone: "warning", label: "Aviso" }, CRITICAL: { tone: "danger", label: "Crítico" },
};

export function AuditTrail({ rows }: { rows: readonly AuditRow[] }) {
  return (
    <PanelCard title="Registo de auditoria" description="As últimas 50 acções registadas. Sem o antes e o depois, que podem ter valores financeiros.">
      <DataTable
        caption="Registo de auditoria"
        rows={rows}
        rowKey={(r) => r.id}
        empty={<EmptyState icon="shield" title="Ainda não há registos" />}
        columns={[
          { key: "action", header: "Acção", primary: true, cell: (r) => <code className="break-all text-xs">{r.action}</code> },
          { key: "at", header: "Quando", cell: (r) => formatDate(r.at) },
          { key: "who", header: "Quem", cell: (r) => r.actor ?? "Antigo membro" },
          { key: "entity", header: "Registo", cell: (r) => r.entityType },
          { key: "sev", header: "Gravidade", cell: (r) => <StatusPill tone={SEVERITY[r.severity]?.tone ?? "neutral"}>{SEVERITY[r.severity]?.label ?? r.severity}</StatusPill> },
        ]}
      />
    </PanelCard>
  );
}
