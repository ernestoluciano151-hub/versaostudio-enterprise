// Pré-visualização dos componentes dos painéis (ADR-034, Fase 1). SÓ em desenvolvimento: em produção é 404.
// Serve para ver a moldura e as peças no browser sem sessão nem base de dados. Os valores são exemplos
// marcados como tal; nunca aparecem num painel real (ADR-034 D4).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChartCard } from "@/app/admin/_components/panel/ChartCard";
import { Icon, ICON_NAMES } from "@/app/admin/_components/panel/Icon";
import {
  DataTable, EmptyState, KpiCard, LinkTabs, PanelCard, PerformanceBadge, ProgressBar, SectionLabel, StatusPill,
} from "@/app/admin/_components/panel/primitives";
import { SupervisionBanner } from "@/app/admin/_components/panel/SupervisionBanner";
import {
  ActivityTimeline, MemberHeader, MonthPerformanceCard, NotificationsPanel, ReportToOwner, Shortcuts, TaskList,
} from "@/app/admin/_components/panel/member";
import {
  commentAction, createTaskAction, decideApprovalAction, decideExpenseAction, logWorkAction, markReadAction, markReportReadAction,
  reassignTaskAction, reportAction, updateTaskStatusAction,
} from "@/app/admin/(painel)/painel/[papel]/actions";
import { AuditTrail, CalendarAgenda, EquipmentInventory, MemberDirectory, NewTaskForm, TaskBoard } from "@/app/admin/_components/panel/admin";
import {
  AlertList, ApprovalQueue, CommandKpis, CommentToMember, LiveTeam, Pipeline, Ranking, ReportsInbox, RevenueVsCosts, TeamFeed, feedFilters,
} from "@/app/admin/_components/panel/command";
import { BOARD_COLUMNS, type BoardTask } from "@/application/panels/admin-panel";
import type { PanelTask } from "@/application/panels/work";
import { equipmentState, groupByDay, lastMonths, operationalAlerts, pipelineCounts, rankMembers, workloadShares } from "@/domain/panels/command";
import { bucketTasks, monthPerformance, parseTaskTab } from "@/domain/panels/work";
import { AdminShell } from "@/app/admin/_components/shell/AdminShell";
import { buildNav } from "@/app/admin/_lib/nav";

export const metadata: Metadata = { title: "Pré-visualização dos painéis", robots: { index: false, follow: false } };

interface DemoRow {
  readonly id: string;
  readonly item: string;
  readonly owner: string;
  readonly state: "Concluído" | "Pendente" | "Urgente";
  readonly due: string;
}

const ROWS: DemoRow[] = [
  { id: "1", item: "Exemplo: sessão de produto", owner: "Membro A", state: "Concluído", due: "24/11/26" },
  { id: "2", item: "Exemplo: edição do vídeo", owner: "Membro B", state: "Pendente", due: "27/11/26" },
  { id: "3", item: "Exemplo: entrega ao cliente", owner: "Membro C", state: "Urgente", due: "25/11/26" },
];

const TONE = { Concluído: "success", Pendente: "warning", Urgente: "danger" } as const;

/** Tarefas de exemplo à volta de «agora», para ver os três separadores. */
function demoTasks(now: Date): PanelTask[] {
  const h = (hours: number) => new Date(now.getTime() + hours * 3600_000);
  const project = { code: "EX-2026-01", name: "Projecto de exemplo", clientName: "Cliente Exemplo" };
  return [
    { id: "t1", title: "Exemplo: tratar as fotos da sessão", status: "IN_PROGRESS", priority: "HIGH", dueAt: h(2), completedAt: null, project, assignedBy: "Produtor Exemplo" },
    { id: "t2", title: "Exemplo: enviar a pré-selecção ao cliente", status: "TODO", priority: "URGENT", dueAt: h(-5), completedAt: null, project, assignedBy: "Titular Exemplo" },
    { id: "t3", title: "Exemplo: preparar o equipamento", status: "TODO", priority: "NORMAL", dueAt: h(30), completedAt: null, project: null, assignedBy: null },
    { id: "t4", title: "Exemplo: arrumar o arquivo", status: "TODO", priority: "LOW", dueAt: null, completedAt: null, project: null, assignedBy: "Produtor Exemplo" },
    { id: "t5", title: "Exemplo: entrega concluída", status: "DONE", priority: "NORMAL", dueAt: h(-20), completedAt: h(-22), project, assignedBy: "Produtor Exemplo" },
  ];
}

