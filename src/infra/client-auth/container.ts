import "server-only";
import type { ClientAuthDeps } from "@/application/client-auth/ports";
import { auth } from "@/infra/auth/auth";
import { redis } from "@/infra/cache/redis";
import { serverEnv } from "@/infra/config/env";
import { db } from "@/infra/db/prisma";
import { RedisAttemptStore } from "@/infra/identity/attempt-store";
import { PrismaAuthEventLog } from "@/infra/identity/auth-event-log";
import { BetterAuthGateway } from "@/infra/identity/auth-gateway";
import { Argon2PasswordHasher } from "@/infra/identity/crypto";
import { PrismaClientDirectory } from "./directory";
import { clientEmailSender } from "./email";
import { BetterAuthClientGateway } from "./gateway";
import { inviteCodeFactory } from "./invite-codes";

// Composição das dependências da entrada do cliente (ADR-042 Fase 3). A sessão, os limites e o registo de
// eventos são os mesmos da equipa (src/infra/identity/container.ts).

let cached: ClientAuthDeps | undefined;

export function clientAuth(): ClientAuthDeps {
  cached ??= {
    gateway: new BetterAuthGateway(auth),
    client: new BetterAuthClientGateway(auth),
    attempts: new RedisAttemptStore(redis()),
    events: new PrismaAuthEventLog(db),
    directory: new PrismaClientDirectory(db),
    // Resend quando RESEND_API_KEY e EMAIL_FROM existem (ADR-020); senão, a entrada di-lo ao cliente.
    email: clientEmailSender(serverEnv()),
    // TODO(ADR-042 D6): envio do código por WhatsApp quando houver fornecedor aprovado.
    whatsapp: { configured: false },
    codes: inviteCodeFactory,
    hasher: new Argon2PasswordHasher(db),
    clock: { now: () => new Date() },
  };
  return cached;
}
