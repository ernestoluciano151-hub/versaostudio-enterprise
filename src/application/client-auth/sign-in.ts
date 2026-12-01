// Entrar na Área do Cliente (ADR-042 Fase 3): com senha (e o código por e-mail quando o cliente ligou a
// verificação em dois passos) ou só com um código de acesso enviado por e-mail.
//
// Regra de separação: só entra aqui uma conta do portal (activa, sem Membership, com uma empresa cliente). Uma
// conta da equipa recebe a mesma resposta que uma senha errada (sem revelar que existe) e nunca chega à
// biblioteca por este caminho: o código por e-mail não passa pelo 2FA da equipa.
import { FAILURE_WINDOW_SECONDS, lockoutSeconds, normalizeEmail } from "@/domain/identity/auth-policies";
import { normalizeAccessCode } from "@/domain/identity/client-access";
import type { Result } from "@/application/identity/errors";
import { ipKey } from "@/application/identity/limits";
import type { RequestContext } from "@/application/identity/ports";
import { unexpectedReason } from "@/application/identity/sign-in";
import { PORTAL_LIMITS } from "./limits";
import { type ClientAuthDeps, isPortalAccount } from "./ports";

const lockKey = (ip: string, email: string) => `lock:portal:signin:${ip}:${email}`;
const failKey = (ip: string, email: string) => `fail:portal:signin:${ip}:${email}`;

function logUnexpected(step: string, error: unknown): void {
  const e = error as { message?: unknown } | null;
  const first = typeof e?.message === "string" ? e.message.split("\n")[0]!.slice(0, 200) : "";
  console.error(`[portal] ${step}: ${unexpectedReason(error)} ${first}`);
}

/** Falha de credenciais: conta para o bloqueio progressivo (o mesmo da equipa, por IP + conta). */
async function countFailure(deps: ClientAuthDeps, ip: string, email: string, userId: string | null, request: RequestContext) {
  const failures = await deps.attempts.addFailure(failKey(ip, email), FAILURE_WINDOW_SECONDS);
  const lockFor = lockoutSeconds(failures);
  if (lockFor > 0) {
    await deps.attempts.lock(lockKey(ip, email), lockFor);
    await deps.events.record({ type: "ACCOUNT_LOCKED", success: true, userId, email, reason: `portal_${failures}_failures_${lockFor}s` }, request);
    return { ok: false as const, code: "locked" as const, retryAfterSeconds: lockFor };
  }
  return null;
}

/** Envia o código do segundo passo do desafio em curso, só a uma conta do portal. */
async function deliverSecondFactorCode(deps: ClientAuthDeps, headers: Headers, request: RequestContext): Promise<Result> {
  if (!deps.email.configured) return { ok: false, code: "email_unavailable" };
  const challenge = await deps.client.createSecondFactorCode(headers);
  if (!challenge) return { ok: false, code: "invalid_code" };
  const account = await deps.directory.accountById(challenge.userId);
  // Um desafio da equipa (cookie do /admin/entrar) nunca recebe código por e-mail: o 2FA da equipa é só TOTP.
  if (!isPortalAccount(account)) {
    await deps.events.record({ type: "MFA_FAILED", success: false, userId: challenge.userId, reason: "portal_code_refused_not_client" }, request);
    return { ok: false, code: "invalid_code" };
  }
  try {
    await deps.email.sendSecondFactorCode(account.email, challenge.code);
  } catch (error) {
    logUnexpected("código do segundo passo", error);
    await deps.events.record({ type: "MFA_FAILED", success: false, userId: account.userId, reason: `portal_code_email_failed:${unexpectedReason(error)}`.slice(0, 120) }, request);
    return { ok: false, code: "email_failed" };
  }
  return { ok: true };
}

