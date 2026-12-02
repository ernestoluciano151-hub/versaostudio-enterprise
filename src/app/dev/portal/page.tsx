// Pré-visualização da moldura e das peças da Área do Cliente (ADR-042, Fase 1). SÓ em desenvolvimento: em
// produção é 404. Serve para ver o desenho no browser sem sessão nem base de dados. Todos os valores são
// exemplos (cliente fictício «Grupo Capital Luanda»); nunca aparecem numa conta real (ADR-042 D4).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PortalIcon, PORTAL_ICON_NAMES } from "@/app/cliente/_components/PortalIcon";
import { PortalShell } from "@/app/cliente/_components/PortalShell";
import { EmptyState, PortalCard, ProgressBar, SectionHeader, StatusPill, SummaryCard } from "@/app/cliente/_components/primitives";
import { buildPortalNav } from "@/app/cliente/_lib/nav";
import { daysUntil, formatKz, formatShortDate, greeting } from "@/domain/portal/format";

export const metadata: Metadata = { title: "Pré-visualização da Área do Cliente", robots: { index: false, follow: false } };

const PHASES = ["Briefing", "Proposta", "Produção", "Edição", "Revisão", "Entrega"] as const;

export default function PortalPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();

  const now = new Date();
  const nextDelivery = new Date(now.getTime() + 4 * 86_400_000);
  const nav = buildPortalNav({ hasReports: true, pendingApprovals: 2, unreadMessages: 1 });
  const current = 4; // «Revisão»

  return (
    <PortalShell
      nav={nav}
      user={{ name: "Manuel dos Santos", jobTitle: "Director de Marketing", companyName: "Grupo Capital Luanda" }}
      unreadNotifications={1}
      signOut={
        <button type="button" disabled className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-label-ui text-on-surface-variant">
          <PortalIcon name="logout" className="size-[18px]" />
          Sair
        </button>
      }
    >
      <p className="rounded-lg border border-warning/40 bg-warning-container px-4 py-2 text-body-sm text-warning">
        Pré-visualização com dados de exemplo. Só existe em desenvolvimento.
      </p>

      <section aria-labelledby="saudacao" className="flex flex-col gap-2">
        <p className="label-caps text-outline">Grupo Capital Luanda · Gestor de conta: Mauro Silveira</p>
        <h1 id="saudacao" className="font-display text-headline-lg font-bold text-on-surface">
          {greeting(now)}, <span className="italic text-primary">Manuel dos Santos</span>
        </h1>
        <p className="max-w-2xl text-body-md text-on-surface-variant">
          Aqui acompanha os seus projectos, aprova vídeos e fotos, descarrega as entregas e consulta as suas facturas.
        </p>
      </section>

      <section aria-label="Resumo" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard label="Projectos activos" value="2" note="1 filme institucional · 1 série para as redes" icon="layers" badge={<StatusPill tone="success">No prazo</StatusPill>} />
        <SummaryCard label="Aprovações pendentes" value="2" note="1 vídeo (V2) · 1 proposta" badge={<StatusPill tone="warning">Acção necessária</StatusPill>} />
        <SummaryCard label="Próxima entrega" value={formatShortDate(nextDelivery)} note={`Corte final V2 · faltam ${daysUntil(nextDelivery, now)} dias`} icon="calendar" />
        <SummaryCard label="Facturas em aberto" value={formatKz(650_000_000n)} note="1 factura por pagar" badge={<StatusPill tone="danger">Vence a 30/11/26</StatusPill>} />
      </section>

      <section aria-labelledby="projectos" className="flex flex-col gap-4">
        <SectionHeader id="projectos" title="Os seus projectos em andamento" />
        <PortalCard className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-col gap-1">
              <p className="label-caps text-outline">GC-2026-041 · Prazo final: 05/12/26</p>
              <h3 className="font-display text-headline-sm font-semibold text-on-surface">Filme institucional 2026/2027</h3>
              <p className="text-body-sm text-on-surface-variant">Gestor de conta: Mauro Silveira</p>
            </div>
            <StatusPill tone="accent">Fase actual: Revisão</StatusPill>
          </div>
          <ProgressBar value={82} label="Progresso do projecto" />
          <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {PHASES.map((phase, index) => {
              const state = index < current ? "Concluída" : index === current ? "Em curso" : "Por fazer";
              return (
                <li
                  key={phase}
                  aria-current={index === current ? "step" : undefined}
                  className={`flex flex-col gap-0.5 rounded-lg border px-3 py-2 ${
                    index === current
                      ? "border-primary bg-primary-container text-on-primary-container"
                      : index < current
                        ? "border-outline-variant bg-surface-container text-on-surface"
                        : "border-outline-variant/60 text-on-surface-variant"
                  }`}
                >
                  <span className="text-label-ui">
                    {String(index + 1).padStart(2, "0")}. {phase}
                  </span>
                  <span className="text-xs">{state}</span>
                </li>
              );
            })}
          </ol>
        </PortalCard>
      </section>

      <section aria-labelledby="vazio" className="flex flex-col gap-4">
        <SectionHeader id="vazio" title="Estado vazio" />
        <EmptyState title="Ainda não há entregáveis" text="Quando a equipa publicar uma entrega, aparece aqui para descarregar." />
      </section>

      <section aria-labelledby="icones" className="flex flex-col gap-4">
        <SectionHeader id="icones" title="Ícones" />
        <ul className="flex flex-wrap gap-3">
          {PORTAL_ICON_NAMES.map((name) => (
            <li key={name} className="flex flex-col items-center gap-1 rounded-lg bg-surface-low p-3 text-on-surface-variant">
              <PortalIcon name={name} className="size-6 text-primary" />
              <span className="text-xs">{name}</span>
            </li>
          ))}
        </ul>
      </section>
    </PortalShell>
  );
}
