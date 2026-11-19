import "server-only";
import type { AccountDeps } from "@/application/identity/account";
import type { MembersDeps } from "@/application/identity/members";
import type { Clock } from "@/application/identity/ports";
import type { ResolveDeps } from "@/application/identity/resolve-actor";
import type { SignInDeps } from "@/application/identity/sign-in";
import { auth } from "@/infra/auth/auth";
import { redis } from "@/infra/cache/redis";
import { serverEnv } from "@/infra/config/env";
import { db } from "@/infra/db/prisma";
import { emailSender } from "@/infra/email/resend";
import { RedisAttemptStore } from "@/infra/identity/attempt-store";
import { PrismaAuthEventLog } from "@/infra/identity/auth-event-log";
import { BetterAuthGateway } from "@/infra/identity/auth-gateway";
import { Argon2PasswordHasher, tokenFactory } from "@/infra/identity/crypto";
import { PrismaIdentityStore } from "@/infra/identity/identity-store";

// Composição das dependências da identidade (única ligação entre os casos de uso e a infra).

const clock: Clock = { now: () => new Date() };

export type IdentityDeps = SignInDeps & AccountDeps & MembersDeps & ResolveDeps;

let cached: IdentityDeps | undefined;

export function identity(): IdentityDeps {
  cached ??= {
    gateway: new BetterAuthGateway(auth),
    attempts: new RedisAttemptStore(redis()),
    events: new PrismaAuthEventLog(db),
    store: new PrismaIdentityStore(db),
    // Resend quando RESEND_API_KEY e EMAIL_FROM existem (ADR-020); senão, a recuperação di-lo.
    email: emailSender(serverEnv()),
    tokens: tokenFactory,
    hasher: new Argon2PasswordHasher(db),
    clock,
  };
  return cached;
}
