"use client";
// Actualização automática dos painéis (ADR-038): pergunta a /api/painel/sinal de 20 em 20 s (5 s numa conversa
// aberta, ADR-048 §3.5) e, quando a organização mudou, recarrega os dados da página. A lógica do browser está em
// src/app/_live/useLiveSignal.ts e as regras no domínio (src/domain/panels/live.ts); aqui só se mostra o estado.
import type { Ref } from "react";
import { PANEL_SIGNAL_PATH } from "@/application/panels/live-contract";
import { CONVERSATION_PACE, type LivePace, type LiveStatus, PANEL_PACE, statusText } from "@/domain/panels/live";
import { useLiveSignal } from "../../../_live/useLiveSignal";
import { Icon } from "./Icon";
import { StatusPill, type Tone } from "./primitives";

const TONE: Record<LiveStatus, Tone> = { live: "success", slow: "warning", pending: "accent", offline: "danger", idle: "neutral", stopped: "danger" };
const PACES = { panel: PANEL_PACE, conversation: CONVERSATION_PACE } as const satisfies Record<string, LivePace>;

/** @param pace «conversation» numa conversa aberta (5 s); por omissão, o ritmo dos painéis (20 s). */
export function LiveRefresh({ token, pace = "panel" }: { token: string; pace?: keyof typeof PACES }) {
  const live = useLiveSignal({ path: PANEL_SIGNAL_PATH, token, pace: PACES[pace] });
  return (
    <LiveIndicator status={live.status} elapsedMs={live.elapsedMs} refreshing={live.refreshing} announcement={live.announcement}
      onRefresh={live.manual} armed={live.armed} pace={PACES[pace]} />
  );
}

/**
 * Só o desenho: o estado por escrito, o botão e a região que os leitores de ecrã ouvem. O LiveRefresh junta-lhe
 * `data-live-armed` quando o browser arma as perguntas: o HTML do servidor nunca o traz, e os testes no browser
 * esperam por ele antes de adiantar o relógio.
 */
export function LiveIndicator(props: {
  status: LiveStatus; elapsedMs: number; refreshing?: boolean; announcement?: string; onRefresh?: () => void; ref?: Ref<HTMLDivElement>;
  armed?: boolean; pace?: LivePace;
}) {
  const { status, elapsedMs, refreshing = false, announcement = "", onRefresh, ref, armed = false, pace = PANEL_PACE } = props;
  return (
    <div ref={ref} className="flex flex-wrap items-center justify-end gap-2" data-live-status={status} data-live-armed={armed ? "true" : undefined}>
      <StatusPill tone={TONE[status]}>{statusText(status, elapsedMs, pace)}</StatusPill>
      <button
        type="button"
        onClick={onRefresh}
        disabled={refreshing}
        aria-busy={refreshing}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-primary hover:bg-surface-high disabled:opacity-60"
      >
        <Icon name="refresh" className={`size-4 ${refreshing ? "motion-safe:animate-spin" : ""}`} />
        {status === "stopped" ? "Entrar de novo" : refreshing ? "A actualizar…" : "Actualizar"}
      </button>
      <span role="status" aria-live="polite" className="sr-only">{announcement}</span>
    </div>
  );
}
