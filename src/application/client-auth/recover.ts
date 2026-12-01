// Recuperar a senha na Área do Cliente (ADR-042 Fase 3). O token e a troca da senha são os da equipa
// (account.ts: 60 min, uma só vez, revoga as sessões); muda o e-mail e o link, e só uma conta do portal o recebe.
// A resposta é sempre a mesma, tenha ou não conta (salvo falha do envio, que se diz à pessoa).
import { normalizeEmail } from "@/domain/identity/auth-policies";
import type { Result } from "@/application/identity/errors";
import { ipKey } from "@/application/identity/limits";
import type { RequestContext } from "@/application/identity/ports";
import { PORTAL_LIMITS } from "./limits";
import { type ClientAuthDeps, isPortalAccount } from "./ports";

export const CLIENT_RESET_TTL_SECONDS = 3600;

export async function requestClientPasswordReset(deps: ClientAuthDeps, rawEmail: string, request: RequestContext, linkFor: (token: string) => string): Promise<Result> {
  const byIp = await deps.attempts.hit(`rl:portal:reset:ip:${ipKey(request.ip)}`, PORTAL_LIMITS.resetRequestPerIp.max, PORTAL_LIMITS.resetRequestPerIp.windowSeconds);
  if (!byIp.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: byIp.retryAfterSeconds };
  const email = normalizeEmail(rawEmail);
  if (!email) return { ok: false, code: "invalid_input", message: "Indique um e-mail válido." };
  const byEmail = await deps.attempts.hit(`rl:portal:reset:email:${email}`, PORTAL_LIMITS.resetRequestPerEmail.max, PORTAL_LIMITS.resetRequestPerEmail.windowSeconds);
  if (!byEmail.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: byEmail.retryAfterSeconds };

  if (!deps.email.configured) {
    await deps.events.record({ type: "PASSWORD_RESET_REQUESTED", success: false, email, reason: "portal_email_not_configured" }, request);
    return { ok: false, code: "email_unavailable" };
  }
  const account = await deps.directory.accountByEmail(email);
  const refused = { userId: account?.userId ?? null, reason: account?.isStaff ? "portal_staff_account" : "portal_no_access" };
  if (isPortalAccount(account)) {
    const token = await deps.gateway.createPasswordResetToken(account.userId, CLIENT_RESET_TTL_SECONDS);
    try {
      await deps.email.sendPasswordReset(email, linkFor(token));
    } catch (error) {
      const reason = `portal_email_failed:${(error instanceof Error ? error.message : "unknown").split(/\s/)[0]!.slice(0, 60)}`;
      console.error(`[portal] recuperação: ${reason}`);
      await deps.events.record({ type: "PASSWORD_RESET_REQUESTED", success: false, userId: account.userId, email, reason }, request);
      return { ok: false, code: "email_failed" };
    }
    await deps.events.record({ type: "PASSWORD_RESET_REQUESTED", success: true, userId: account.userId, email, reason: "portal" }, request);
    return { ok: true };
  }
  await deps.events.record({ type: "PASSWORD_RESET_REQUESTED", success: false, userId: refused.userId, email, reason: refused.reason }, request);
  return { ok: true };
}
