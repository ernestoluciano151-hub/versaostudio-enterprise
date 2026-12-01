import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { type ClientResolution, resolveClientActor } from "@/application/client-auth/resolve-client";
import { clientAuth } from "@/infra/client-auth/container";
import { clientRequestContext } from "./request";

/** Uma resolução por pedido (layout e página partilham-na). */
export const currentClient = cache(async (): Promise<ClientResolution> => {
  const { headers } = await clientRequestContext();
  return resolveClientActor(clientAuth(), headers);
});

/**
 * Camada 2 da Área do Cliente (ADR-042 Fase 3): só um actor do portal passa. Sem sessão → entrar; sessão da
 * equipa (ou sem empresa cliente) → entrar, com o aviso. A camada 3 é o filtro por empresa em cada caso de uso.
 */
export async function requireClient() {
  const r = await currentClient();
  switch (r.status) {
    case "anonymous": redirect("/cliente/entrar");
    case "not_client": redirect("/cliente/entrar?aviso=sem-acesso");
    case "ok": return r;
  }
}
