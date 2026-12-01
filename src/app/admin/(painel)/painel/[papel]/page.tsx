import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { forbidden, notFound, redirect } from "next/navigation";
import {
  ADMIN_VIEWS, ADMIN_VIEW_LABEL, type AdminView, loadAudit, loadBoard, loadCalendar, loadEquipment, loadMemberDirectory, parseAdminView,
} from "@/application/panels/admin-panel";
import {
  COMMAND_VIEWS, COMMAND_VIEW_LABEL, type CommandView, loadFeed, loadLiveTeam, loadOverview, loadPendingExpenses, loadPerformance, parseCommandView,
} from "@/application/panels/command-center";
import {
  CONTENT_VIEWS, CONTENT_VIEW_LABEL, type ContentView, loadContentPipeline, loadEditorialCalendar, loadIdeas, loadMonthlyReport, loadPublished,
  parseCalendarFilter, parseContentView,
} from "@/application/panels/content";
import {
  FINANCE_VIEWS, FINANCE_VIEW_LABEL, type FinanceView, loadFinanceOverview, loadInvoices, loadPayables, loadProfitability, parseFinanceView,
} from "@/application/panels/finance";
import { loadReadyToInvoice, loadWonToProduce, movesStages } from "@/application/panels/flow";
import { panelSignal } from "@/application/panels/live";
import { type PanelView, openPanel } from "@/application/panels/open-panel";
import {
  PRODUCTION_VIEWS, PRODUCTION_VIEW_LABEL, type ProductionRole, type ProductionView, isProductionRole, loadAttachableFiles, loadBrandAssets,
  loadEditQueue, loadEditors, loadEquipmentRequests, loadProductionProjects, loadShootForm, loadShoots, parseProductionView,
} from "@/application/panels/production";
import {
  type SalesView, loadFollowUps, loadSalesKpis, loadSalesPipeline, loadSalesTargets,
} from "@/application/panels/sales";
import { loadPayroll } from "@/application/panels/payroll";
import { loadMemberPanel } from "@/application/panels/work";
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import { type Permission, STAFF_ROLES, type StaffRole } from "@/domain/identity/permissions";
import { PANEL_SLUG, PANEL_TITLE, panelPath, roleOfPanel } from "@/domain/panels/access";
import { panelMailboxes } from "@/domain/panels/mailboxes";
import type { ShootKind } from "@/domain/panels/production";
import { type TaskTab, luandaDateKey, parseTaskTab } from "@/domain/panels/work";
import { adminDeps } from "@/infra/panels/admin-store";
import { commandDeps } from "@/infra/panels/command-store";
import { contentDeps } from "@/infra/panels/content-store";
import { financeDeps } from "@/infra/panels/finance-store";
import { flowDeps } from "@/infra/panels/flow-store";
import { panelDeps } from "@/infra/panels/panel-store";
import { productionDeps } from "@/infra/panels/production-store";
import { payrollDeps } from "@/infra/panels/payroll-store";
import { salesDeps } from "@/infra/panels/sales-store";
import { workDeps } from "@/infra/panels/work-store";
import { liveDeps } from "@/infra/realtime/panel-signal";
import { LiveRefresh } from "../../../_components/panel/LiveRefresh";
import { AuditTrail, CalendarAgenda, EquipmentInventory, MemberDirectory, NewTaskForm, TaskBoard } from "../../../_components/panel/admin";
import {
  AlertList, ApprovalQueue, CommandKpis, CommentToMember, LiveTeam, Pipeline, Ranking, ReportsInbox, RevenueVsCosts, TeamFeed, feedFilters,
} from "../../../_components/panel/command";
import {
  EditorialCalendar, IdeasBank, MonthlyReportView, NewIdeaForm, PostPipeline, PublishedMetrics, ReadyPieces, RecentlyPublished,
} from "../../../_components/panel/content";
import { PassToProduction, ReadyToInvoice } from "../../../_components/panel/flow";
import { CashFlowChart, FinanceKpis, FinanceReportForm, InvoiceList, Payables, Profitability } from "../../../_components/panel/finance";
import { Icon } from "../../../_components/panel/Icon";
import {
  ActivityTimeline, MemberHeader, MonthPerformanceCard, NotificationsPanel, ReportToOwner, type Shortcut, Shortcuts, TaskList,
} from "../../../_components/panel/member";
import { EmptyState, LinkTabs, PanelCard } from "../../../_components/panel/primitives";
import {
  EditQueue, EquipmentRequestQueue, EquipmentRequests, NewEditJobForm, NewShootForm, ProductionProjects, ShootList, TimeLog,
} from "../../../_components/panel/production";
import { Payroll } from "../../../_components/panel/payroll";
import { FollowUps, SalesKpiCards, SalesPipelineBoard, SalesTargets } from "../../../_components/panel/sales";
import { SupervisionBanner } from "../../../_components/panel/SupervisionBanner";
import { Alert, ROLE_LABELS } from "../../../_components/ui";
import { initials } from "../../../_lib/initials";
import { requireStaff } from "../../../_lib/guard";
import { requestContext } from "../../../_lib/request";
import { doneNotice } from "./done-notice";
import {
  advanceEditAction, advanceShootAction, attachShootFileAction, commentAction, createEditJobAction, createShootAction, createTaskAction,
  decideApprovalAction, decideEquipmentAction, decideExpenseAction, editVersionAction, favoriteAction, logTimeAction, logWorkAction,
  markReadAction, markReportReadAction, moveProjectStageAction, productionNoteAction, reassignTaskAction, reportAction, requestEquipmentAction, resolveCommentAction,
  reviewCommentAction, sendApprovedAction, sendToEditAction, setBudgetAction, toggleShootItemAction, updateTaskStatusAction,
} from "./actions";
import {
  addFollowUpAction, advancePostAction, claimLeadAction, completeFollowUpAction, contentReportAction, createIdeaAction, createPayableAction,
  decideFinanceExpenseAction, financeReportAction, leadValueAction, moveLeadAction, postMetricsAction, requestPieceAction, schedulePieceAction,
  authorizePayrollAction, setSalaryAction, setTargetAction, settlePayableAction, startProductionAction, updatePostAction,
} from "./business-actions";

