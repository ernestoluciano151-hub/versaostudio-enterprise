import "server-only";
import type { AccountDeps } from "@/application/identity/account";
import type { MembersDeps } from "@/application/identity/members";
import type { Clock, EmailSender } from "@/application/identity/ports";
import type { ResolveDeps } from "@/application/identity/resolve-actor";
import type { SignInDeps } from "@/application/identity/sign-in";
import { auth } from "@/infra/auth/auth";
import { redis } from "@/infra/cache/redis";
import { db } from "@/infra/db/prisma";
import { RedisAttemptStore } from "@/infra/identity/attempt-store";
import { PrismaAuthEventLog } from "@/infra/identity/auth-event-log";
import { BetterAuthGateway } from "@/infra/identity/auth-gateway";
import { Argon2PasswordHasher, tokenFactory } from "@/infra/identity/crypto";
import { PrismaIdentityStore } from "@/infra/identity/identity-store";

// Composição das dependências da identidade (única ligação entre os casos de uso e a infra).

/** Sem fornecedor de e-mail configurado (Resend pendente, ADR-014 §1): a recuperação di-lo. */
const emailSender: EmailSender = {
  configured: false,
  async sendPasswordReset() {
    throw new Error("Envio de e-mail não configurado.");
  },
};

const clock: Clock = { now: () => new Date() };

export type IdentityDeps = SignInDeps & AccountDeps & MembersDeps & ResolveDeps;

let cached: IdentityDeps | undefined;

export function identity(): IdentityDeps {
  cached ??= {
    gateway: new BetterAuthGateway(auth),
    attempts: new RedisAttemptStore(redis()),
    events: new PrismaAuthEventLog(db),
    store: new PrismaIdentityStore(db),
    email: emailSender,
    tokens: tokenFactory,
    hasher: new Argon2PasswordHasher(db),
    clock,
  };
  return cached;
}
