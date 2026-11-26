import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { loadFlowMap } from "@/application/panels/flow";
import { panelSignal } from "@/application/panels/live";
import { flowDeps } from "@/infra/panels/flow-store";
import { liveDeps } from "@/infra/realtime/panel-signal";
import { FlowMapView } from "../../../_components/panel/flow";
import { LiveRefresh } from "../../../_components/panel/LiveRefresh";
import { requireStaff } from "../../../_lib/guard";

// Mapa de Fluxo (ADR-037 F6): o caminho de um projecto pelos painéis, do negócio ganho à factura. Só o titular e o
// administrador (panel:supervise), sem valores. A decisão é do caso de uso: aqui só se recusa quando ele devolve null.

export const metadata: Metadata = { title: "Mapa de Fluxo" };

type Props = { searchParams: Promise<{ projecto?: string | string[] }> };

export default async function FlowMapPage({ searchParams }: Props) {
  const { actor } = await requireStaff();
  const { projecto } = await searchParams;
  // ADR-038: o sinal antes dos dados (actualização automática).
  const live = await panelSignal(liveDeps(), actor);
  const map = await loadFlowMap(flowDeps(), actor, Array.isArray(projecto) ? undefined : projecto);
  if (!map) forbidden();
  return (
    <div className="flex flex-col gap-6">
      <LiveRefresh token={live.token} />
      <div className="flex flex-col gap-1">
        <p className="text-label-ui uppercase tracking-widest text-primary">Supervisão</p>
        <h1 className="font-display text-headline-lg text-on-surface">Mapa de Fluxo</h1>
        <p className="text-body-sm text-on-surface-variant">
          Como um projecto passa de painel em painel, do negócio ganho à factura. As fases e o histórico vêm do registo; não
          mostra valores.
        </p>
      </div>
      <FlowMapView map={map} />
    </div>
  );
}