export async function signInClient(
  deps: ClientAuthDeps,
  input: { email: string; password: string; remember: boolean },
  request: RequestContext,
): Promise<Result<{ next: "code" | "signed_in" }>> {
  const email = normalizeEmail(input.email);
  const ip = ipKey(request.ip);

  const rate = await deps.attempts.hit(`rl:portal:signin:ip:${ip}`, PORTAL_LIMITS.signInPerIp.max, PORTAL_LIMITS.signInPerIp.windowSeconds);
  if (!rate.allowed) {
    await deps.events.record({ type: "LOGIN_FAILED", success: false, email, method: "PASSWORD", reason: "portal_rate_limited" }, request);
    return { ok: false, code: "rate_limited", retryAfterSeconds: rate.retryAfterSeconds };
  }
  if (!email || input.password.length === 0 || input.password.length > 1024) return { ok: false, code: "invalid_credentials" };

  const locked = await deps.attempts.lockedFor(lockKey(ip, email));
  if (locked > 0) {
    await deps.events.record({ type: "LOGIN_FAILED", success: false, email, method: "PASSWORD", reason: "portal_locked" }, request);
    return { ok: false, code: "locked", retryAfterSeconds: locked };
  }

  const account = await deps.directory.accountByEmail(email);
  const eligible = isPortalAccount(account);
  let outcome: Awaited<ReturnType<ClientAuthDeps["client"]["signInWithPassword"]>>;
  try {
    outcome = eligible ? await deps.client.signInWithPassword(email, input.password, input.remember, request.headers) : { status: "invalid" };
  } catch (error) {
    logUnexpected("entrar", error);
    await deps.events.record({ type: "LOGIN_FAILED", success: false, userId: account?.userId ?? null, email, method: "PASSWORD", reason: unexpectedReason(error) }, request);
    return { ok: false, code: "unavailable" };
  }

  if (outcome.status === "invalid") {
    const reason = !account ? "invalid_credentials" : account.isStaff ? "portal_staff_account" : account.deletedAt ? "deactivated" : !account.hasPortalAccess ? "portal_no_client" : "invalid_credentials";
    await deps.events.record({ type: "LOGIN_FAILED", success: false, userId: account?.userId ?? null, email, method: "PASSWORD", reason }, request);
    return (await countFailure(deps, ip, email, account?.userId ?? null, request)) ?? { ok: false, code: "invalid_credentials" };
  }

  await deps.attempts.clear(failKey(ip, email));
  if (outcome.status === "mfa_required") {
    const sent = await deliverSecondFactorCode(deps, outcome.headers, request);
    if (!sent.ok) return sent;
    return { ok: true, next: "code" };
  }

  await deps.directory.touchLastLogin(outcome.userId);
  await deps.events.record({ type: "LOGIN_SUCCESS", success: true, userId: outcome.userId, email, method: "PASSWORD", reason: input.remember ? "portal_remember" : "portal" }, request);
  return { ok: true, next: "signed_in" };
}

/** «Reenviar código» no segundo passo. Um por minuto por IP, e o limite de envios por hora. */
export async function resendSecondFactorCode(deps: ClientAuthDeps, request: RequestContext): Promise<Result> {
  const ip = ipKey(request.ip);
  const minute = await deps.attempts.hit(`rl:portal:resend:ip:${ip}`, PORTAL_LIMITS.resendPerIp.max, PORTAL_LIMITS.resendPerIp.windowSeconds);
  if (!minute.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: minute.retryAfterSeconds };
  const hour = await deps.attempts.hit(`rl:portal:code:ip:${ip}`, PORTAL_LIMITS.codeSendPerIp.max, PORTAL_LIMITS.codeSendPerIp.windowSeconds);
  if (!hour.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: hour.retryAfterSeconds };
  return deliverSecondFactorCode(deps, request.headers, request);
}

