import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { type ActorResolution, resolveActor } from "@/application/identity/resolve-actor";
import { identity } from "@/infra/identity/container";
import { requestContext } from "./request";

/** Uma resolução por pedido (layout e página partilham-na). */
export const currentResolution = cache(async (): Promise<ActorResolution> => {
  const { headers } = await requestContext();
  return resolveActor(identity(), headers);
});

/**
 * Camada 2 de autorização (ADR-014 §2.6): actor válido, da equipa, com 2FA. Cada estado que não
 * é «ok» leva à página que o resolve. A camada 3 é o requirePermission dos casos de uso.
 */
export async function requireStaff() {
  const r = await currentResolution();
  switch (r.status) {
    case "anonymous": redirect("/admin/entrar");
    case "no_access": redirect("/admin/sem-acesso");
    case "choose_organization": redirect("/admin/organizacao");
    case "mfa_setup": redirect("/admin/configurar-mfa");
    case "ok": return r;
  }
}
