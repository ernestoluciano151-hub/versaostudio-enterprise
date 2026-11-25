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

export default async function DevPanelsPreview({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { vista } = await searchParams;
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
    </AdminShell>
  );
}
