// Segundo passo do cliente nas Definições (ADR-036 D6, Fase 5): ligar ou desligar o código por e-mail na entrada.
// Pede a palavra-passe (a biblioteca confirma-a) e fica no registo de eventos de autenticação. Opcional para o
// cliente, como no rbac.md; a equipa continua com o TOTP obrigatório e nunca passa por aqui.
import type { RequestContext } from "@/application/identity/ports";
import { PORTAL_LIMITS } from "./limits";
import type { ClientAuthDeps } from "./ports";
import type { ClientActor } from "./resolve-client";

export type SecondStepResult =
  | { readonly ok: true; readonly enabled: boolean }
  | { readonly ok: false; readonly code: "invalid_password" | "rate_limited" | "email_unavailable" | "invalid_input"; readonly message: string };

const PASSWORD_MAX = 256;

export async function setClientSecondStep(
  deps: ClientAuthDeps, actor: ClientActor, enabled: boolean, password: unknown, request: RequestContext,
): Promise<SecondStepResult> {
  if (typeof password !== "string" || password.length === 0 || password.length > PASSWORD_MAX) {
    return { ok: false, code: "invalid_input", message: "Indique a sua palavra-passe." };
  }
  const limit = PORTAL_LIMITS.secondStepChangePerUser;
  const hit = await deps.attempts.hit(`rl:portal:second-step:${actor.userId}`, limit.max, limit.windowSeconds);
  if (!hit.allowed) return { ok: false, code: "rate_limited", message: "Demasiadas tentativas. Tente de novo daqui a alguns minutos." };
  // Sem e-mail configurado o código não chegaria: não se liga um passo que bloquearia a entrada.
  if (enabled && !deps.email.configured) {
    return { ok: false, code: "email_unavailable", message: "De momento não conseguimos enviar códigos por e-mail. Tente mais tarde." };
  }

  const type = enabled ? "MFA_ENABLED" : "MFA_DISABLED";
  const changed = await deps.client.setEmailSecondStep(enabled, password, request.headers);
  if (!changed) {
    await deps.events.record({ type, success: false, userId: actor.userId, method: "PASSWORD", reason: "portal_invalid_password" }, request);
    return { ok: false, code: "invalid_password", message: "A palavra-passe não está correcta." };
  }
  await deps.events.record({ type, success: true, userId: actor.userId, method: "PASSWORD", reason: "portal_email_code" }, request);
  return { ok: true, enabled };
}
