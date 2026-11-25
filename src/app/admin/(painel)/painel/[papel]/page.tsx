import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { forbidden, notFound, redirect } from "next/navigation";
import {
  ADMIN_VIEWS, ADMIN_VIEW_LABEL, type AdminView, loadAudit, loadBoard, loadCalendar, loadEquipment, loadMemberDirectory, parseAdminView,
} from "@/application/panels/admin-panel";
import {
  COMMAND_VIEWS, COMMAND_VIEW_LABEL, type CommandView, loadFeed, loadLiveTeam, loadOverview, loadPerformance, parseCommandView,
} from "@/application/panels/command-center";
import { type PanelView, openPanel } from "@/application/panels/open-panel";
import { loadMemberPanel } from "@/application/panels/work";
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import { type Permission, STAFF_ROLES, type StaffRole } from "@/domain/identity/permissions";
import { PANEL_SLUG, PANEL_TITLE, panelPath, roleOfPanel } from "@/domain/panels/access";
import { type TaskTab, parseTaskTab } from "@/domain/panels/work";
import { adminDeps } from "@/infra/panels/admin-store";
import { commandDeps } from "@/infra/panels/command-store";
import { panelDeps } from "@/infra/panels/panel-store";
import { workDeps } from "@/infra/panels/work-store";
import { AuditTrail, CalendarAgenda, EquipmentInventory, MemberDirectory, NewTaskForm, TaskBoard } from "../../../_components/panel/admin";
import {
  AlertList, ApprovalQueue, CommandKpis, CommentToMember, LiveTeam, Pipeline, Ranking, ReportsInbox, RevenueVsCosts, TeamFeed, feedFilters,
} from "../../../_components/panel/command";
import { Icon } from "../../../_components/panel/Icon";
import {
  ActivityTimeline, MemberHeader, MonthPerformanceCard, NotificationsPanel, ReportToOwner, type Shortcut, Shortcuts, TaskList,
} from "../../../_components/panel/member";
import { EmptyState, LinkTabs, PanelCard } from "../../../_components/panel/primitives";
import { SupervisionBanner } from "../../../_components/panel/SupervisionBanner";
import { Alert, ROLE_LABELS } from "../../../_components/ui";
import { initials } from "../../../_lib/initials";
import { requireStaff } from "../../../_lib/guard";
import { requestContext } from "../../../_lib/request";
import { doneNotice } from "./done-notice";
import {
  commentAction, createTaskAction, decideApprovalAction, decideExpenseAction, logWorkAction, markReadAction, markReportReadAction,
  reassignTaskAction, reportAction, updateTaskStatusAction,
} from "./actions";

// Painel de cada papel (ADR-034, D1 e Fase 3). A decisão de acesso é do domínio (decidePanelAccess): o próprio
// painel, o de outro membro em supervisão (só leitura, registado no AuditLog), 403 ou 404. O conteúdo de cada
// painel chega nas fases 4 a 8. Fase 4: os elementos comuns (cabeçalho, «Reportar ao Titular», tarefas,
// «O que fiz hoje», notificações, atalhos e desempenho do mês); em supervisão, os mesmos só de leitura.
// Fase 5: o painel do titular é o Centro de Comando e o do administrador tem o quadro de tarefas, o calendário,
// o equipamento, os membros e a auditoria, em separadores (?vista=); «O meu trabalho» é o painel comum. Em
// supervisão, quem supervisiona pode deixar um comentário à pessoa (chega-lhe às notificações).

type Query = { membro?: string | string[]; tarefas?: string | string[]; vista?: string | string[]; papel?: string | string[]; feito?: string | string[] };
type Props = { params: Promise<{ papel: string }>; searchParams: Promise<Query> };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? undefined : v);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const role = roleOfPanel((await params).papel);
  return { title: role ? PANEL_TITLE[role] : "Painel" };
}

export default async function PanelPage({ params, searchParams }: Props) {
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
    case "own":
      if (view.role === "OWNER") {
        // Decidir tira o pedido da fila: a confirmação vem no endereço (?feito=), com texto fixo.
        const notice = doneNotice(query.feito);
        return <CommandCenter actor={actor} view={view} name={session.user.name} vista={parseCommandView(one(query.vista))} papel={one(query.papel)} tab={parseTaskTab(query.tarefas)} notice={notice} />;
      }
      if (view.role === "ADMIN") {
        return <AdminPanel actor={actor} view={view} name={session.user.name} vista={parseAdminView(one(query.vista))} tab={parseTaskTab(query.tarefas)} />;
      }
      return <MemberPanel actor={actor} view={view} name={session.user.name} tab={parseTaskTab(query.tarefas)} />;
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

async function CommandCenter({ actor, view, name, vista, papel, tab, notice }: { actor: Actor; view: OwnView; name: string; vista: CommandView; papel: string | undefined; tab: TaskTab; notice: string | null }) {
  const deps = commandDeps();
  const now = deps.clock.now();
  const base = panelPath("OWNER");
  const hrefFor = (v: CommandView) => (v === "geral" ? base : `${base}?vista=${v}`);
  const tabs = <ViewTabs views={COMMAND_VIEWS} labels={COMMAND_VIEW_LABEL} current={vista} hrefFor={hrefFor} />;
  if (vista === "trabalho") return <MemberPanel actor={actor} view={view} name={name} tab={tab} base={hrefFor("trabalho")} tabs={tabs} />;
  let body;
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
  }
  return (
    <div className="flex flex-col gap-6">
      <MemberHeader name={name} roleLabel={ROLE_LABELS.OWNER ?? "Titular"} panelTitle={PANEL_TITLE.OWNER} supervised={false} linkedToOwner={false} lastActivityAt={null} now={now}>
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

async function AdminPanel({ actor, view, name, vista, tab }: { actor: Actor; view: OwnView; name: string; vista: AdminView; tab: TaskTab }) {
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
      <MemberHeader name={name} roleLabel={ROLE_LABELS.ADMIN ?? "Administrador"} panelTitle={PANEL_TITLE.ADMIN} supervised={false} linkedToOwner lastActivityAt={null} now={now}>
        <Shortcuts items={shortcutsFor(actor)} />
      </MemberHeader>
      {tabs}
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
