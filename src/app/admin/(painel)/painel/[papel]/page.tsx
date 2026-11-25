import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound, redirect } from "next/navigation";
import { openPanel } from "@/application/panels/open-panel";
import type { StaffRole } from "@/domain/identity/permissions";
import { PANEL_TITLE, panelPath, roleOfPanel } from "@/domain/panels/access";
import { panelDeps } from "@/infra/panels/panel-store";
import { Icon } from "../../../_components/panel/Icon";
import { EmptyState, PanelCard } from "../../../_components/panel/primitives";
import { SupervisionBanner } from "../../../_components/panel/SupervisionBanner";
import { ROLE_LABELS } from "../../../_components/ui";
import { initials } from "../../../_lib/initials";
import { requireStaff } from "../../../_lib/guard";
import { requestContext } from "../../../_lib/request";

// Painel de cada papel (ADR-034, D1 e Fase 3). A decisão de acesso é do domínio (decidePanelAccess): o próprio
// painel, o de outro membro em supervisão (só leitura, registado no AuditLog), 403 ou 404. O conteúdo de cada
// painel chega nas fases 4 a 8; até lá, estados vazios honestos.

type Props = { params: Promise<{ papel: string }>; searchParams: Promise<{ membro?: string | string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const role = roleOfPanel((await params).papel);
  return { title: role ? PANEL_TITLE[role] : "Painel" };
}

export default async function PanelPage({ params, searchParams }: Props) {
  const { actor, session } = await requireStaff();
  const { papel } = await params;
  const raw = (await searchParams).membro;
  // Dois `membro` no endereço não são um membro: vai como identificador inválido (404 ou 403).
  const membro = Array.isArray(raw) ? "" : raw;
  const view = await openPanel(panelDeps(), actor, papel, membro, await requestContext());

  switch (view.kind) {
    case "redirect": redirect(view.to);
    case "forbidden": forbidden();
    case "not_found": notFound();
    case "choose": return <ChooseMember role={view.role} members={view.members} />;
    case "own":
      return <PanelBody role={view.role} name={session.user.name} />;
    case "supervise":
      return (
        <>
          <SupervisionBanner
            name={view.subject.name}
            roleLabel={ROLE_LABELS[view.role] ?? view.role}
            ownPanelHref={panelPath(actor.role as StaffRole)}
            financeHidden={!view.showFinance}
          />
          <PanelBody role={view.role} name={view.subject.name} supervised />
        </>
      );
  }
}

function PanelBody({ role, name, supervised = false }: { role: StaffRole; name: string; supervised?: boolean }) {
  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-center gap-4">
        <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-surface-highest font-display text-headline-sm text-primary">
          {initials(name)}
        </span>
        <div className="flex min-w-0 flex-col">
          <p className="text-label-ui uppercase tracking-widest text-primary">{PANEL_TITLE[role]}</p>
          <h1 className="font-display text-headline-lg text-on-surface">{supervised ? name : `Olá, ${name.split(" ")[0]}`}</h1>
          <p className="text-body-sm text-on-surface-variant">{ROLE_LABELS[role]}</p>
        </div>
      </header>
      <PanelCard title={supervised ? "O trabalho desta pessoa" : "O seu trabalho"}>
        <EmptyState
          icon="tasks"
          title="Ainda não há nada neste painel"
          description={supervised
            ? "As tarefas, o registo do dia e os reportes desta pessoa vão aparecer aqui."
            : "As suas tarefas, o registo do dia e os reportes ao titular vão aparecer aqui."}
        />
      </PanelCard>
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