// Painel de cada papel (ADR-034, D1 e Fase 3). A decisão de acesso é do domínio (decidePanelAccess): o próprio
// painel, o de outro membro em supervisão (só leitura, registado no AuditLog), 403 ou 404. O conteúdo de cada
// painel chega nas fases 4 a 8. Fase 4: os elementos comuns (cabeçalho, «Reportar ao Titular», tarefas,
// «O que fiz hoje», notificações, atalhos e desempenho do mês); em supervisão, os mesmos só de leitura.
// Fase 5: o painel do titular é o Centro de Comando e o do administrador tem o quadro de tarefas, o calendário,
// o equipamento, os membros e a auditoria, em separadores (?vista=); «O meu trabalho» é o painel comum. Em
// supervisão, quem supervisiona pode deixar um comentário à pessoa (chega-lhe às notificações).
// Fase 6 (ADR-035): os painéis do produtor, do fotógrafo, do videógrafo e do editor têm separadores próprios; o do
// administrador ganha as requisições de equipamento e o Centro de Comando a produção (com o orçamento). O registo de
// horas está no painel comum; o colaborador vê a faixa «Acesso restrito».
// Fase 7 (ADR-036): os painéis do financeiro, do comercial e do gestor de conteúdo, e as metas no Centro de Comando.
// Fase 8 (ADR-037): o comercial passa o negócio ganho a projecto; o produtor (e o titular) muda a fase um passo; o
// financeiro vê os «Prontos a facturar». O Mapa de Fluxo fica em /admin/painel/fluxo (rota própria).

type Query = {
  membro?: string | string[]; tarefas?: string | string[]; vista?: string | string[]; papel?: string | string[]; feito?: string | string[];
  mes?: string | string[]; cliente?: string | string[]; rede?: string | string[];
};
type Props = { params: Promise<{ papel: string }>; searchParams: Promise<Query> };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? undefined : v);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const role = roleOfPanel((await params).papel);
  return { title: role ? PANEL_TITLE[role] : "Painel" };
}

export default async function PanelPage(props: Props) {
  const { actor } = await requireStaff();
  // ADR-038: o sinal lê-se antes dos dados; uma mudança enquanto a página se desenha aparece na pergunta seguinte.
  const live = await panelSignal(liveDeps(), actor);
  return (
    <div className="flex flex-col gap-3">
      <LiveRefresh token={live.token} />
      <PanelContent {...props} />
    </div>
  );
}

async function PanelContent({ params, searchParams }: Props) {
  const { actor, session } = await requireStaff();
  const { papel } = await params;
  const query = await searchParams;
  // Dois `membro` no endereço não são um membro: vai como identificador inválido (404 ou 403).
  const membro = Array.isArray(query.membro) ? "" : query.membro;
  const view = await openPanel(panelDeps(), actor, papel, membro, await requestContext());

  switch (view.kind) {
    case "redirect": redirect(view.to);
    case "forbidden": forbidden();
    case "not_found": notFound();
    case "choose": return <ChooseMember role={view.role} members={view.members} />;
    case "own": {
      // Uma acção que tira o formulário da página (decidir, avançar um estado) confirma no endereço (?feito=), com texto fixo.
      const notice = doneNotice(query.feito);
      if (view.role === "OWNER") {
        return <CommandCenter actor={actor} view={view} name={session.user.name} vista={parseCommandView(one(query.vista))} papel={one(query.papel)} mes={one(query.mes)} tab={parseTaskTab(query.tarefas)} notice={notice} />;
      }
      if (view.role === "ADMIN") {
        return <AdminPanel actor={actor} view={view} name={session.user.name} vista={parseAdminView(one(query.vista))} tab={parseTaskTab(query.tarefas)} notice={notice} />;
      }
      if (isProductionRole(view.role)) {
        const role = view.role;
        return <ProductionPanel actor={actor} view={view} role={role} name={session.user.name} vista={parseProductionView(role, one(query.vista))} tab={parseTaskTab(query.tarefas)} notice={notice} />;
      }
      if (view.role === "FINANCE_MANAGER") {
        return <FinancePanel actor={actor} view={view} name={session.user.name} vista={parseFinanceView(one(query.vista))} tab={parseTaskTab(query.tarefas)} notice={notice} />;
      }
      if (view.role === "CONTENT_MANAGER") {
        const filter = { mes: one(query.mes), cliente: one(query.cliente), rede: one(query.rede) };
        return <ContentPanel actor={actor} view={view} name={session.user.name} vista={parseContentView(one(query.vista))} filter={filter} tab={parseTaskTab(query.tarefas)} notice={notice} />;
      }
      return (
        <>
          {notice ? <Alert kind="success">{notice}</Alert> : null}
          <MemberPanel actor={actor} view={view} name={session.user.name} tab={parseTaskTab(query.tarefas)} />
        </>
      );
    }
    case "supervise":
      return (
        <>
          <SupervisionBanner
            name={view.subject.name}
            roleLabel={ROLE_LABELS[view.role] ?? view.role}
            ownPanelHref={panelPath(actor.role as StaffRole)}
            financeHidden={!view.showFinance}
          />
          <MemberPanel actor={actor} view={view} name={view.subject.name} tab={parseTaskTab(query.tarefas)} />
          {scopeOf(actor, "panel:supervise") === "all" ? <CommentToMember action={commentAction} memberId={view.subject.userId} name={view.subject.name} /> : null}
        </>
      );
  }
}

