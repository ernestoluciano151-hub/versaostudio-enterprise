"use client";
// Actualização automática da Área do Cliente (ADR-048 §3.5, Etapa 3). O layout arma-a uma vez: pergunta a
// /api/cliente/sinal de 5 em 5 s com uma conversa aberta e de 30 em 30 s nos outros ecrãs, e recarrega os dados quando
// as mensagens ou os pedidos da empresa mudaram (o contador do menu, a conversa, o «Visto»). A conversa mostra o
// estado (ClientLiveStatus). A lógica do browser está em src/app/_live/useLiveSignal.ts.
import { usePathname } from "next/navigation";
import { type ReactNode, createContext, useContext } from "react";
import { CLIENT_SIGNAL_PATH } from "@/application/portal/live-contract";
import { CLIENT_PAGE_PACE, CONVERSATION_PACE, type LiveStatus, statusText } from "@/domain/panels/live";
import { type LiveSignalState, useLiveSignal } from "../../../_live/useLiveSignal";
import { StatusPill } from "../../_components/primitives";

/** Uma conversa: a de atendimento (/cliente/mensagens/atendimento) ou a de um projecto (/cliente/mensagens/<id>). */
const CONVERSATION_PATH = /^\/cliente\/mensagens\/[A-Za-z0-9_-]{1,64}\/?$/;

const LiveContext = createContext<(LiveSignalState & { conversation: boolean }) | null>(null);

export function ClientLive({ token, children }: { token: string; children: ReactNode }) {
  const conversation = CONVERSATION_PATH.test(usePathname());
  const live = useLiveSignal({ path: CLIENT_SIGNAL_PATH, token, pace: conversation ? CONVERSATION_PACE : CLIENT_PAGE_PACE });
  return <LiveContext value={{ ...live, conversation }}>{children}</LiveContext>;
}

const TONE: Record<LiveStatus, "success" | "warning" | "accent" | "danger" | "neutral"> = {
  live: "success", slow: "warning", pending: "accent", offline: "danger", idle: "neutral", stopped: "danger",
};

/** O estado da actualização, por escrito, dentro da conversa: «Actualizado agora mesmo», «A reconectar…», «Em pausa». */
export function ClientLiveStatus() {
  const live = useContext(LiveContext);
  if (!live) return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2" data-live-status={live.status} data-live-armed={live.armed ? "true" : undefined}>
      <StatusPill tone={TONE[live.status]}>{statusText(live.status, live.elapsedMs, CONVERSATION_PACE)}</StatusPill>
      {live.status === "live" || live.status === "slow" ? null : (
        <button type="button" onClick={live.manual} disabled={live.refreshing} aria-busy={live.refreshing}
          className="inline-flex min-h-11 items-center rounded-full px-3 text-body-sm font-semibold text-primary hover:bg-surface-high disabled:opacity-60">
          {live.status === "stopped" ? "Entrar de novo" : live.refreshing ? "A actualizar…" : "Actualizar"}
        </button>
      )}
      <span role="status" aria-live="polite" className="sr-only">{live.announcement}</span>
    </div>
  );
}
