// Entrar (ADR-014 §2.4–2.5): limites por IP, bloqueio progressivo por IP + conta, e só depois a
// biblioteca. Quem tem 2FA recebe um desafio; a sessão só nasce com o código.
import { FAILURE_WINDOW_SECONDS, lockoutSeconds, normalizeEmail } from "@/domain/identity/auth-policies";
import type { Result } from "./errors";
import { LIMITS, ipKey } from "./limits";
import type { AttemptStore, AuthEventLog, AuthGateway, IdentityStore, RequestContext } from "./ports";

export interface SignInDeps {
  readonly gateway: AuthGateway;
  readonly attempts: AttemptStore;
  readonly events: AuthEventLog;
  readonly store: IdentityStore;
}

export async function signIn(
  deps: SignInDeps,
  input: { email: string; password: string },
  request: RequestContext,
): Promise<Result<{ next: "mfa" | "signed_in" }>> {
  const email = normalizeEmail(input.email);
  const ip = ipKey(request.ip);

  const rate = await deps.attempts.hit(`rl:signin:ip:${ip}`, LIMITS.signInPerIp.max, LIMITS.signInPerIp.windowSeconds);
  if (!rate.allowed) {
    await deps.events.record({ type: "LOGIN_FAILED", success: false, email, method: "PASSWORD", reason: "rate_limited" }, request);
    return { ok: false, code: "rate_limited", retryAfterSeconds: rate.retryAfterSeconds };
  }
  if (!email || input.password.length === 0 || input.password.length > 1024) {
    return { ok: false, code: "invalid_credentials" };
  }

  const lockKey = `lock:signin:${ip}:${email}`;
  const failKey = `fail:signin:${ip}:${email}`;
  const locked = await deps.attempts.lockedFor(lockKey);
  if (locked > 0) {
    // Durante o bloqueio até a senha certa é recusada (authentication.md §8).
    await deps.events.record({ type: "LOGIN_FAILED", success: false, email, method: "PASSWORD", reason: "locked" }, request);
    return { ok: false, code: "locked", retryAfterSeconds: locked };
  }

  const user = await deps.store.findUserByEmail(email);
  const outcome = user && !user.deletedAt
    ? await deps.gateway.signInWithPassword(email, input.password, request.headers)
    : { status: "invalid" as const };

  if (outcome.status === "invalid") {
    const failures = await deps.attempts.addFailure(failKey, FAILURE_WINDOW_SECONDS);
    const lockFor = lockoutSeconds(failures);
    await deps.events.record({ type: "LOGIN_FAILED", success: false, userId: user?.id ?? null, email, method: "PASSWORD", reason: user?.deletedAt ? "deactivated" : "invalid_credentials" }, request);
    if (lockFor > 0) {
      await deps.attempts.lock(lockKey, lockFor);
      await deps.events.record({ type: "ACCOUNT_LOCKED", success: true, userId: user?.id ?? null, email, reason: `${failures}_failures_${lockFor}s` }, request);
      return { ok: false, code: "locked", retryAfterSeconds: lockFor };
    }
    return { ok: false, code: "invalid_credentials" };
  }

  await deps.attempts.clear(failKey);
  if (outcome.status === "mfa_required") return { ok: true, next: "mfa" };

  // Sem 2FA ainda (primeiro acesso): a sessão só abre a configuração do MFA (layout do /admin).
  await deps.store.touchLastLogin(outcome.userId);
  await deps.events.record({ type: "LOGIN_SUCCESS", success: true, userId: outcome.userId, email, method: "PASSWORD", reason: "mfa_setup_required" }, request);
  return { ok: true, next: "signed_in" };
}

export async function verifySecondFactor(
  deps: SignInDeps,
  input: { kind: "totp" | "backup"; code: string },
  request: RequestContext,
): Promise<Result> {
  const rate = await deps.attempts.hit(`rl:2fa:ip:${ipKey(request.ip)}`, LIMITS.secondFactorPerIp.max, LIMITS.secondFactorPerIp.windowSeconds);
  if (!rate.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: rate.retryAfterSeconds };

  const code = input.kind === "totp" ? input.code.replace(/\s+/g, "") : input.code.trim();
  const valid = input.kind === "totp" ? /^\d{6}$/.test(code) : /^[A-Za-z0-9-]{8,32}$/.test(code);
  const result = valid ? await deps.gateway.verifySecondFactor(input.kind, code, request.headers) : null;
  const method = input.kind === "totp" ? "TOTP" : "BACKUP_CODE";
  if (!result) {
    await deps.events.record({ type: "MFA_FAILED", success: false, method, reason: valid ? "invalid_code" : "malformed_code" }, request);
    return { ok: false, code: "invalid_code" };
  }
  await deps.store.touchLastLogin(result.userId);
  await deps.events.record({ type: "MFA_VERIFIED", success: true, userId: result.userId, method }, request);
  if (input.kind === "backup") await deps.events.record({ type: "BACKUP_CODE_USED", success: true, userId: result.userId, method }, request);
  await deps.events.record({ type: "LOGIN_SUCCESS", success: true, userId: result.userId, method }, request);
  return { ok: true };
}