/** Atalhos do próprio painel, pelas permissões de quem está na sessão (a página de destino volta a verificar). */
function shortcutsFor(actor: Actor): Shortcut[] {
  const can = (...p: Permission[]) => p.some((x) => scopeOf(actor, x) !== null);
  return [
    ...(can("lead:read") ? [{ href: "/admin/leads", label: "Pedidos", icon: "inbox" as const }] : []),
    ...(can("file:read", "file:upload") ? [{ href: "/admin/ficheiros", label: "Ficheiros", icon: "folder" as const }] : []),
    ...(can("deliverable:read") ? [{ href: "/admin/entregaveis", label: "Entregáveis", icon: "package" as const }] : []),
  ];
}

type OwnView = Extract<PanelView, { kind: "own" }>;

/** Cabeçalho e separadores dos painéis com vistas (titular e administrador). */
function ViewTabs<V extends string>({ views, labels, current, hrefFor }: { views: readonly V[]; labels: Readonly<Record<V, string>>; current: V; hrefFor: (v: V) => string }) {
  return <LinkTabs label="Vistas do painel" current={hrefFor(current)} items={views.map((v) => ({ href: hrefFor(v), label: labels[v] }))} />;
}

const noAccess = (title: string) => (
  <PanelCard title={title}>
    <EmptyState icon="shield" title="Sem acesso a esta vista" description="O seu papel não lê estes dados." />
  </PanelCard>
);

async function CommandCenter(props: { actor: Actor; view: OwnView; name: string; vista: CommandView; papel: string | undefined; mes: string | undefined; tab: TaskTab; notice: string | null }) {
  const { actor, view, name, vista, papel, mes, tab, notice } = props;
  const deps = commandDeps();
  const now = deps.clock.now();
  const base = panelPath("OWNER");
  const hrefFor = (v: CommandView) => (v === "geral" ? base : `${base}?vista=${v}`);
  const tabs = <ViewTabs views={COMMAND_VIEWS} labels={COMMAND_VIEW_LABEL} current={vista} hrefFor={hrefFor} />;
  if (vista === "trabalho") return <MemberPanel actor={actor} view={view} name={name} tab={tab} base={hrefFor("trabalho")} tabs={tabs} />;
  let body: ReactNode;
  switch (vista) {
    case "geral":
      body = <Overview actor={actor} now={now} />;
      break;
    case "equipa": {
      const team = await loadLiveTeam(deps, actor);
      body = team ? <LiveTeam members={team} now={now} /> : noAccess("Equipa ao vivo");
      break;
    }
    case "feed": {
      const role = papel ? roleOfPanel(papel) : null;
      const items = await loadFeed(deps, actor, role);
      const filterHref = (r: StaffRole | null) => (r ? `${hrefFor("feed")}&papel=${PANEL_SLUG[r]}` : hrefFor("feed"));
      body = items ? <TeamFeed items={items} filters={feedFilters(STAFF_ROLES, filterHref)} current={filterHref(role)} now={now} /> : noAccess("Actividade da equipa");
      break;
    }
    case "producao":
      body = <ProductionOverview actor={actor} now={now} vista="producao" />;
      break;
    case "desempenho": {
      const perf = await loadPerformance(deps, actor);
      body = (
        <div className="grid gap-6 xl:grid-cols-2">
          {perf.ranking ? <Ranking rows={perf.ranking} /> : noAccess("Ranking do mês")}
          {perf.revenueVsCosts ? <RevenueVsCosts months={perf.revenueVsCosts} /> : null}
        </div>
      );
      break;
    }
    case "metas": {
      const sd = salesDeps();
      const targets = await loadSalesTargets(sd, actor, mes);
      const current = new Date(Date.UTC(Number(luandaDateKey(now).slice(0, 4)), Number(luandaDateKey(now).slice(5, 7)) - 1, 1));
      body = targets
        ? <SalesTargets month={targets.month} sellers={targets.sellers} current={current} hrefFor={(m) => `${hrefFor("metas")}&mes=${m}`} action={setTargetAction} />
        : noAccess("Metas comerciais");
      break;
    }
    case "salarios": {
      const payroll = await loadPayroll(payrollDeps(), actor, mes);
      body = payroll
        ? <Payroll view={payroll} hrefFor={(m) => `${hrefFor("salarios")}&mes=${m}`} setSalary={setSalaryAction} authorize={authorizePayrollAction} />
        : noAccess("Salários");
      break;
    }
  }
  return (
    <div className="flex flex-col gap-6">
      <MemberHeader name={name} roleLabel={ROLE_LABELS.OWNER ?? "Titular"} panelTitle={PANEL_TITLE.OWNER} supervised={false} linkedToOwner={false} lastActivityAt={null} now={now} mailboxes={panelMailboxes("OWNER", { own: true })}>
        <Shortcuts items={shortcutsFor(actor)} />
      </MemberHeader>
      {tabs}
      {notice ? <Alert kind="success">{notice}</Alert> : null}
      {body}
    </div>
  );
}