export async function verifyClientSecondFactor(deps: ClientAuthDeps, input: { code: string }, request: RequestContext): Promise<Result> {
  const rate = await deps.attempts.hit(`rl:portal:2fa:ip:${ipKey(request.ip)}`, PORTAL_LIMITS.secondFactorPerIp.max, PORTAL_LIMITS.secondFactorPerIp.windowSeconds);
  if (!rate.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: rate.retryAfterSeconds };
  const code = normalizeAccessCode(input.code);
  if (!code) {
    await deps.events.record({ type: "MFA_FAILED", success: false, reason: "portal_malformed_code" }, request);
    return { ok: false, code: "invalid_code" };
  }
  let result: Awaited<ReturnType<ClientAuthDeps["client"]["verifySecondFactorCode"]>>;
  try {
    result = await deps.client.verifySecondFactorCode(code, request.headers);
  } catch (error) {
    logUnexpected("segundo passo", error);
    await deps.events.record({ type: "MFA_FAILED", success: false, reason: unexpectedReason(error) }, request);
    return { ok: false, code: "unavailable" };
  }
  if (result.status === "locked") {
    await deps.events.record({ type: "MFA_FAILED", success: false, reason: "portal_locked" }, request);
    return { ok: false, code: "locked", retryAfterSeconds: result.retryAfterSeconds };
  }
  if (result.status === "invalid") {
    await deps.events.record({ type: "MFA_FAILED", success: false, reason: "portal_invalid_code" }, request);
    return { ok: false, code: "invalid_code" };
  }
  // Segunda barreira: só uma conta do portal fica com a sessão aberta por este caminho.
  const account = await deps.directory.accountById(result.userId);
  if (!isPortalAccount(account)) {
    await deps.gateway.signOut(request.headers);
    await deps.events.record({ type: "MFA_FAILED", success: false, userId: result.userId, reason: "portal_not_client_signed_out" }, request);
    return { ok: false, code: "invalid_code" };
  }
  await deps.directory.touchLastLogin(account.userId);
  await deps.events.record({ type: "MFA_VERIFIED", success: true, userId: account.userId, reason: "portal_email_code" }, request);
  await deps.events.record({ type: "LOGIN_SUCCESS", success: true, userId: account.userId, method: "PASSWORD", reason: "portal_two_step" }, request);
  return { ok: true };
}

/**
 * Pedir um código de acesso sem senha. A resposta é sempre a mesma (não diz se o e-mail tem conta). Só recebe
 * código uma conta do portal sem a verificação em dois passos ligada: com ela, entra-se com a senha e o código.
 */
export async function requestAccessCode(deps: ClientAuthDeps, input: { email: string; channel: "email" | "whatsapp" }, request: RequestContext): Promise<Result> {
  const ip = ipKey(request.ip);
  const byIp = await deps.attempts.hit(`rl:portal:code:ip:${ip}`, PORTAL_LIMITS.codeSendPerIp.max, PORTAL_LIMITS.codeSendPerIp.windowSeconds);
  if (!byIp.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: byIp.retryAfterSeconds };
  const email = normalizeEmail(input.email);
  if (!email) return { ok: false, code: "invalid_input", message: "Indique um e-mail válido." };

  if (input.channel === "whatsapp" && !deps.whatsapp.configured) {
    // TODO(ADR-042 D6): envio por WhatsApp quando houver fornecedor aprovado. Até lá, só por e-mail.
    await deps.events.record({ type: "MAGIC_LINK_SENT", success: false, email, method: "MAGIC_LINK", reason: "portal_whatsapp_unavailable" }, request);
    return { ok: false, code: "invalid_input", message: "O envio do código por WhatsApp ainda não está disponível. Peça o código por e-mail." };
  }

  const byEmail = await deps.attempts.hit(`rl:portal:code:email:${email}`, PORTAL_LIMITS.codeSendPerEmail.max, PORTAL_LIMITS.codeSendPerEmail.windowSeconds);
  if (!byEmail.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: byEmail.retryAfterSeconds };
  if (!deps.email.configured) {
    await deps.events.record({ type: "MAGIC_LINK_SENT", success: false, email, method: "MAGIC_LINK", reason: "email_not_configured" }, request);
    return { ok: false, code: "email_unavailable" };
  }

  const account = await deps.directory.accountByEmail(email);
  if (isPortalAccount(account) && !account.twoFactorEnabled) {
    try {
      const code = await deps.client.createAccessCode(email);
      await deps.email.sendAccessCode(email, code);
    } catch (error) {
      logUnexpected("código de acesso", error);
      await deps.events.record({ type: "MAGIC_LINK_SENT", success: false, userId: account.userId, email, method: "MAGIC_LINK", reason: `email_failed:${unexpectedReason(error)}`.slice(0, 120) }, request);
      return { ok: false, code: "email_failed" };
    }
    await deps.events.record({ type: "MAGIC_LINK_SENT", success: true, userId: account.userId, email, method: "MAGIC_LINK" }, request);
    return { ok: true };
  }
  const reason = !account ? "portal_unknown_email" : account.isStaff ? "portal_staff_account" : account.twoFactorEnabled && isPortalAccount(account) ? "portal_two_step_enabled" : "portal_no_access";
  await deps.events.record({ type: "MAGIC_LINK_SENT", success: false, userId: account?.userId ?? null, email, method: "MAGIC_LINK", reason }, request);
  return { ok: true };
}

