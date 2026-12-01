// Peças base da Área do Cliente (ADR-036). Componentes de servidor, só com os tokens do tema. Os estados nunca
// se distinguem só pela cor: levam sempre texto. Mesmas classes das peças da equipa (ADR-034), para as unificar
// depois da fusão com feature/paineis-equipa.
import type { ReactNode } from "react";
import { PortalIcon, type PortalIconName } from "./PortalIcon";

/** Título de secção do Stitch: «◆ Aguardam a sua aprovação», com uma etiqueta opcional à direita. */
export function SectionHeader(props: { id: string; title: string; kicker?: string; aside?: ReactNode }) {
  const { id, title, kicker, aside } = props;
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        {kicker ? <p className="label-caps text-outline">{kicker}</p> : null}
        <h2 id={id} className="flex items-center gap-2 font-display text-headline-sm font-semibold text-on-surface sm:text-headline-md">
          <span aria-hidden="true" className="text-[10px] text-primary">◆</span>
          {title}
        </h2>
      </div>
      {aside}
    </div>
  );
}

/** Cartão de vidro do Stitch. */
export function PortalCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`min-w-0 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4 sm:p-5 ${className}`}>{children}</div>;
}

export type Tone = "success" | "warning" | "danger" | "neutral" | "accent";

const TONE_CLASSES: Record<Tone, string> = {
  success: "bg-success-container text-success",
  warning: "bg-warning-container text-warning",
  danger: "bg-error-container text-on-error-container",
  neutral: "bg-surface-high text-on-surface-variant",
  accent: "bg-surface-high text-primary",
};

/** Estado em pílula: verde concluído, âmbar pendente, vermelho vencido. O texto diz sempre o estado. */
export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE_CLASSES[tone]}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}

/** Indicador do resumo: rótulo, valor já formatado, nota e etiqueta opcionais. */
export function SummaryCard(props: { label: string; value: string; note?: string; icon?: PortalIconName; badge?: ReactNode; action?: ReactNode }) {
  const { label, value, note, icon, badge, action } = props;
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="label-caps min-w-0 break-words text-on-surface-variant">{label}</p>
        {badge ?? (icon ? <PortalIcon name={icon} className="size-[18px] text-secondary" /> : null)}
      </div>
      <p className="font-display text-headline-md font-semibold text-on-surface tabular-nums">{value}</p>
      {note ? <p className="text-body-sm text-on-surface-variant">{note}</p> : null}
      {action}
    </div>
  );
}

/** Estado vazio honesto: diz o que falta e, quando há, o que o cliente pode fazer. */
export function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-outline-variant p-5">
      <p className="text-label-ui text-on-surface">{title}</p>
      <p className="text-body-sm text-on-surface-variant">{text}</p>
      {action}
    </div>
  );
}

/** Barra de progresso com o valor em texto ao lado. */
export function ProgressBar({ value, label }: { value: number; label: string }) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="flex items-center gap-3">
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        className="h-2 flex-1 overflow-hidden rounded-full bg-surface-highest"
      >
        <div className="h-full rounded-full bg-gradient-to-r from-primary-container to-primary" style={{ width: `${clamped}%` }} />
      </div>
      <span className="text-label-ui text-primary tabular-nums">{clamped}%</span>
    </div>
  );
}
