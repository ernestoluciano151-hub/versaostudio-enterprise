// Peças base dos painéis da equipa (ADR-034, Fase 1). Componentes de servidor, sem JavaScript no browser,
// só com os tokens do tema. Estados nunca só por cor: levam sempre texto (e ícone quando ajuda).
import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/** Etiqueta de secção do Stitch: «◆ PRODUÇÃO». */
export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="label-caps flex items-center gap-1.5 text-outline">
      <span aria-hidden="true" className="text-[8px] text-primary">◆</span>
      {children}
    </p>
  );
}

/** Cartão de painel com título (h2), descrição e acção opcionais. */
export function PanelCard(props: { title: string; description?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  const { title, description, action, children, className = "" } = props;
  return (
    <section className={`flex min-w-0 flex-col gap-4 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4 sm:p-5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="font-display text-headline-sm font-semibold text-on-surface">{title}</h2>
          {description ? <p className="text-body-sm text-on-surface-variant">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export type Tone = "success" | "warning" | "danger" | "neutral" | "accent";

const TONE_CLASSES: Record<Tone, string> = {
  success: "bg-success-container text-success",
  warning: "bg-warning-container text-warning",
  danger: "bg-error-container text-on-error-container",
  neutral: "bg-surface-high text-on-surface-variant",
  accent: "bg-surface-high text-primary",
};

/** Estado em pílula: verde concluído, âmbar pendente, vermelho urgente. O texto diz sempre o estado. */
export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE_CLASSES[tone]}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}

export interface KpiDelta {
  /** Já formatado («+12 %», «−3»). */
  readonly text: string;
  readonly direction: "up" | "down" | "flat";
  /** Subir é bom (receita) ou mau (atrasos)? Decide a cor; a seta diz a direcção. */
  readonly upIsGood: boolean;
  /** «face ao mês passado». */
  readonly period: string;
}

/** Indicador: rótulo, valor (já formatado), nota e variação opcionais. */
export function KpiCard(props: { label: string; value: string; hint?: string; icon?: IconName; delta?: KpiDelta }) {
  const { label, value, hint, icon, delta } = props;
  const good = delta && delta.direction !== "flat" ? (delta.direction === "up") === delta.upIsGood : null;
  const deltaTone = good === null ? "text-on-surface-variant" : good ? "text-success" : "text-danger";
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="label-caps min-w-0 break-words text-on-surface-variant">{label}</p>
        {icon ? <Icon name={icon} className="size-[18px] text-secondary" /> : null}
      </div>
      <p className="font-display text-headline-md font-semibold text-on-surface tabular-nums">{value}</p>
      {delta ? (
        <p className={`flex items-center gap-1 text-body-sm ${deltaTone}`}>
          {delta.direction !== "flat" ? <Icon name={delta.direction === "up" ? "trendUp" : "trendDown"} className="size-4" /> : null}
          <span>{delta.text}</span>
          <span className="text-on-surface-variant">{delta.period}</span>
        </p>
      ) : null}
      {hint ? <p className="text-body-sm text-on-surface-variant">{hint}</p> : null}
    </div>
  );
}

/** Estado vazio honesto (ADR-034 D4): diz o que ainda não há, nunca números de exemplo. */
export function EmptyState(props: { icon?: IconName; title: string; description?: string; action?: ReactNode }) {
  const { icon = "inbox", title, description, action } = props;
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-outline-variant px-4 py-8 text-center">
      <Icon name={icon} className="size-7 text-outline" />
      <p className="text-label-ui text-on-surface">{title}</p>
      {description ? <p className="max-w-sm text-body-sm text-on-surface-variant">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** Barra de progresso com nome acessível. O valor vai também em texto ao lado. */
export function ProgressBar(props: { label: string; value: number; max?: number; tone?: "accent" | "success" | "warning" | "danger"; showValue?: boolean }) {
  const { label, value, max = 100, tone = "accent", showValue = true } = props;
  const pct = max > 0 ? Math.round(Math.min(100, Math.max(0, (value / max) * 100))) : 0;
  const fill = { accent: "bg-primary", success: "bg-success", warning: "bg-warning", danger: "bg-danger" }[tone];
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-body-sm">
        <span className="text-on-surface-variant">{label}</span>
        {showValue ? <span className="font-semibold text-on-surface tabular-nums">{pct} %</span> : null}
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-2 overflow-hidden rounded-full bg-surface-highest">
        <div className={`h-full rounded-full ${fill}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export type PerformanceTier = { readonly label: string; readonly tone: Tone };

/** Desempenho de 0 a 100 em quatro níveis. */
export function performanceTier(score: number): PerformanceTier {
  if (score >= 90) return { label: "Excelente", tone: "success" };
  if (score >= 75) return { label: "Bom", tone: "accent" };
  if (score >= 50) return { label: "A melhorar", tone: "warning" };
  return { label: "Atenção", tone: "danger" };
}

export function PerformanceBadge({ score }: { score: number }) {
  const value = Math.round(Math.min(100, Math.max(0, score)));
  const tier = performanceTier(value);
  return <StatusPill tone={tier.tone}>{tier.label} · {value}</StatusPill>;
}

export interface TabItem {
  readonly href: string;
  readonly label: string;
  readonly count?: number;
}

/**
 * Separadores que são ligações (cada um tem o seu URL, funciona sem JavaScript e com o botão «voltar»).
 * Por isso não usam role="tab": são navegação, com aria-current na página actual.
 */
export function LinkTabs({ items, current, label }: { items: readonly TabItem[]; current: string; label: string }) {
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b border-outline-variant/60">
        {items.map((item) => {
          const active = item.href === current;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`-mb-px flex min-h-11 items-center gap-2 border-b-2 px-3 text-label-ui ${
                  active ? "border-primary text-on-surface" : "border-transparent text-on-surface-variant hover:text-on-surface"
                }`}
              >
                {item.label}
                {item.count !== undefined ? <span className="rounded-full bg-surface-high px-2 text-xs tabular-nums text-on-surface-variant">{item.count}</span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export interface Column<Row> {
  readonly key: string;
  readonly header: string;
  readonly cell: (row: Row) => ReactNode;
  readonly align?: "left" | "right";
  /** A coluna que dá o título ao cartão no telemóvel. */
  readonly primary?: boolean;
}

/**
 * Tabela que no telemóvel passa a cartões (abaixo de 768 px). As duas versões estão no HTML e o CSS
 * mostra uma; a escondida fica fora da árvore de acessibilidade (display: none).
 */
export function DataTable<Row>(props: { caption: string; columns: readonly Column<Row>[]; rows: readonly Row[]; rowKey: (row: Row) => string; empty: ReactNode }) {
  const { caption, columns, rows, rowKey, empty } = props;
  if (rows.length === 0) return <>{empty}</>;
  const primary = columns.find((c) => c.primary) ?? columns[0]!;
  const rest = columns.filter((c) => c !== primary);
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-body-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-outline-variant/60">
              {columns.map((c) => (
                <th key={c.key} scope="col" className={`label-caps px-3 py-2 font-bold text-on-surface-variant ${c.align === "right" ? "text-right" : "text-left"}`}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} className="border-b border-outline-variant/30 last:border-0 hover:bg-surface-container/60">
                {columns.map((c) => (
                  <td key={c.key} className={`px-3 py-2.5 text-on-surface ${c.align === "right" ? "text-right tabular-nums" : ""}`}>
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label={caption} className="flex flex-col gap-2 md:hidden">
        {rows.map((row) => (
          <li key={rowKey(row)} className="rounded-lg border border-outline-variant/60 bg-surface-container/60 p-3">
            <div className="text-label-ui text-on-surface">{primary.cell(row)}</div>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body-sm">
              {rest.map((c) => (
                <div key={c.key} className="contents">
                  <dt className="text-on-surface-variant">{c.header}</dt>
                  <dd className="text-right text-on-surface">{c.cell(row)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