async function Overview({ actor, now }: { actor: Actor; now: Date }) {
  const data = await loadOverview(commandDeps(), actor);
  return (
    <>
      <AlertList alerts={data.alerts} />
      <CommandKpis kpis={data.kpis} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ApprovalQueue
          approvals={data.approvals} expenses={data.expenses} actorId={actor.userId} now={now}
          decideApproval={decideApprovalAction} decideExpense={decideExpenseAction}
        />
        {data.reports ? <ReportsInbox reports={data.reports} now={now} markRead={markReportReadAction} /> : null}
      </div>
      {data.pipeline ? <Pipeline stages={data.pipeline} /> : null}
    </>
  );
}

async function AdminPanel({ actor, view, name, vista, tab, notice }: { actor: Actor; view: OwnView; name: string; vista: AdminView; tab: TaskTab; notice: string | null }) {
  const deps = adminDeps();
  const now = deps.clock.now();
  const base = panelPath("ADMIN");
  const hrefFor = (v: AdminView) => (v === "tarefas" ? base : `${base}?vista=${v}`);
  const tabs = <ViewTabs views={ADMIN_VIEWS} labels={ADMIN_VIEW_LABEL} current={vista} hrefFor={hrefFor} />;
  if (vista === "trabalho") return <MemberPanel actor={actor} view={view} name={name} tab={tab} base={hrefFor("trabalho")} tabs={tabs} />;
  let body;
  switch (vista) {
    case "tarefas": {
      const board = await loadBoard(deps, actor);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(now);
      body = board ? (
        <>
          <AlertList alerts={board.alerts} />
          {board.members ? <NewTaskForm action={createTaskAction} members={board.members} projects={board.projects} today={today} /> : null}
          <TaskBoard board={board} now={now} reassign={reassignTaskAction} />
        </>
      ) : noAccess("Tarefas da equipa");
      break;
    }
    case "calendario": {
      const days = await loadCalendar(deps, actor);
      body = days ? <CalendarAgenda days={days} total={days.reduce((n, d) => n + d.items.length, 0)} /> : noAccess("Calendário");
      break;
    }
    case "equipamento": {
      const items = await loadEquipment(deps, actor);
      body = items ? <EquipmentInventory items={items} now={now} /> : noAccess("Inventário de equipamento");
      break;
    }
    case "pedidos": {
      const { toDecide } = await loadEquipmentRequests(productionDeps(), actor);
      body = toDecide ? <EquipmentRequestQueue rows={toDecide} actorId={actor.userId} decide={decideEquipmentAction} vista="pedidos" /> : noAccess("Requisições de equipamento");
      break;
    }
    case "equipa": {
      const rows = await loadMemberDirectory(deps, actor);
      body = rows ? <MemberDirectory rows={rows} now={now} /> : noAccess("Membros da equipa");
      break;
    }
    case "auditoria": {
      const rows = await loadAudit(deps, actor);
      body = rows ? <AuditTrail rows={rows} /> : noAccess("Registo de auditoria");
      break;
    }
  }
  return (
    <div className="flex flex-col gap-6">
      <MemberHeader name={name} roleLabel={ROLE_LABELS.ADMIN ?? "Administrador"} panelTitle={PANEL_TITLE.ADMIN} supervised={false} linkedToOwner lastActivityAt={null} now={now} mailboxes={panelMailboxes("ADMIN", { own: true })}>
        <Shortcuts items={shortcutsFor(actor)} />
      </MemberHeader>
      {tabs}
      {notice ? <Alert kind="success">{notice}</Alert> : null}
      {body}
    </div>
  );
}

