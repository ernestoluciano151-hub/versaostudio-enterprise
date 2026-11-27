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
  advanceEditAction, advanceShootAction, attachShootFileAction, commentAction, createEditJobAction, createShootAction, createTaskAction,
  decideApprovalAction, decideEquipmentAction, decideExpenseAction, editVersionAction, favoriteAction, logTimeAction, logWorkAction,
  markReadAction, markReportReadAction, moveProjectStageAction, productionNoteAction, reassignTaskAction, reportAction, requestEquipmentAction,
  resolveCommentAction, reviewCommentAction, sendApprovedAction, sendToEditAction, setBudgetAction, toggleShootItemAction, updateTaskStatusAction,
} from "@/app/admin/(painel)/painel/[papel]/actions";
import {
  CollaboratorBanner, EditQueue, EquipmentRequestQueue, EquipmentRequests, NewEditJobForm, NewShootForm, ProductionProjects, ShootList, TimeLog,
} from "@/app/admin/_components/panel/production";
import type { EditJobRow, ShootRow } from "@/application/panels/production";
import { AuditTrail, CalendarAgenda, EquipmentInventory, MemberDirectory, NewTaskForm, TaskBoard } from "@/app/admin/_components/panel/admin";
import {
  AlertList, ApprovalQueue, CommandKpis, CommentToMember, LiveTeam, Pipeline, Ranking, ReportsInbox, RevenueVsCosts, TeamFeed, feedFilters,
} from "@/app/admin/_components/panel/command";
import { BOARD_COLUMNS, type BoardTask } from "@/application/panels/admin-panel";
import type { PanelTask } from "@/application/panels/work";
import { equipmentState, groupByDay, lastMonths, operationalAlerts, pipelineCounts, rankMembers, workloadShares } from "@/domain/panels/command";
import { bucketTasks, monthPerformance, parseTaskTab } from "@/domain/panels/work";
import {
  addFollowUpAction, advancePostAction, claimLeadAction, completeFollowUpAction, contentReportAction, createIdeaAction, createPayableAction,
  financeReportAction, leadValueAction, moveLeadAction, postMetricsAction, requestPieceAction, schedulePieceAction, setTargetAction,
  authorizePayrollAction, setSalaryAction, settlePayableAction, startProductionAction, updatePostAction,
} from "@/app/admin/(painel)/painel/[papel]/business-actions";
import { Payroll } from "@/app/admin/_components/panel/payroll";
import { type SalaryEntry, lastDayOfMonth, payrollLines, payrollTotals } from "@/domain/panels/payroll";
import { CashFlowChart, FinanceKpis, FinanceReportForm, InvoiceList, Payables, Profitability } from "@/app/admin/_components/panel/finance";
import { FollowUps, SalesKpiCards, SalesPipelineBoard, SalesTargets } from "@/app/admin/_components/panel/sales";
import {
  EditorialCalendar, IdeasBank, MonthlyReportView, NewIdeaForm, PostPipeline, PublishedMetrics, ReadyPieces, RecentlyPublished,
} from "@/app/admin/_components/panel/content";
import type { LeadCard } from "@/application/panels/sales";
import type { PostRow } from "@/application/panels/content";
import { LEAD_STATUSES, cashflowWeeks, engagementPct, monthDateOf, monthKey, sumMetrics } from "@/domain/panels/business";
import { FlowMapView, PassToProduction, ReadyToInvoice } from "@/app/admin/_components/panel/flow";
import { LiveIndicator } from "@/app/admin/_components/panel/LiveRefresh";
import type { LiveStatus } from "@/domain/panels/live";
import { type FlowMap, flowStages } from "@/application/panels/flow";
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
      <SectionLabel>Fase 6 · produção (exemplos)</SectionLabel>
      <Phase6Production now={now} empty={empty} />
      <SectionLabel>Fase 7 · negócio: financeiro, comercial, conteúdo e metas (exemplos)</SectionLabel>
      <Phase7Business now={now} empty={empty} />
      <SectionLabel>Fase 8 · fluxo entre painéis e Mapa de Fluxo (exemplos)</SectionLabel>
      <Phase8Flow now={now} empty={empty} />
      <SectionLabel>Fase 9 · actualização automática: o indicador em cada estado (exemplos)</SectionLabel>
      <Phase9Live />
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
        { userId: "u2", name: "Editor Exemplo", email: "e2econtent_manager9f8e7d6c5b4a3f2e@exemplo.invalid", role: "EDITOR", isActive: false, twoFactor: false, lastLoginAt: null },
      ]} />
      <AuditTrail rows={empty ? [] : [
        { id: "a1", at: new Date(now.getTime() - H), actor: "Titular Exemplo", action: "approval.decide", entityType: "Approval", severity: "INFO" },
        { id: "a2", at: new Date(now.getTime() - 2 * H), actor: null, action: "panel.supervise", entityType: "User", severity: "NOTICE" },
      ]} />
    </div>
  );
}