/** Entrar com o código de acesso. Conta para o mesmo bloqueio que a senha. */
export async function signInWithAccessCode(deps: ClientAuthDeps, input: { email: string; code: string }, request: RequestContext): Promise<Result> {
  const ip = ipKey(request.ip);
  const rate = await deps.attempts.hit(`rl:portal:code-use:ip:${ip}`, PORTAL_LIMITS.codeUsePerIp.max, PORTAL_LIMITS.codeUsePerIp.windowSeconds);
  if (!rate.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: rate.retryAfterSeconds };
  const email = normalizeEmail(input.email);
  const code = normalizeAccessCode(input.code);
  if (!email || !code) return { ok: false, code: "invalid_code" };

  const locked = await deps.attempts.lockedFor(lockKey(ip, email));
  if (locked > 0) {
    await deps.events.record({ type: "LOGIN_FAILED", success: false, email, method: "MAGIC_LINK", reason: "portal_locked" }, request);
    return { ok: false, code: "locked", retryAfterSeconds: locked };
  }

  const account = await deps.directory.accountByEmail(email);
  const eligible = isPortalAccount(account) && !account.twoFactorEnabled;
  let outcome: Awaited<ReturnType<ClientAuthDeps["client"]["signInWithAccessCode"]>>;
  try {
    outcome = eligible ? await deps.client.signInWithAccessCode(email, code, request.headers) : { status: "invalid" };
  } catch (error) {
    logUnexpected("código de acesso", error);
    await deps.events.record({ type: "LOGIN_FAILED", success: false, userId: account?.userId ?? null, email, method: "MAGIC_LINK", reason: unexpectedReason(error) }, request);
    return { ok: false, code: "unavailable" };
  }
  if (outcome.status === "invalid") {
    await deps.events.record({ type: "LOGIN_FAILED", success: false, userId: account?.userId ?? null, email, method: "MAGIC_LINK", reason: eligible ? "portal_invalid_code" : "portal_not_eligible" }, request);
    return (await countFailure(deps, ip, email, account?.userId ?? null, request)) ?? { ok: false, code: "invalid_code" };
  }
  await deps.attempts.clear(failKey(ip, email));
  await deps.directory.touchLastLogin(outcome.userId);
  await deps.events.record({ type: "MAGIC_LINK_USED", success: true, userId: outcome.userId, email, method: "MAGIC_LINK" }, request);
  await deps.events.record({ type: "LOGIN_SUCCESS", success: true, userId: outcome.userId, email, method: "MAGIC_LINK", reason: "portal" }, request);
  return { ok: true };
}