async function MemberPanel(props: { actor: Actor; view: Extract<PanelView, { kind: "own" | "supervise" }>; name: string; tab: TaskTab; base?: string; tabs?: ReactNode }) {
  const { actor, view, name, tab } = props;
  const supervised = view.kind === "supervise";
  const deps = workDeps();
  const data = await loadMemberPanel(deps, actor, view);
  const now = deps.clock.now();
  const base = props.base ?? (supervised ? panelPath(view.role, view.subject.userId) : panelPath(view.role));
  const hrefFor = (t: TaskTab) => (t === "hoje" ? base : `${base}${base.includes("?") ? "&" : "?"}tarefas=${t}`);
  const shortcuts = supervised ? [] : shortcutsFor(actor);

  return (
    <div className="flex flex-col gap-6">
      <MemberHeader
        name={name}
        roleLabel={ROLE_LABELS[view.role] ?? view.role}
        panelTitle={PANEL_TITLE[view.role]}
        supervised={supervised}
        linkedToOwner={view.role !== "OWNER"}
        lastActivityAt={data.lastActivityAt}
        now={now}
        mailboxes={panelMailboxes(view.role, { own: !supervised })}
      >
        {shortcuts.length > 0 ? <Shortcuts items={shortcuts} /> : null}
      </MemberHeader>
      {props.tabs}

      {data.can.report ? <ReportToOwner action={reportAction} files={data.files} /> : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          {data.tasks ? (
            <TaskList
              tasks={data.tasks}
              tab={tab}
              hrefFor={hrefFor}
              now={now}
              supervised={supervised}
              update={data.can.updateTasks ? { action: updateTaskStatusAction, canCancel: scopeOf(actor, "task:assign") === "all" } : undefined}
            />
          ) : null}
          {data.today ? <ActivityTimeline items={data.today} supervised={supervised} logAction={data.can.logWork ? logWorkAction : undefined} /> : null}
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          {data.notifications ? <NotificationsPanel items={data.notifications.items} unread={data.notifications.unread} markRead={markReadAction} now={now} /> : null}
          {data.time ? (
            <div id="horas" className="scroll-mt-24">
              <TimeLog time={data.time} action={data.can.logTime ? logTimeAction : undefined} today={luandaDateKey(now)} supervised={supervised} />
            </div>
          ) : null}
          {data.tasks ? <MonthPerformanceCard performance={data.tasks.performance} supervised={supervised} /> : null}
          {!data.tasks && !data.today ? (
            <PanelCard title="O trabalho desta pessoa">
              <EmptyState icon="tasks" title="Sem acesso a este trabalho" description="O seu papel não lê as tarefas nem o registo desta pessoa." />
            </PanelCard>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ── Fase 7: painéis de negócio (ADR-036) ──────────────────────────────────────────────────────

/** Cabeçalho, separadores e aviso comuns aos painéis com vistas. */
function PanelFrame({ actor, role, name, now, tabs, notice, children }: { actor: Actor; role: StaffRole; name: string; now: Date; tabs: ReactNode; notice: string | null; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <MemberHeader name={name} roleLabel={ROLE_LABELS[role] ?? role} panelTitle={PANEL_TITLE[role]} supervised={false} linkedToOwner lastActivityAt={null} now={now} mailboxes={panelMailboxes(role, { own: true })}>
        <Shortcuts items={shortcutsFor(actor)} />
      </MemberHeader>
      {tabs}
      {notice ? <Alert kind="success">{notice}</Alert> : null}
      {children}
    </div>
  );
}

async function FinancePanel({ actor, view, name, vista, tab, notice }: { actor: Actor; view: OwnView; name: string; vista: FinanceView; tab: TaskTab; notice: string | null }) {
  const deps = financeDeps();
  const now = deps.clock.now();
  const base = panelPath("FINANCE_MANAGER");
  const hrefFor = (v: FinanceView) => (v === "geral" ? base : `${base}?vista=${v}`);
  const tabs = <ViewTabs views={FINANCE_VIEWS} labels={FINANCE_VIEW_LABEL} current={vista} hrefFor={hrefFor} />;
  if (vista === "trabalho") return <MemberPanel actor={actor} view={view} name={name} tab={tab} base={hrefFor("trabalho")} tabs={tabs} />;
  let body: ReactNode;
  switch (vista) {
    case "geral": {
      const data = await loadFinanceOverview(deps, actor);
      const ready = await loadReadyToInvoice(flowDeps(), actor);
      body = data ? (
        <>
          <FinanceReportForm action={financeReportAction} />
          <FinanceKpis kpis={data.kpis} />
          {ready ? <ReadyToInvoice rows={ready} /> : null}
          <CashFlowChart weeks={data.cashflow} otherCurrencies={data.otherCurrencies} />
        </>
      ) : noAccess("Visão geral financeira");
      break;
    }
    case "facturas": {
      const rows = await loadInvoices(deps, actor);
      const ready = await loadReadyToInvoice(flowDeps(), actor);
      body = rows ? (
        <>
          {ready ? <ReadyToInvoice rows={ready} /> : null}
          <InvoiceList rows={rows} now={now} />
        </>
      ) : noAccess("Facturas");
      break;
    }
    case "pagar": {
      const data = await loadPayables(deps, actor);
      body = data ? <Payables {...data} today={luandaDateKey(now)} create={createPayableAction} settle={settlePayableAction} vista={vista} /> : noAccess("Contas a pagar");
      break;
    }
    case "despesas": {
      const expenses = await loadPendingExpenses(commandDeps(), actor);
      body = expenses ? (
        <ApprovalQueue approvals={null} expenses={expenses} actorId={actor.userId} now={now} decideApproval={decideFinanceExpenseAction} decideExpense={decideFinanceExpenseAction} />
      ) : noAccess("Despesas por aprovar");
      break;
    }
    case "rentabilidade": {
      const data = await loadProfitability(deps, actor);
      body = data ? <Profitability projects={data.projects} clients={data.clients} /> : noAccess("Rentabilidade");
      break;
    }
    // ADR-040: o papel junta o comercial.
    case "pipeline":
    case "seguimento":
      body = <SalesViews actor={actor} vista={vista} now={now} />;
      break;
  }
  return <PanelFrame actor={actor} role="FINANCE_MANAGER" name={name} now={now} tabs={tabs} notice={notice}>{body}</PanelFrame>;
}

/** Os separadores comerciais do painel financeiro e comercial (ADR-040): indicadores, pipeline e follow-ups. */
async function SalesViews({ actor, vista, now }: { actor: Actor; vista: Exclude<SalesView, "trabalho">; now: Date }) {
  const deps = salesDeps();
  const kpis = await loadSalesKpis(deps, actor);
  let body: ReactNode;
  switch (vista) {
    case "pipeline": {
      const pipeline = await loadSalesPipeline(deps, actor);
      const won = await loadWonToProduce(flowDeps(), actor);
      body = pipeline ? (
        <>
          {won ? <PassToProduction leads={won} action={startProductionAction} now={now} vista={vista} /> : null}
          <SalesPipelineBoard pipeline={pipeline} now={now} actions={{ move: moveLeadAction, value: leadValueAction, claim: claimLeadAction }} vista={vista} />
        </>
      ) : noAccess("Pipeline comercial");
      break;
    }
    case "seguimento": {
      const data = await loadFollowUps(deps, actor);
      body = data
        ? <FollowUps followUps={data.followUps} leads={data.leads} pendingProposals={data.pendingProposals} now={now} actions={{ add: addFollowUpAction, complete: completeFollowUpAction }} vista={vista} />
        : noAccess("Follow-ups");
      break;
    }
  }
  return (
    <>
      {kpis ? <SalesKpiCards kpis={kpis.kpis} withValues={kpis.withValues} /> : null}
      {body}
    </>
  );
}

async function ContentPanel(props: { actor: Actor; view: OwnView; name: string; vista: ContentView; filter: { mes?: string | undefined; cliente?: string | undefined; rede?: string | undefined }; tab: TaskTab; notice: string | null }) {
  const { actor, view, name, vista, filter, tab, notice } = props;
  const deps = contentDeps();
  const now = deps.clock.now();
  const base = panelPath("CONTENT_MANAGER");
  const hrefFor = (v: ContentView) => (v === "pipeline" ? base : `${base}?vista=${v}`);
  const tabs = <ViewTabs views={CONTENT_VIEWS} labels={CONTENT_VIEW_LABEL} current={vista} hrefFor={hrefFor} />;
  if (vista === "trabalho") return <MemberPanel actor={actor} view={view} name={name} tab={tab} base={hrefFor("trabalho")} tabs={tabs} />;
  let body: ReactNode;
  switch (vista) {
    case "pipeline": {
      const data = await loadContentPipeline(deps, actor);
      body = data ? (
        <>
          {data.can.create ? <NewIdeaForm clients={data.clients} action={createIdeaAction} vista={vista} /> : null}
          {data.ready ? <ReadyPieces pieces={data.ready} clients={data.clients} now={now} action={schedulePieceAction} vista={vista} /> : null}
          <PostPipeline posts={data.posts} can={data.can} producers={data.producers} now={now} actions={{ advance: advancePostAction, update: updatePostAction, request: requestPieceAction }} vista={vista} />
          <RecentlyPublished rows={data.recentlyPublished} />
        </>
      ) : noAccess("Publicações");
      break;
    }
    case "calendario": {
      const cal = await loadEditorialCalendar(deps, actor, parseCalendarFilter(filter, now));
      body = cal ? (
        <EditorialCalendar base={base} monthKey={cal.monthKey} month={cal.filter.month} clientId={cal.filter.clientId} platform={cal.filter.platform} clients={cal.clients} days={cal.days} total={cal.total} />
      ) : noAccess("Calendário editorial");
      break;
    }
    case "metricas": {
      const data = await loadPublished(deps, actor);
      body = data ? <PublishedMetrics rows={data.rows} canEdit={data.canEdit} action={postMetricsAction} vista={vista} /> : noAccess("Métricas");
      break;
    }
    case "ideias": {
      const data = await loadIdeas(deps, actor);
      body = data ? <IdeasBank ideas={data.ideas} hashtags={data.hashtags} /> : noAccess("Ideias");
      break;
    }
    case "relatorio": {
      const report = await loadMonthlyReport(deps, actor, filter.mes, null);
      body = report ? <MonthlyReportView report={report} base={base} send={contentReportAction} /> : noAccess("Relatório mensal");
      break;
    }
    // ADR-040: o papel junta o fotógrafo e o colaborador; vê só as sessões em que está escalado.
    case "sessoes":
      body = <ShootsSection actor={actor} kinds={ALL_KINDS} now={now} vista={vista} title="As minhas sessões" />;
      break;
    case "equipamento":
      body = <EquipmentViews actor={actor} kinds={ALL_KINDS} now={now} vista={vista} />;
      break;
  }
  return <PanelFrame actor={actor} role="CONTENT_MANAGER" name={name} now={now} tabs={tabs} notice={notice}>{body}</PanelFrame>;
}

// ── Fase 6: painéis de produção ───────────────────────────────────────────────────────────────

const ALL_KINDS: readonly ShootKind[] = ["PHOTO", "VIDEO"];
const KINDS_OF: Readonly<Record<ProductionRole, readonly ShootKind[]>> = { PRODUCER: ALL_KINDS };

async function ProductionPanel(props: { actor: Actor; view: OwnView; role: ProductionRole; name: string; vista: ProductionView; tab: TaskTab; notice: string | null }) {
  const { actor, view, role, name, vista, tab, notice } = props;
  const deps = productionDeps();
  const now = deps.clock.now();
  const base = panelPath(role);
  const views: readonly ProductionView[] = PRODUCTION_VIEWS[role];
  const hrefFor = (v: ProductionView) => (v === views[0] ? base : `${base}?vista=${v}`);
  const tabs = <ViewTabs views={views} labels={PRODUCTION_VIEW_LABEL} current={vista} hrefFor={hrefFor} />;
  if (vista === "trabalho") return <MemberPanel actor={actor} view={view} name={name} tab={tab} base={hrefFor("trabalho")} tabs={tabs} />;
  const all = (p: Permission) => scopeOf(actor, p) === "all";
  let body: ReactNode;
  switch (vista) {
    case "producao": {
      const overview = await loadProductionProjects(deps, actor);
      const form = await loadShootForm(deps, actor);
      body = (
        <>
          {form ? <NewShootForm action={createShootAction} form={form} now={now} vista={vista} /> : null}
          {overview.projects ? <ProductionProjects projects={overview.projects} canSeeBudget={overview.canSeeBudget} now={now} vista={vista} moveStage={movesStages(actor) ? moveProjectStageAction : undefined} /> : noAccess("Projectos em produção")}
          <ShootsSection actor={actor} kinds={KINDS_OF[role]} now={now} vista={vista} title="Próximas sessões" />
        </>
      );
      break;
    }
    case "sessoes": {
      const form = role === "PRODUCER" ? await loadShootForm(deps, actor) : null;
      body = (
        <>
          {form ? <NewShootForm action={createShootAction} form={form} now={now} vista={vista} /> : null}
          <ShootsSection actor={actor} kinds={KINDS_OF[role]} now={now} vista={vista} title="Sessões e captações" />
        </>
      );
      break;
    }
    case "edicao": {
      const jobs = await loadEditQueue(deps, actor);
      const projectIds = (jobs ?? []).map((j) => j.project.id);
      const files = await loadAttachableFiles(deps, actor, projectIds);
      const brand = await loadBrandAssets(deps, actor, projectIds);
      const form = all("production:assign") ? await loadShootForm(deps, actor) : null;
      const editors = form ? await loadEditors(deps, actor) : null;
      const brandMap = brand ? new Map(brand.map((b) => [b.projectId, b.files])) : null;
      body = (
        <>
          {form && editors ? <NewEditJobForm action={createEditJobAction} projects={form.projects} editors={editors} vista={vista} /> : null}
          {jobs ? (
            <EditQueue
              title="Fila de edição"
              description="Por prazo. Cada versão (V1, V2…) é um ficheiro já enviado do projecto; os comentários levam timecode."
              jobs={jobs} now={now} vista={vista} files={files} brand={brandMap}
              canCancel={all("production:assign")}
              canEdit={(j) => all("production:update") || j.editor?.userId === actor.userId}
              actions={{ advance: advanceEditAction, version: editVersionAction, comment: reviewCommentAction, resolve: resolveCommentAction, sendApproved: sendApprovedAction }}
              empty={<EmptyState icon="video" title="Fila vazia" description="Os trabalhos enviados das sessões ou criados aqui aparecem por prazo." />}
            />
          ) : noAccess("Fila de edição")}
        </>
      );
      break;
    }
    case "equipamento":
      body = <EquipmentViews actor={actor} kinds={KINDS_OF[role]} now={now} vista={vista} />;
      break;
  }
  return (
    <div className="flex flex-col gap-6">
      <MemberHeader name={name} roleLabel={ROLE_LABELS[role] ?? role} panelTitle={PANEL_TITLE[role]} supervised={false} linkedToOwner lastActivityAt={null} now={now} mailboxes={panelMailboxes(role, { own: true })}>
        <Shortcuts items={shortcutsFor(actor)} />
      </MemberHeader>
      {tabs}
      {notice ? <Alert kind="success">{notice}</Alert> : null}
      {body}
    </div>
  );
}

/** Requisições de equipamento: as que a pessoa decide (se decide) e as suas, ligadas às sessões que ainda vêm. */
async function EquipmentViews({ actor, kinds, now, vista }: { actor: Actor; kinds: readonly ShootKind[]; now: Date; vista: string }) {
  const deps = productionDeps();
  const reqs = await loadEquipmentRequests(deps, actor);
  const shoots = (await loadShoots(deps, actor, kinds)) ?? [];
  const options = shoots.filter((s) => s.status !== "CANCELLED" && s.endsAt > now).map((s) => ({ id: s.id, label: `${s.title} (${s.project.code})` }));
  return (
    <>
      {reqs.toDecide ? <EquipmentRequestQueue rows={reqs.toDecide} actorId={actor.userId} decide={decideEquipmentAction} vista={vista} /> : null}
      {reqs.mine ? <EquipmentRequests mine={reqs.mine} equipment={reqs.equipment} shoots={options} now={now} request={requestEquipmentAction} /> : noAccess("Requisição de equipamento")}
    </>
  );
}

/** As sessões que esta pessoa vê (todas, ou as da sua equipa), com as acções que pode usar. */
async function ShootsSection({ actor, kinds, now, vista, title }: { actor: Actor; kinds: readonly ShootKind[]; now: Date; vista: string; title: string }) {
  const deps = productionDeps();
  const shoots = await loadShoots(deps, actor, kinds);
  if (!shoots) return noAccess(title);
  const files = await loadAttachableFiles(deps, actor, shoots.filter((s) => s.status !== "CANCELLED").map((s) => s.project.id));
  const editors = shoots.some((s) => s.status === "SELECTED" || s.status === "BACKED_UP") ? await loadEditors(deps, actor) : null;
  const assign = scopeOf(actor, "production:assign") === "all";
  return (
    <ShootList
      title={title}
      description="De ontem em diante, mais as que ainda não acabaram. Abra uma sessão para a shot list, a checklist, os ficheiros e as notas."
      shoots={shoots} now={now} vista={vista} files={files} editors={editors} canCancel={assign}
      actions={{ advance: advanceShootAction, toggleItem: toggleShootItemAction, attachFile: attachShootFileAction, favorite: favoriteAction, note: productionNoteAction, sendToEdit: sendToEditAction }}
      empty={<EmptyState icon="camera" title="Sem sessões marcadas" description={assign ? "Crie uma folha de produção para agendar a primeira." : "Quando o produtor o escalar para uma sessão, aparece aqui e recebe um aviso."} />}
    />
  );
}

/** Centro de Comando › Produção: os projectos com o orçamento (que o titular define) e os pedidos de equipamento. */
async function ProductionOverview({ actor, now, vista }: { actor: Actor; now: Date; vista: string }) {
  const deps = productionDeps();
  const overview = await loadProductionProjects(deps, actor);
  const { toDecide } = await loadEquipmentRequests(deps, actor);
  const canSet = scopeOf(actor, "production:budget") === "all" && scopeOf(actor, "finance:amounts") === "all";
  return (
    <>
      {overview.projects ? (
        <ProductionProjects projects={overview.projects} canSeeBudget={overview.canSeeBudget} now={now} vista={vista} setBudget={canSet ? setBudgetAction : undefined} moveStage={movesStages(actor) ? moveProjectStageAction : undefined} />
      ) : noAccess("Projectos em produção")}
      {toDecide ? <EquipmentRequestQueue rows={toDecide} actorId={actor.userId} decide={decideEquipmentAction} vista={vista} /> : null}
    </>
  );
}

function ChooseMember({ role, members }: { role: StaffRole; members: readonly { userId: string; name: string }[] }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <p className="text-label-ui uppercase tracking-widest text-primary">Supervisão</p>
        <h1 className="font-display text-headline-lg text-on-surface">{PANEL_TITLE[role]}</h1>
        <p className="text-body-sm text-on-surface-variant">Escolha de quem quer ver o painel. Abre só de leitura e fica registado.</p>
      </div>
      <PanelCard title={`${ROLE_LABELS[role]}: membros activos`}>
        {members.length === 0 ? (
          <EmptyState icon="users" title="Ainda não há membros com este papel" description="Os convites estão em «Equipa»." />
        ) : (
          <ul className="flex flex-col gap-2">
            {members.map((m) => (
              <li key={m.userId}>
                <Link
                  href={panelPath(role, m.userId)}
                  className="flex min-h-11 items-center gap-3 rounded-xl border border-outline-variant/60 px-3 py-2 text-on-surface hover:bg-surface-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-highest text-label-ui text-primary">{initials(m.name)}</span>
                  <span className="min-w-0 flex-1 truncate">{m.name}</span>
                  <Icon name="eye" className="size-5 text-outline" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
    </div>
  );
}
