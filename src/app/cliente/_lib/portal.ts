import "server-only";
import { cache } from "react";
import { getPortalOverview, hasPortalReports } from "@/application/portal/read-portal";
import { portal } from "@/infra/portal/container";
import { requireClient } from "./guard";

// Contexto de cada pedido da Área do Cliente (ADR-042 Fase 5): o actor resolvido no servidor, as dependências e a
// hora. Partilhado pelo layout e pela página com `cache` (uma resolução e um resumo por pedido).

export const clientContext = cache(async () => {
  const resolution = await requireClient();
  return { ...resolution, deps: portal(), now: new Date() };
});

export const clientOverview = cache(async () => {
  const { deps, actor, now } = await clientContext();
  return getPortalOverview(deps, actor, now);
});

export const clientHasReports = cache(async () => {
  const { deps, actor } = await clientContext();
  return hasPortalReports(deps, actor);
});
