// Entrar (ADR-014 §2.4–2.5): limites por IP, bloqueio progressivo por IP + conta, e só depois a
// biblioteca. Quem tem 2FA recebe um desafio; a sessão só nasce com o código.
import { FAILURE_WINDOW_SECONDS, lockoutSeconds, normalizeEmail } from "@/domain/identity/auth-policies";
import type { Result } from "./errors";
import { LIMITS, ipKey } from "./limits";
import type { AttemptStore, AuthEventLog, AuthGateway, IdentityStore, RequestContext } from "./ports";

/**
 * Motivo registado quando a biblioteca ou a base falham a meio da entrada: o nome do erro e o
 * código HTTP ou de erro, nunca a mensagem (pode trazer dados do pedido). Fica em AuthEvent, que
 * sobrevive aos deploys (os registos do contentor não sobreviviam: 19/11).
 */
export function unexpectedReason(error: unknown): string {
  const e = error as { name?: unknown; statusCode?: unknown; status?: unknown; code?: unknown } | null;
  const name = typeof e?.name === "string" ? e.name : typeof error;
  const detail = [e?.statusCode, e?.status, e?.code].find((v) => typeof v === "string" || typeof v === "number");
  return `error:${name}${detail === undefined ? "" : `:${String(detail)}`}`.slice(0, 120);
}

function logUnexpected(step: string, error: unknown): void {
  // Só o nome, o código e a primeira linha: nunca a pilha completa nem os argumentos.
  const e = error as { message?: unknown } | null;
  const first = typeof e?.message === "string" ? e.message.split("\n")[0]!.slice(0, 200) : "";
  console.error(`[auth] ${step}: ${unexpectedReason(error)} ${first}`);
}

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
  let outcome: Awaited<ReturnType<AuthGateway["signInWithPassword"]>>;
  try {
    outcome = user && !user.deletedAt
      ? await deps.gateway.signInWithPassword(email, input.password, request.headers)
      : { status: "invalid" as const };
  } catch (error) {
    logUnexpected("entrar", error);
    await deps.events.record({ type: "LOGIN_FAILED", success: false, userId: user?.id ?? null, email, method: "PASSWORD", reason: unexpectedReason(error) }, request);
    return { ok: false, code: "unavailable" };
  }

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
  const method = input.kind === "totp" ? "TOTP" : "BACKUP_CODE";
  if (!valid) {
    await deps.events.record({ type: "MFA_FAILED", success: false, method, reason: "malformed_code" }, request);
    return { ok: false, code: "invalid_code" };
  }
  let result: Awaited<ReturnType<AuthGateway["verifySecondFactor"]>>;
  try {
    result = await deps.gateway.verifySecondFactor(input.kind, code, request.headers);
  } catch (error) {
    logUnexpected("segundo passo", error);
    await deps.events.record({ type: "MFA_FAILED", success: false, method, reason: unexpectedReason(error) }, request);
    return { ok: false, code: "unavailable" };
  }
  if (result.status === "locked") {
    await deps.events.record({ type: "MFA_FAILED", success: false, method, reason: "locked" }, request);
    return { ok: false, code: "locked", retryAfterSeconds: result.retryAfterSeconds };
  }
  if (result.status === "invalid") {
    await deps.events.record({ type: "MFA_FAILED", success: false, method, reason: "invalid_code" }, request);
    return { ok: false, code: "invalid_code" };
  }
  await deps.store.touchLastLogin(result.userId);
  await deps.events.record({ type: "MFA_VERIFIED", success: true, userId: result.userId, method }, request);
  if (input.kind === "backup") await deps.events.record({ type: "BACKUP_CODE_USED", success: true, userId: result.userId, method }, request);
  await deps.events.record({ type: "LOGIN_SUCCESS", success: true, userId: result.userId, method }, request);
  return { ok: true };
}
