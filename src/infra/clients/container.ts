import "server-only";
import type { ClientsDeps } from "@/application/clients/manage-clients";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { clientAuth } from "@/infra/client-auth/container";
import { serverEnv } from "@/infra/config/env";
import { ResendEmailSender } from "@/infra/email/resend";
import { PrismaClientsStore, ResendInvitationMailer, disabledInvitationMailer } from "./store";

// Composição dos clientes no backoffice (ADR-040). Os convites usam as mesmas peças da entrada do cliente
// (códigos, relógio, directório); o e-mail do convite só existe com RESEND_API_KEY e EMAIL_FROM (ADR-020).

let cached: ClientsDeps | undefined;

export function clientsAdmin(): ClientsDeps {
  if (cached) return cached;
  const env = serverEnv();
  const portal = clientAuth();
  cached = {
    store: new PrismaClientsStore(),
    limiter: new RedisRateLimiter(redis()),
    invitations: { codes: portal.codes, clock: portal.clock, directory: portal.directory },
    mailer: env.RESEND_API_KEY && env.EMAIL_FROM
      ? new ResendInvitationMailer(new ResendEmailSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM }))
      : disabledInvitationMailer,
    siteUrl: env.APP_URL,
  };
  return cached;
}
