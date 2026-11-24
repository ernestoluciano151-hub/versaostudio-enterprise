import "server-only";
import type { LeadReader } from "@/application/leads/list-leads";
import { type ChallengeVerifier, type OnceStore, type SubmitLeadDeps } from "@/application/leads/submit-public-lead";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { serverEnv } from "@/infra/config/env";
import { ResendEmailSender } from "@/infra/email/resend";
import { EmailLeadNotifier } from "@/infra/leads/notifier";
import { PrismaLeadStore } from "@/infra/leads/lead-store";

// Composição dos pedidos de orçamento (SP-3, ADR-032). Sem SITE_ORGANIZATION_ID não há onde gravar: o formulário
// diz para usar o WhatsApp. Sem LEADS_NOTIFY_TO não há aviso por e-mail; o pedido fica no backoffice.

/** Turnstile (D7): entra quando o responsável criar o widget e der a chave do site (ADR-032 §2.3). */
const challenge: ChallengeVerifier = { enabled: false, verify: async () => true };

class RedisOnceStore implements OnceStore {
  async claim(key: string, ttlSeconds: number): Promise<boolean> {
    return (await redis().set(`vs:once:${key}`, "1", "EX", ttlSeconds, "NX")) === "OK";
  }
}

let cached: SubmitLeadDeps | undefined;

export function leadDeps(): SubmitLeadDeps {
  if (cached) return cached;
  const env = serverEnv();
  const notifier = env.LEADS_NOTIFY_TO && env.RESEND_API_KEY && env.EMAIL_FROM
    ? new EmailLeadNotifier(new ResendEmailSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM }), env.LEADS_NOTIFY_TO, env.APP_URL)
    : null;
  cached = {
    store: env.SITE_ORGANIZATION_ID ? new PrismaLeadStore(env.SITE_ORGANIZATION_ID) : null,
    limiter: new RedisRateLimiter(redis()),
    once: new RedisOnceStore(),
    challenge,
    notifier,
    now: () => Date.now(),
    log: (event, detail) => console.info(`[leads] ${event}${detail ? ` ${JSON.stringify(detail)}` : ""}`),
  };
  return cached;
}

export function leadReader(): LeadReader {
  return new PrismaLeadStore(serverEnv().SITE_ORGANIZATION_ID ?? null);
}