function Phase6Production({ now, empty }: { now: Date; empty: boolean }) {
  const project = { id: "p1", code: "EX-001", name: "Projecto de exemplo", client: "Cliente Exemplo" };
  const people = [
    { userId: "u1", name: "Fotógrafo Exemplo", role: "PHOTOGRAPHER" as const },
    { userId: "u3", name: "Videógrafo Exemplo", role: "VIDEOGRAPHER" as const },
    { userId: "u2", name: "Editor Exemplo", role: "EDITOR" as const },
  ];
  const file = (id: string, name: string, favorite: boolean, backedUp = true) => ({ fileId: id, name, kind: "PHOTO", sizeBytes: 4_200_000n, favorite, backedUp });
  const shoots: ShootRow[] = empty ? [] : [
    {
      id: "s1", kind: "PHOTO", title: "Exemplo: sessão de produto", status: "CAPTURED", briefing: "Exemplo: fundo branco, luz suave.", location: "Estúdio Exemplo",
      startsAt: new Date(now.getTime() + 2 * H), endsAt: new Date(now.getTime() + 5 * H), project, createdById: "x",
      crew: [people[0]!], equipment: [{ id: "e1", name: "Exemplo: câmara A" }],
      shotList: [{ text: "Exemplo: plano geral", done: true }, { text: "Exemplo: detalhe do rótulo", done: false }], checklist: [{ text: "Exemplo: baterias", done: true }],
      files: [file("f1", "exemplo-001.jpg", true), file("f2", "exemplo-002.jpg", false, false)],
      notes: [{ id: "n1", kind: "PROBLEM", text: "Exemplo: falta um reflector.", author: "Fotógrafo Exemplo", createdAt: new Date(now.getTime() - H) }],
    },
    {
      id: "s2", kind: "VIDEO", title: "Exemplo: captação institucional", status: "BACKED_UP", briefing: null, location: null,
      startsAt: new Date(now.getTime() + 30 * H), endsAt: new Date(now.getTime() + 34 * H), project, createdById: "x",
      crew: [people[1]!], equipment: [], shotList: [], checklist: [], files: [file("f3", "exemplo-clip.mp4", false)], notes: [],
    },
  ];
  const jobs: EditJobRow[] = empty ? [] : [{
    id: "j1", title: "Exemplo: spot de 30 s", format: "16:9", status: "INTERNAL_REVIEW", priority: "HIGH", dueAt: new Date(now.getTime() + 20 * H),
    project, editor: { userId: "u2", name: "Editor Exemplo" }, shoot: { id: "s2", title: "Exemplo: captação institucional", kind: "VIDEO" },
    received: [file("f3", "exemplo-clip.mp4", false)], approvedAt: null, sentToContentAt: null,
    versions: [{
      id: "v2", number: 2, fileId: "f9", fileName: "exemplo-spot-v2.mp4", note: "Exemplo: cor corrigida", author: "Editor Exemplo", createdAt: new Date(now.getTime() - 2 * H),
      comments: [
        { id: "c1", author: "Produtor Exemplo", timecodeMs: 12_000, text: "Exemplo: cortar 2 s ao início", resolvedAt: null, createdAt: new Date(now.getTime() - H) },
        { id: "c2", author: "Produtor Exemplo", timecodeMs: 83_500, text: "Exemplo: subir a música", resolvedAt: new Date(now.getTime() - 0.5 * H), createdAt: new Date(now.getTime() - H) },
      ],
    }],
  }];
  const requests = empty ? [] : [
    { id: "r1", requesterId: "u1", requester: "Fotógrafo Exemplo", description: "Exemplo: tripé grande", neededFrom: new Date(now.getTime() + 24 * H), neededUntil: new Date(now.getTime() + 30 * H), status: "PENDING" as const, shoot: "Exemplo: sessão de produto", resource: null, decisionNote: null, createdAt: now },
    { id: "r2", requesterId: "u1", requester: "Fotógrafo Exemplo", description: "Exemplo: flash", neededFrom: new Date(now.getTime() - 48 * H), neededUntil: new Date(now.getTime() - 40 * H), status: "REJECTED" as const, shoot: null, resource: "Exemplo: flash B", decisionNote: "Exemplo: em reparação", createdAt: now },
  ];
  const files = new Map([["p1", [{ id: "f8", label: "exemplo-novo.jpg" }]]]);
  const shootActions = { advance: advanceShootAction, toggleItem: toggleShootItemAction, attachFile: attachShootFileAction, favorite: favoriteAction, note: productionNoteAction, sendToEdit: sendToEditAction };
  return (
    <div className="flex flex-col gap-6">
      <NewShootForm action={createShootAction} now={now} vista="producao" form={{ projects: [{ id: "p1", label: "EX-001 · Exemplo" }], people, equipment: [{ id: "e1", label: "Exemplo: câmara A" }] }} />
      <ProductionProjects now={now} vista="producao" canSeeBudget setBudget={setBudgetAction} moveStage={moveProjectStageAction} projects={empty ? [] : [
        { ...project, status: "PRODUCTION", targetDate: new Date(now.getTime() + 72 * H), people: ["Fotógrafo Exemplo", "Editor Exemplo"], openShoots: 2, openEdits: 1, budget: { currency: "AOA", budgetMinor: 50_000_000n, spentMinor: 42_000_000n } },
        { id: "p2", code: "EX-002", name: "Exemplo sem orçamento", client: null, status: "BRIEFING", targetDate: null, people: [], openShoots: 0, openEdits: 0, budget: { currency: "AOA", budgetMinor: null, spentMinor: 0n } },
      ]} />
      <ShootList title="Sessões (exemplo)" description="Exemplo de sessões com os passos de cada tipo." shoots={shoots} now={now} vista="sessoes" files={files} editors={people.filter((p) => p.role === "EDITOR")} canCancel actions={shootActions} empty={<EmptyState icon="camera" title="Sem sessões marcadas" />} />
      <NewEditJobForm action={createEditJobAction} projects={[{ id: "p1", label: "EX-001 · Exemplo" }]} editors={people.filter((p) => p.role === "EDITOR")} vista="edicao" />
      <EditQueue
        title="Fila de edição (exemplo)" description="Exemplo com versões e comentários por timecode." jobs={jobs} now={now} vista="edicao" files={files}
        brand={new Map([["p1", empty ? [] : [{ id: "b1", label: "exemplo-logotipo.svg" }]]])} canCancel canEdit={() => true}
        actions={{ advance: advanceEditAction, version: editVersionAction, comment: reviewCommentAction, resolve: resolveCommentAction, sendApproved: sendApprovedAction }}
        empty={<EmptyState icon="video" title="Fila vazia" />}
      />
      <EquipmentRequestQueue rows={requests.filter((r) => r.status === "PENDING")} actorId="admin-exemplo" decide={decideEquipmentAction} vista="pedidos" />
      <EquipmentRequests mine={requests} equipment={[{ id: "e1", label: "Exemplo: câmara A" }]} shoots={[{ id: "s1", label: "Exemplo: sessão de produto (EX-001)" }]} now={now} request={requestEquipmentAction} />
      <CollaboratorBanner />
      <TimeLog action={logTimeAction} today={new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(now)} supervised={false} time={empty ? { entries: [], weekMinutes: 0 } : {
        weekMinutes: 330, entries: [
          { id: "te1", workedOn: new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(now)}T00:00:00Z`), minutes: 90, description: "Exemplo: montagem do cenário" },
          { id: "te2", workedOn: new Date(now.getTime() - 24 * H), minutes: 240, description: null },
        ],
      }} />
    </div>
  );
}

function Phase7Business({ now, empty }: { now: Date; empty: boolean }) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(now);
  const todayStart = new Date(`${today}T00:00:00+01:00`);
  const day = 86_400_000;
  const aoa = (n: number) => [{ currency: "AOA", amountMinor: BigInt(n) * 100n }];
  const weeks = cashflowWeeks(
    empty ? [] : [{ at: new Date(todayStart.getTime() - 3 * day), amountMinor: 120_000_000n }, { at: new Date(todayStart.getTime() + 20 * day), amountMinor: 350_000_000n }],
    empty ? [] : [{ at: new Date(todayStart.getTime() + 5 * day), amountMinor: 180_000_000n }, { at: new Date(todayStart.getTime() + 33 * day), amountMinor: 95_000_000n }],
    todayStart,
  );
  const lead = (id: string, status: (typeof LEAD_STATUSES)[number], value: number | null, followUpHours: number | null): LeadCard => ({
    id, name: `Exemplo: negócio ${id}`, company: "Empresa Exemplo", status, currency: "AOA", estimatedValueMinor: value === null ? null : BigInt(value) * 100n,
    updatedAt: now, closedAt: status === "WON" ? now : null, nextFollowUpAt: followUpHours === null ? null : new Date(now.getTime() + followUpHours * H),
  });
  const leads = empty ? [] : [lead("L1", "NEW", null, null), lead("L2", "QUALIFIED", 800_000, 4), lead("L3", "NEGOTIATION", 2_500_000, -20), lead("L4", "WON", 1_200_000, null)];
  const metrics = { reach: 0, impressions: 0, engagements: 0, clicks: 0, saves: 0, shares: 0 };
  const post = (id: string, status: PostRow["status"], extra: Partial<PostRow> = {}): PostRow => ({
    id, status, platform: "INSTAGRAM", format: "CAROUSEL", caption: `Exemplo: texto da publicação ${id}`, hashtags: ["#exemplo", "#luanda"],
    client: { id: "c1", name: "Cliente Exemplo" }, scheduledFor: null, publishedAt: null, externalUrl: null, piece: null, createdBy: "Gestor Exemplo",
    updatedAt: now, openRequests: 0, ...metrics, ...extra,
  });
  const posts = empty ? [] : [
    post("P1", "IDEA"), post("P2", "COPY", { openRequests: 1 }), post("P3", "PENDING_APPROVAL", { platform: "TIKTOK", format: "REEL" }),
    post("P4", "APPROVED"), post("P5", "SCHEDULED", { scheduledFor: new Date(now.getTime() + 26 * H), piece: "Exemplo: spot de 30 s" }),
  ];
  const published = empty ? [] : [post("P6", "PUBLISHED", { publishedAt: new Date(now.getTime() - 30 * H), reach: 4200, impressions: 6100, engagements: 310, clicks: 45, saves: 12, shares: 8, externalUrl: "https://example.com/p6" })];
  const month = monthDateOf(now);
  const t = sumMetrics(published);
  const clients = [{ id: "c1", label: "Cliente Exemplo" }];
  return (
    <div className="flex flex-col gap-6">
      <FinanceReportForm action={financeReportAction} />
      <FinanceKpis kpis={{
        received: empty ? [] : aoa(1_850_000), receivable: empty ? [] : aoa(3_500_000), overdue: empty ? [] : aoa(1_200_000), expenses: empty ? [] : aoa(640_000),
        projectedBalanceMinor: weeks.reduce((n, w) => n + w.inflowMinor - w.outflowMinor, 0n),
      }} />
      <CashFlowChart weeks={weeks} otherCurrencies={empty ? [] : ["USD"]} />
      <InvoiceList now={now} rows={empty ? [] : [
        { id: "i1", number: "FT EX/1", type: "INVOICE", status: "ISSUED", client: "Cliente Exemplo", project: "EX-001", currency: "AOA", totalMinor: 120_000_000n, dueMinor: 120_000_000n, issuedAt: new Date(now.getTime() - 40 * day), dueAt: new Date(now.getTime() - 3 * day), vnInvoiceId: null },
        { id: "i2", number: "FT EX/2", type: "INVOICE", status: "PAID", client: "Cliente Exemplo", project: null, currency: "AOA", totalMinor: 85_000_000n, dueMinor: 0n, issuedAt: new Date(now.getTime() - 20 * day), dueAt: new Date(now.getTime() + 10 * day), vnInvoiceId: null },
      ]} />
      <Payables today={today} create={createPayableAction} settle={settlePayableAction} vista="pagar" projects={[{ id: "p1", label: "EX-001 · Exemplo" }]}
        open={empty ? [] : [
          { id: "y1", kind: "FREELANCER", payee: "Freelancer Exemplo", description: "Exemplo: edição extra", currency: "AOA", amountMinor: 18_000_000n, dueOn: new Date(`${today}T00:00:00Z`), status: "OPEN", project: "EX-001", paidAt: null, createdBy: "Financeiro Exemplo" },
          { id: "y2", kind: "SUPPLIER", payee: "Fornecedor Exemplo", description: null, currency: "AOA", amountMinor: 9_500_000n, dueOn: new Date(Date.parse(`${today}T00:00:00Z`) - 4 * day), status: "OPEN", project: null, paidAt: null, createdBy: "Financeiro Exemplo" },
        ]}
        recent={empty ? [] : [{ id: "y3", kind: "SALARY", payee: "Salário Exemplo", description: null, currency: "AOA", amountMinor: 30_000_000n, dueOn: new Date(`${today}T00:00:00Z`), status: "PAID", project: null, paidAt: now, createdBy: "Financeiro Exemplo" }]}
      />
      <Profitability
        projects={empty ? [] : [{ key: "p1", label: "EX-001 · Exemplo", currency: "AOA", invoicedMinor: 205_000_000n, expensesMinor: 22_000_000n, payablesMinor: 18_000_000n }]}
        clients={empty ? [] : [{ key: "c1", label: "Cliente Exemplo", currency: "AOA", invoicedMinor: 205_000_000n, expensesMinor: 22_000_000n, payablesMinor: 260_000_000n }]}
      />
      <SalesKpiCards withValues kpis={{
        negotiated: empty ? [] : aoa(2_500_000), wonThisMonth: empty ? [] : aoa(1_200_000),
        target: empty ? null : { targetMinor: 400_000_000n, currency: "AOA", pct: 30 }, conversionPct: empty ? null : 40, closed90: empty ? 0 : 5,
      }} />
      <SalesPipelineBoard now={now} vista="pipeline" actions={{ move: moveLeadAction, value: leadValueAction, claim: claimLeadAction }} pipeline={{
        stages: LEAD_STATUSES.map((status) => ({ status, leads: leads.filter((l) => l.status === status) })),
        unassigned: empty ? [] : [lead("L9", "NEW", 300_000, null)], wonThisMonth: leads.filter((l) => l.status === "WON"), withValues: true, unassignedWithValues: true, canClaim: true,
      }} />
      <FollowUps now={now} vista="seguimento" actions={{ add: addFollowUpAction, complete: completeFollowUpAction }} leads={leads.filter((l) => l.status !== "WON")}
        followUps={empty ? [] : [
          { id: "a1", type: "CALL", subject: "Exemplo: ligar sobre a proposta", dueAt: new Date(now.getTime() - 3 * H), lead: { id: "L3", name: "Exemplo: negócio L3" }, client: null },
          { id: "a2", type: "WHATSAPP", subject: "Exemplo: enviar o portefólio", dueAt: new Date(now.getTime() + 2 * H), lead: { id: "L2", name: "Exemplo: negócio L2" }, client: null },
        ]}
        pendingProposals={empty ? [] : [{ id: "ap1", summary: "Exemplo: proposta de vídeo institucional", createdAt: new Date(now.getTime() - 5 * H) }]}
      />
      <SalesTargets month={month} current={month} hrefFor={(m) => `/dev/paineis?mes=${m}`} action={setTargetAction} sellers={empty ? [] : [
        { userId: "s1", name: "Comercial Exemplo", target: { targetMinor: 400_000_000n, currency: "AOA", setBy: "Titular Exemplo", updatedAt: now } },
        { userId: "s2", name: "Comercial B Exemplo", target: null },
      ]} />
      <PayrollDemo month={month} now={now} empty={empty} />
      <NewIdeaForm clients={clients} action={createIdeaAction} vista="pipeline" />
      <ReadyPieces now={now} vista="pipeline" clients={clients} action={schedulePieceAction} pieces={empty ? [] : [
        { id: "j1", title: "Exemplo: spot de 30 s", format: "16:9", project: "EX-001", client: { id: "c1", name: "Cliente Exemplo" }, sentToContentAt: new Date(now.getTime() - 4 * H) },
      ]} />
      <PostPipeline posts={posts} can={{ create: true, approve: true, publish: true, request: true }} producers={[{ id: "u9", label: "Produtor Exemplo" }]} now={now} vista="pipeline"
        actions={{ advance: advancePostAction, update: updatePostAction, request: requestPieceAction }} />
      <RecentlyPublished rows={published} />
      <EditorialCalendar base="/dev/paineis" monthKey={monthKey(month)} month={month} clientId={null} platform={null} clients={clients}
        total={empty ? 0 : 2} days={empty ? [] : [{ day: today, items: [...published, posts[4]!] }]} />
      <PublishedMetrics rows={published} canEdit action={postMetricsAction} vista="metricas" />
      <IdeasBank ideas={posts.filter((p) => p.status === "IDEA")} hashtags={empty ? [] : [{ client: "Cliente Exemplo", tags: [{ tag: "#exemplo", count: 6 }, { tag: "#luanda", count: 4 }] }]} />
      <MonthlyReportView base="/dev/paineis" send={contentReportAction} report={{
        month, monthKey: monthKey(month),
        clients: empty ? [] : [{ client: "Cliente Exemplo", posts: published, totals: t, engagementPct: engagementPct(t.engagements, t.reach), byPlatform: [{ platform: "INSTAGRAM", count: 1 }] }],
        totals: { ...t, count: published.length, engagementPct: engagementPct(t.engagements, t.reach) },
      }} />
    </div>
  );
}

/** ADR-038: o indicador desenhado em cada estado (sem perguntar ao servidor: aqui não há sessão). */
function Phase9Live() {
  const states: { status: LiveStatus; elapsedMs: number; note: string }[] = [
    { status: "live", elapsedMs: 15_000, note: "Tudo bem: pergunta de 20 em 20 s" },
    { status: "slow", elapsedMs: 40_000, note: "A escuta da base caiu: recarrega a cada minuto" },
    { status: "pending", elapsedMs: 0, note: "Mudou, mas há um formulário a meio" },
    { status: "offline", elapsedMs: 0, note: "Sem rede: tenta de novo a 40, 80, 160 s" },
    { status: "idle", elapsedMs: 0, note: "15 min sem actividade: deixa de perguntar" },
    { status: "stopped", elapsedMs: 0, note: "Sessão terminada (401)" },
  ];
  return (
    <PanelCard title="Indicador de actualização" description="Fica por cima de cada painel e do Mapa de Fluxo. O estado vai sempre por escrito.">
      <ul className="flex flex-col divide-y divide-outline-variant/40">
        {states.map((s) => (
          <li key={s.status} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-body-sm text-on-surface-variant">{s.note}</span>
            <LiveIndicator status={s.status} elapsedMs={s.elapsedMs} />
          </li>
        ))}
      </ul>
    </PanelCard>
  );
}

function Phase8Flow({ now, empty }: { now: Date; empty: boolean }) {
  const at = (hours: number) => new Date(now.getTime() + hours * H);
  const transitions = [
    { at: at(-96), from: null, to: "BRIEFING" as const, cause: "LEAD_WON" as const, actor: "Comercial Exemplo" },
    { at: at(-72), from: "BRIEFING" as const, to: "PRE_PRODUCTION" as const, cause: "MANUAL" as const, actor: "Produtor Exemplo" },
    { at: at(-30), from: "PRE_PRODUCTION" as const, to: "PRODUCTION" as const, cause: "MANUAL" as const, actor: "Produtor Exemplo" },
    { at: at(-4), from: "PRODUCTION" as const, to: "POST_PRODUCTION" as const, cause: "EDIT_SENT" as const, actor: "Videógrafo Exemplo" },
  ];
  const project = { id: "p1", code: "EX-2026-1", name: "Exemplo: spot institucional", client: "Cliente Exemplo", status: "POST_PRODUCTION" as const, targetDate: at(120), transitions };
  const map: FlowMap = {
    project: empty ? null : { ...project, stages: flowStages(project), outsidePipeline: false },
    projectOptions: empty ? [] : [{ id: "p1", label: "EX-2026-1 · Exemplo: spot institucional" }, { id: "p2", label: "EX-2026-2 · Exemplo: sessão de produto" }],
    people: empty ? {} : {
      OWNER: ["Titular Exemplo"], ADMIN: ["Administrador Exemplo"], SALES: ["Comercial Exemplo"], PRODUCER: ["Produtor Exemplo"],
      VIDEOGRAPHER: ["Videógrafo Exemplo"], PHOTOGRAPHER: ["Fotógrafo Exemplo"], EDITOR: ["Editor Exemplo"], CONTENT_MANAGER: ["Conteúdo Exemplo"],
    },
    counts: empty
      ? { wonToProduce: 0, briefing: 0, activeProjects: 0, openShoots: 0, openEdits: 0, readyForContent: 0, readyToInvoice: 0, pendingApprovals: 0 }
      : { wonToProduce: 1, briefing: 2, activeProjects: 5, openShoots: 3, openEdits: 2, readyForContent: 1, readyToInvoice: 1, pendingApprovals: 2 },
  };
  return (
    <div className="flex flex-col gap-6">
      <PassToProduction now={now} vista="pipeline" action={startProductionAction} leads={empty ? [] : [
        { id: "L9", name: "Exemplo: negócio ganho", company: "Empresa Exemplo", closedAt: at(-20), client: null, hasEmail: false },
        { id: "L8", name: "Exemplo: renovação", company: null, closedAt: at(-50), client: "Cliente Exemplo", hasEmail: true },
      ]} />
      <ReadyToInvoice rows={empty ? [] : [{ id: "p3", code: "EX-2026-3", name: "Exemplo: campanha de Natal", client: "Cliente Exemplo", deliveredAt: at(-6) }]} />
      <FlowMapView map={map} />
    </div>
  );
}

/** Salários (ADR-039) com um membro em cada estado: creditado, autorizado, por autorizar e sem salário. */
function PayrollDemo({ month, now, empty }: { month: Date; now: Date; empty: boolean }) {
  const next = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1));
  const entry = (userId: string, kz: bigint, from: Date): SalaryEntry => ({ userId, amountMinor: kz * 100n, currency: "AOA", effectiveFrom: from, createdAt: now, setBy: "Titular Exemplo" });
  const members = empty ? [] : [
    { userId: "m1", name: "Colaborador Exemplo", role: "STAFF" as const },
    { userId: "m2", name: "Editor Exemplo", role: "EDITOR" as const },
    { userId: "m3", name: "Financeiro Exemplo", role: "FINANCE_MANAGER" as const },
    { userId: "m4", name: "Fotógrafo Exemplo", role: "PHOTOGRAPHER" as const },
  ];
  const history = empty ? [] : [entry("m1", 250_000n, month), entry("m2", 320_000n, month), entry("m3", 400_000n, month), entry("m2", 350_000n, next)];
  const payables = empty ? [] : [
    { id: "s1", payeeUserId: "m1", payee: "Colaborador Exemplo", status: "PAID" as const, amountMinor: 25_000_000n, currency: "AOA", paidAt: now },
    { id: "s3", payeeUserId: "m3", payee: "Financeiro Exemplo", status: "OPEN" as const, amountMinor: 40_000_000n, currency: "AOA", paidAt: null },
  ];
  const lines = payrollLines(members, history, payables, month);
  const totals = payrollTotals(lines);
  const names = new Map(members.map((m) => [m.userId, m.name]));
  return (
    <Payroll hrefFor={(m) => `/dev/paineis?mes=${m}`} setSalary={setSalaryAction} authorize={authorizePayrollAction} view={{
      month, current: month, lines, totals, financeManagers: [{ id: "m3", label: "Financeiro Exemplo" }],
      canAuthorize: totals.pendingCount > 0, inRange: true, dueDefault: lastDayOfMonth(month).toISOString().slice(0, 10),
      history: history.slice().reverse().map((h) => ({ ...h, name: names.get(h.userId) ?? h.userId })),
      salaryNow: members.map((m) => ({ userId: m.userId, now: history.find((h) => h.userId === m.userId && h.effectiveFrom.getTime() <= month.getTime()) ?? null, next: history.find((h) => h.userId === m.userId && h.effectiveFrom.getTime() > month.getTime()) ?? null })),
    }} />
  );
}
