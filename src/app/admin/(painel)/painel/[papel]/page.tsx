import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound, redirect } from "next/navigation";
import { type PanelView, openPanel } from "@/application/panels/open-panel";
import { loadMemberPanel } from "@/application/panels/work";
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import type { Permission, StaffRole } from "@/domain/identity/permissions";
import { PANEL_TITLE, panelPath, roleOfPanel } from "@/domain/panels/access";
import { type TaskTab, parseTaskTab } from "@/domain/panels/work";
import { panelDeps } from "@/infra/panels/panel-store";
import { workDeps } from "@/infra/panels/work-store";
import { Icon } from "../../../_components/panel/Icon";
import {
  ActivityTimeline, MemberHeader, MonthPerformanceCard, NotificationsPanel, ReportToOwner, type Shortcut, Shortcuts, TaskList,
} from "../../../_components/panel/member";
import { EmptyState, PanelCard } from "../../../_components/panel/primitives";
import { SupervisionBanner } from "../../../_components/panel/SupervisionBanner";
import { ROLE_LABELS } from "../../../_components/ui";
import { initials } from "../../../_lib/initials";
import { requireStaff } from "../../../_lib/guard";
import { requestContext } from "../../../_lib/request";
import { logWorkAction, markReadAction, reportAction, updateTaskStatusAction } from "./actions";

// Painel de cada papel (ADR-034, D1 e Fase 3). A decisão de acesso é do domínio (decidePanelAccess): o próprio
// painel, o de outro membro em supervisão (só leitura, registado no AuditLog), 403 ou 404. O conteúdo de cada
// painel chega nas fases 4 a 8. Fase 4: os elementos comuns (cabeçalho, «Reportar ao Titular», tarefas,
// «O que fiz hoje», notificações, atalhos e desempenho do mês); em supervisão, os mesmos só de leitura.

type Props = { params: Promise<{ papel: string }>; searchParams: Promise<{ membro?: string | string[]; tarefas?: string | string[] }> };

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

async function MemberPanel({ actor, view, name, tab }: { actor: Actor; view: Extract<PanelView, { kind: "own" | "supervise" }>; name: string; tab: TaskTab }) {
  const supervised = view.kind === "supervise";
  const deps = workDeps();
  const data = await loadMemberPanel(deps, actor, view);
  const now = deps.clock.now();
  const base = supervised ? panelPath(view.role, view.subject.userId) : panelPath(view.role);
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
