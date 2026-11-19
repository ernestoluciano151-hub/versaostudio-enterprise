// Conta do próprio utilizador: MFA, palavra-passe, sessões e sair (ADR-014 §2.2–2.4, §2.7).
import { normalizeEmail } from "@/domain/identity/auth-policies";
import { PASSWORD_MESSAGES, checkPassword } from "@/domain/identity/password-policy";
import type { Result } from "./errors";
import { LIMITS, ipKey } from "./limits";
import type { AttemptStore, AuthEventLog, AuthGateway, EmailSender, IdentityStore, RequestContext, SessionSummary } from "./ports";

export interface AccountDeps {
  readonly gateway: AuthGateway;
  readonly attempts: AttemptStore;
  readonly events: AuthEventLog;
  readonly store: IdentityStore;
  readonly email: EmailSender;
}

export async function startMfaEnrollment(deps: AccountDeps, password: string, request: RequestContext): Promise<Result<{ totpUri: string; backupCodes: string[] }>> {
  const session = await deps.gateway.getSession(request.headers);
  if (!session) return { ok: false, code: "forbidden" };
  const limit = await deps.attempts.hit(`rl:pwchange:user:${session.userId}`, LIMITS.passwordChangePerUser.max, LIMITS.passwordChangePerUser.windowSeconds);
  if (!limit.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };
  const enrollment = await deps.gateway.startMfaEnrollment(password, request.headers);
  if (!enrollment) return { ok: false, code: "invalid_credentials" };
  return { ok: true, ...enrollment };
}

export async function confirmMfaEnrollment(deps: AccountDeps, code: string, request: RequestContext): Promise<Result> {
  const session = await deps.gateway.getSession(request.headers);
  if (!session) return { ok: false, code: "forbidden" };
  const rate = await deps.attempts.hit(`rl:2fa:ip:${ipKey(request.ip)}`, LIMITS.secondFactorPerIp.max, LIMITS.secondFactorPerIp.windowSeconds);
  if (!rate.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: rate.retryAfterSeconds };
  const clean = code.replace(/\s+/g, "");
  const ok = /^\d{6}$/.test(clean) && (await deps.gateway.confirmMfaEnrollment(clean, request.headers));
  await deps.events.record({ type: ok ? "MFA_ENABLED" : "MFA_FAILED", success: ok, userId: session.userId, method: "TOTP", reason: ok ? null : "enrollment_code" }, request);
  return ok ? { ok: true } : { ok: false, code: "invalid_code" };
}

export async function changePassword(deps: AccountDeps, input: { current: string; next: string }, request: RequestContext): Promise<Result> {
  const session = await deps.gateway.getSession(request.headers);
  if (!session) return { ok: false, code: "forbidden" };
  const limit = await deps.attempts.hit(`rl:pwchange:user:${session.userId}`, LIMITS.passwordChangePerUser.max, LIMITS.passwordChangePerUser.windowSeconds);
  if (!limit.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };
  const problem = checkPassword(input.next, { email: session.user.email });
  if (problem) return { ok: false, code: "weak_password", message: PASSWORD_MESSAGES[problem] };
  const ok = await deps.gateway.changePassword(input.current, input.next, request.headers);
  await deps.events.record({ type: "PASSWORD_CHANGED", success: ok, userId: session.userId, method: "PASSWORD", reason: ok ? "other_sessions_revoked" : "invalid_current_password" }, request);
  return ok ? { ok: true } : { ok: false, code: "invalid_credentials" };
}

/** Pedir recuperação. Nunca revela se o e-mail existe; sem fornecedor de e-mail, di-lo. */
export async function requestPasswordReset(deps: AccountDeps, rawEmail: string, request: RequestContext, linkFor: (token: string) => string): Promise<Result> {
  const email = normalizeEmail(rawEmail);
  const byIp = await deps.attempts.hit(`rl:reset:ip:${ipKey(request.ip)}`, LIMITS.resetRequestPerIp.max, LIMITS.resetRequestPerIp.windowSeconds);
  if (!byIp.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: byIp.retryAfterSeconds };
  if (!email) return { ok: false, code: "invalid_input", message: "Indique um e-mail válido." };
  const byEmail = await deps.attempts.hit(`rl:reset:email:${email}`, LIMITS.resetRequestPerEmail.max, LIMITS.resetRequestPerEmail.windowSeconds);
  if (!byEmail.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: byEmail.retryAfterSeconds };

  if (!deps.email.configured) {
    await deps.events.record({ type: "PASSWORD_RESET_REQUESTED", success: false, email, reason: "email_not_configured" }, request);
    return { ok: false, code: "email_unavailable" };
  }
  const user = await deps.store.findUserByEmail(email);
  if (user && !user.deletedAt) {
    const token = await deps.gateway.createPasswordResetToken(user.id, 3600);
    try {
      await deps.email.sendPasswordReset(email, linkFor(token));
    } catch (error) {
      // O fornecedor falhou: diz-se ao utilizador, em vez de lhe dizer que vai receber um e-mail.
      // Só a primeira palavra do erro (ex.: «resend_401»); o token fica sem uso e expira em 60 min.
      const reason = `email_failed:${(error instanceof Error ? error.message : "unknown").split(/\s/)[0]!.slice(0, 60)}`;
      console.error(`[auth] recuperação: ${reason}`);
      await deps.events.record({ type: "PASSWORD_RESET_REQUESTED", success: false, userId: user.id, email, reason }, request);
      return { ok: false, code: "email_failed" };
    }
  }
  await deps.events.record({ type: "PASSWORD_RESET_REQUESTED", success: true, userId: user?.id ?? null, email }, request);
  return { ok: true };
}

/** Definir a senha com um token (recuperação, link do OWNER ou primeiro OWNER). Revoga as sessões. */
export async function resetPassword(deps: AccountDeps, input: { token: string; password: string }, request: RequestContext): Promise<Result> {
  const rate = await deps.attempts.hit(`rl:token:ip:${ipKey(request.ip)}`, LIMITS.tokenUsePerIp.max, LIMITS.tokenUsePerIp.windowSeconds);
  if (!rate.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: rate.retryAfterSeconds };
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(input.token)) return { ok: false, code: "invalid_token" };
  const problem = checkPassword(input.password);
  if (problem) return { ok: false, code: "weak_password", message: PASSWORD_MESSAGES[problem] };
  const result = await deps.gateway.resetPassword(input.token, input.password);
  await deps.events.record({ type: "PASSWORD_RESET", success: !!result, userId: result?.userId ?? null, reason: result ? "sessions_revoked" : "invalid_token" }, request);
  return result ? { ok: true } : { ok: false, code: "invalid_token" };
}

export async function listOwnSessions(deps: AccountDeps, headers: Headers): Promise<SessionSummary[]> {
  return deps.gateway.listSessions(headers);
}

export async function revokeOtherSessions(deps: AccountDeps, request: RequestContext): Promise<void> {
  const session = await deps.gateway.getSession(request.headers);
  if (!session) return;
  await deps.gateway.revokeOtherSessions(request.headers);
  await deps.events.record({ type: "LOGOUT_ALL", success: true, userId: session.userId, reason: "other_sessions" }, request);
}

export async function signOut(deps: AccountDeps, request: RequestContext): Promise<void> {
  const session = await deps.gateway.getSession(request.headers);
  await deps.gateway.signOut(request.headers);
  if (session) await deps.events.record({ type: "LOGOUT", success: true, userId: session.userId }, request);
}