export default async function DevPanelsPreview({ searchParams }: { searchParams: Promise<{ vista?: string; tarefas?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { vista, tarefas } = await searchParams;
  const now = new Date();
  const tasks = demoTasks(now);
  const empty = vista === "vazio";
  const sections = buildNav({ role: "OWNER", grants: [] }, { canSeeDeletions: true, pendingDeletions: 2 });
  return (
    <AdminShell
      sections={sections}
      organizationName="Pré-visualização"
      user={{ name: "Utilizador Exemplo", roleLabel: "Titular" }}
      signOut={<p className="px-3 text-body-sm text-outline">Sair (desactivado na pré-visualização)</p>}
    >
      <p role="note" className="rounded-lg border border-warning/40 bg-warning-container px-4 py-2 text-body-sm text-warning">
        Pré-visualização de desenvolvimento: valores de exemplo, não são dados reais.
      </p>
      <SupervisionBanner name="Pessoa Exemplo" roleLabel="Colaborador" ownPanelHref="/dev/paineis" financeHidden />
      <div className="flex flex-col gap-1">
        <SectionLabel>Fase 1 · componentes</SectionLabel>
        <h1 className="font-display text-headline-md font-semibold text-on-surface sm:text-headline-lg">Componentes dos painéis</h1>
      </div>

      <LinkTabs
        label="Vistas da pré-visualização"
        current={empty ? "/dev/paineis?vista=vazio" : "/dev/paineis"}
        items={[{ href: "/dev/paineis", label: "Com exemplos", count: 3 }, { href: "/dev/paineis?vista=vazio", label: "Vazio" }]}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Tarefas abertas" value={empty ? "0" : "12"} icon="tasks" />
        <KpiCard label="Entregas na semana" value={empty ? "0" : "5"} icon="package" delta={empty ? undefined : { text: "+2", direction: "up", upIsGood: true, period: "face à anterior" }} />
        <KpiCard label="Atrasos" value={empty ? "0" : "3"} icon="alert" delta={empty ? undefined : { text: "+1", direction: "up", upIsGood: false, period: "face à anterior" }} />
        <KpiCard label="Receita do mês" value={empty ? "0 Kz" : "1 250 000 Kz"} icon="wallet" hint="Só para quem tem permissão de ver valores" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard
          title="Pedidos por dia"
          description="Exemplo de evolução (linha)"
          kind="line"
          labelHeader="Dia"
          valueHeader="Pedidos"
          data={empty ? [] : ["19/11", "20/11", "21/11", "22/11", "23/11", "24/11", "25/11"].map((label, i) => ({ label, value: [3, 5, 4, 8, 6, 9, 7][i]! }))}
        />
        <ChartCard
          title="Entregas por membro"
          description="Exemplo de comparação (barras)"
          kind="bar"
          labelHeader="Membro"
          valueHeader="Entregas"
          data={empty ? [] : ["A", "B", "C", "D", "E"].map((m, i) => ({ label: `Membro ${m}`, value: [12, 7, 15, 4, 9][i]! }))}
        />
      </div>

      <PanelCard title="Tarefas da equipa" description="Tabela que passa a cartões no telemóvel" action={<StatusPill tone="accent">Exemplo</StatusPill>}>
        <DataTable<DemoRow>
          caption="Tarefas da equipa (exemplo)"
          rows={empty ? [] : ROWS}
          rowKey={(r) => r.id}
          empty={<EmptyState icon="tasks" title="Ainda não há tarefas" description="Quando o produtor atribuir trabalho, aparece aqui." />}
          columns={[
            { key: "item", header: "Tarefa", primary: true, cell: (r) => r.item },
            { key: "owner", header: "Responsável", cell: (r) => r.owner },
            { key: "state", header: "Estado", cell: (r) => <StatusPill tone={TONE[r.state]}>{r.state}</StatusPill> },
            { key: "due", header: "Prazo", align: "right", cell: (r) => r.due },
          ]}
        />
      </PanelCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <PanelCard title="Progresso e desempenho">
          <ProgressBar label="Projecto de exemplo" value={empty ? 0 : 68} />
          <ProgressBar label="Armazenamento usado" value={empty ? 0 : 91} tone="warning" />
          <div className="flex flex-wrap gap-2">
            {[96, 80, 60, 30].map((s) => <PerformanceBadge key={s} score={s} />)}
          </div>
        </PanelCard>
        <PanelCard title="Ícones">
          <ul className="grid grid-cols-6 gap-3 text-on-surface-variant sm:grid-cols-9">
            {ICON_NAMES.map((name) => (
              <li key={name} className="flex flex-col items-center gap-1" title={name}>
                <Icon name={name} label={name} />
              </li>
            ))}
          </ul>
        </PanelCard>
      </div>

      <div className="flex flex-col gap-1">
        <SectionLabel>Fase 4 · painel do membro</SectionLabel>
        <h2 className="font-display text-headline-md font-semibold text-on-surface">Elementos comuns</h2>
      </div>
      <MemberHeader name="Pessoa Exemplo" roleLabel="Fotógrafo" panelTitle="Painel do Fotógrafo" supervised={false} linkedToOwner lastActivityAt={null} now={now}>
        <Shortcuts items={[{ href: "/dev/paineis", label: "Ficheiros", icon: "folder" }, { href: "/dev/paineis", label: "Entregáveis", icon: "package" }]} />
      </MemberHeader>
      <ReportToOwner action={reportAction} files={empty ? [] : [{ id: "f1", fileName: "exemplo-recibo.pdf", sizeBytes: 182_000 }]} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <TaskList
            tasks={{ ...bucketTasks(empty ? [] : tasks, now), performance: monthPerformance(empty ? [] : tasks, now) }}
            tab={parseTaskTab(tarefas)}
            hrefFor={(t) => `/dev/paineis?${empty ? "vista=vazio&" : ""}tarefas=${t}`}
            now={now}
            supervised={false}
            update={{ action: updateTaskStatusAction, canCancel: false }}
          />
          <ActivityTimeline
            supervised={false}
            logAction={logWorkAction}
            items={empty ? [] : [
              { id: "a1", kind: "WORK_LOG", summary: "Exemplo: sessão de produto concluída, 120 fotos", occurredAt: new Date(now.getTime() - 90 * 60_000) },
              { id: "a2", kind: "TASK_STATUS", summary: "«Exemplo: tratar as fotos da sessão»: Em curso", occurredAt: new Date(now.getTime() - 30 * 60_000) },
            ]}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <NotificationsPanel
            now={now}
            markRead={markReadAction}
            unread={empty ? 0 : 2}
            items={empty ? [] : [
              { id: "n1", kind: "TASK_ASSIGNED", title: "Exemplo: nova tarefa atribuída", body: null, from: "Produtor Exemplo", createdAt: new Date(now.getTime() - 3600_000), readAt: null },
              { id: "n2", kind: "SYSTEM", title: "Exemplo: aviso do sistema", body: "Texto de exemplo de uma notificação.", from: null, createdAt: new Date(now.getTime() - 7200_000), readAt: null },
            ]}
          />
          <MonthPerformanceCard performance={monthPerformance(empty ? [] : tasks, now)} supervised={false} />
        </div>
      </div>

      <SectionLabel>Fase 5 · Centro de Comando (exemplos)</SectionLabel>
      <Phase5Command now={now} empty={empty} />
      <SectionLabel>Fase 5 · painel do Administrador (exemplos)</SectionLabel>
      <Phase5Admin now={now} empty={empty} />
    </AdminShell>
  );
}

const H = 3600_000;

function Phase5Command({ now, empty }: { now: Date; empty: boolean }) {
  const months = lastMonths(now, 6);
  return (
    <div className="flex flex-col gap-6">
      <AlertList alerts={operationalAlerts(empty
        ? { overdueTasks: 0, unassignedTasks: 0, lateProjects: 0, pendingDeletions: 0, storagePct: null }
        : { overdueTasks: 2, unassignedTasks: 1, lateProjects: 1, pendingDeletions: 0, storagePct: 82 })} />
      <CommandKpis kpis={{
        invoiced: empty ? [] : [{ currency: "AOA", amountMinor: 485_000_000n }], approvedExpenses: empty ? [] : [{ currency: "AOA", amountMinor: 62_500_000n }],
        openLeads: empty ? 0 : 7, pendingProposals: empty ? 0 : 3, lateProjects: empty ? 0 : 1,
        teamDeadlines: empty ? { withDue: 0, onTime: 0 } : { withDue: 18, onTime: 15 }, marginPct: empty ? null : 87, onTimePct: empty ? null : 83,
      }} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ApprovalQueue
          actorId="dono-exemplo" now={now} decideApproval={decideApprovalAction} decideExpense={decideExpenseAction}
          approvals={empty ? [] : [{ id: "ap1", kind: "PROPOSAL", summary: "Exemplo: proposta de vídeo institucional", requestedBy: "Comercial Exemplo", requestedById: "x1", createdAt: new Date(now.getTime() - 5 * H), target: "PR-0001 · Exemplo" }]}
          expenses={empty ? [] : [{ id: "ex1", category: "TRANSPORT", description: "Exemplo: táxi para a captação", amount: { currency: "AOA", amountMinor: 1_500_000n }, spentOn: new Date(now.getTime() - 24 * H), submittedBy: "Fotógrafo Exemplo", submittedById: "x2", project: null }]}
        />
        <ReportsInbox now={now} markRead={markReportReadAction} reports={empty ? [] : [
          { id: "r1", kind: "BLOCKER", urgent: true, message: "Exemplo: o cliente não confirmou o local.", author: "Produtor Exemplo", createdAt: new Date(now.getTime() - 2 * H), attachment: null },
        ]} />
      </div>
      <Pipeline stages={pipelineCounts(empty ? {} : { BRIEFING: 2, PRE_PRODUCTION: 1, PRODUCTION: 3, POST_PRODUCTION: 2, CLIENT_REVIEW: 1, DELIVERED: 4 })} />
      <LiveTeam now={now} members={workloadShares(empty ? [] : [
        { userId: "u1", name: "Fotógrafo Exemplo", role: "PHOTOGRAPHER" as const, lastActivityAt: new Date(now.getTime() - 0.5 * H), currentTask: "Exemplo: sessão de produto", open: 6, overdue: 1, urgentReports: 0 },
        { userId: "u2", name: "Editor Exemplo", role: "EDITOR" as const, lastActivityAt: new Date(now.getTime() - 26 * H), currentTask: null, open: 3, overdue: 0, urgentReports: 1 },
      ])} />
      <TeamFeed now={now} current="/dev/paineis" filters={feedFilters(["PHOTOGRAPHER", "EDITOR"], (r) => (r ? `/dev/paineis?papel=${r}` : "/dev/paineis"))} items={empty ? [] : [
        { id: "f1", kind: "WORK_LOG", summary: "Exemplo: 120 fotos tratadas", occurredAt: new Date(now.getTime() - H), actorName: "Fotógrafo Exemplo", actorRole: "PHOTOGRAPHER" },
      ]} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Ranking rows={rankMembers(empty ? [] : [
          { userId: "u1", name: "Fotógrafo Exemplo", completed: 12, withDue: 10, onTime: 9 },
          { userId: "u2", name: "Editor Exemplo", completed: 8, withDue: 8, onTime: 6 },
        ])} />
        <RevenueVsCosts months={months.map((m, i) => ({ ...m, revenueMinor: empty ? 0n : BigInt(200_000_000 + i * 55_000_000), costsMinor: empty ? 0n : BigInt(30_000_000 + i * 6_000_000) }))} />
      </div>
      <CommentToMember action={commentAction} memberId="u1" name="Fotógrafo Exemplo" />
    </div>
  );
}

function Phase5Admin({ now, empty }: { now: Date; empty: boolean }) {
  const members = [
    { userId: "u1", name: "Fotógrafo Exemplo", role: "PHOTOGRAPHER" as const },
    { userId: "u2", name: "Editor Exemplo", role: "EDITOR" as const },
  ];
  const tasks: BoardTask[] = empty ? [] : [
    { id: "t1", title: "Exemplo: preparar o estúdio", status: "TODO", priority: "HIGH", dueAt: new Date(now.getTime() + 20 * H), assigneeId: "u1", assignee: "Fotógrafo Exemplo", project: "EX-001" },
    { id: "t2", title: "Exemplo: montar o vídeo", status: "IN_PROGRESS", priority: "NORMAL", dueAt: new Date(now.getTime() - 3 * H), assigneeId: "u2", assignee: "Editor Exemplo", project: null },
    { id: "t3", title: "Exemplo: rever as legendas", status: "REVIEW", priority: "URGENT", dueAt: null, assigneeId: null, assignee: null, project: null },
    { id: "t4", title: "Exemplo: entregar as fotos", status: "DONE", priority: "LOW", dueAt: null, assigneeId: "u1", assignee: "Fotógrafo Exemplo", project: null },
  ];
  const periods = [{ start: new Date(now.getTime() - H), end: new Date(now.getTime() + 2 * H), booking: "VD-EX-1" }];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(now);
  return (
    <div className="flex flex-col gap-6">
      <NewTaskForm action={createTaskAction} members={members} projects={[{ id: "p1", label: "EX-001 · Exemplo" }]} today={today} />
      <TaskBoard now={now} reassign={reassignTaskAction} board={{ alerts: [], members, projects: null, columns: BOARD_COLUMNS.map((s) => ({ status: s, tasks: tasks.filter((t) => t.status === s) })) }} />
      <CalendarAgenda total={empty ? 0 : 3} days={groupByDay(empty ? [] : [
        { kind: "booking", at: new Date(now.getTime() + 26 * H), title: "Captação VD-EX-1", detail: "Cliente Exemplo · Talatona" },
        { kind: "meeting", at: new Date(now.getTime() + 28 * H), title: "Exemplo: reunião de briefing", detail: "Comercial Exemplo" },
        { kind: "task", at: new Date(now.getTime() + 50 * H), title: "Exemplo: entregar o vídeo", detail: "Editor Exemplo" },
      ], now, 14)} />
      <EquipmentInventory now={now} items={empty ? [] : [
        { id: "e1", name: "Exemplo: câmara A", description: "Corpo e duas lentes", ...equipmentState(true, periods, now), upcoming: periods },
        { id: "e2", name: "Exemplo: drone", description: null, ...equipmentState(true, [], now), upcoming: [] },
        { id: "e3", name: "Exemplo: tripé antigo", description: null, ...equipmentState(false, [], now), upcoming: [] },
      ]} />
      <MemberDirectory now={now} rows={empty ? [] : [
        { userId: "u1", name: "Fotógrafo Exemplo", email: "fotografo@exemplo.invalid", role: "PHOTOGRAPHER", isActive: true, twoFactor: true, lastLoginAt: new Date(now.getTime() - 3 * H) },
        { userId: "u2", name: "Editor Exemplo", email: "editor@exemplo.invalid", role: "EDITOR", isActive: false, twoFactor: false, lastLoginAt: null },
      ]} />
      <AuditTrail rows={empty ? [] : [
        { id: "a1", at: new Date(now.getTime() - H), actor: "Titular Exemplo", action: "approval.decide", entityType: "Approval", severity: "INFO" },
        { id: "a2", at: new Date(now.getTime() - 2 * H), actor: null, action: "panel.supervise", entityType: "User", severity: "NOTICE" },
      ]} />
    </div>
  );
}
