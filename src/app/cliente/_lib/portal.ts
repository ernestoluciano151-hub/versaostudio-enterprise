import "server-only";
import { cache } from "react";
import { clientSignal } from "@/application/portal/live";
import { getPortalOverview, hasPortalReports } from "@/application/portal/read-portal";
import { portal } from "@/infra/portal/container";
import { clientLiveDeps } from "@/infra/realtime/panel-signal";
import { requireClient } from "./guard";

// Contexto de cada pedido da Área do Cliente (ADR-042 Fase 5): o actor resolvido no servidor, as dependências, a
// hora e o sinal de mudança da empresa (ADR-048 §3.5). Partilhado pelo layout e pela página com `cache` (uma
// resolução e um resumo por pedido).

export const clientContext = cache(async () => {
  const resolution = await requireClient();
  // O sinal da empresa (ADR-048 §3.5), lido antes de qualquer dado: o layout e a página correm em paralelo, mas os dois
  // esperam por este contexto. Assim, uma escrita depois desta leitura muda o sinal e a página recarrega.
  const live = await clientSignal(clientLiveDeps(), resolution.actor);
  return { ...resolution, deps: portal(), now: new Date(), live };
});

export const clientOverview = cache(async () => {
  const { deps, actor, now } = await clientContext();
  return getPortalOverview(deps, actor, now);
});

export const clientHasReports = cache(async () => {
  const { deps, actor } = await clientContext();
  return hasPortalReports(deps, actor);
});
