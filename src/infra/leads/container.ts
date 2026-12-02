import "server-only";
import type { LeadReader } from "@/application/leads/list-leads";
import type { LeadAdminDeps } from "@/application/leads/manage-leads";
import { type ChallengeVerifier, type OnceStore, type SubmitLeadDeps } from "@/application/leads/submit-public-lead";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { serverEnv } from "@/infra/config/env";
import { ResendEmailSender } from "@/infra/email/resend";
import { EmailLeadNotifier } from "@/infra/leads/notifier";
import { PrismaDeletionStore } from "@/infra/governance/deletion-store";
import { PrismaLeadAdminStore, PrismaLeadStore } from "@/infra/leads/lead-store";
import { CloudflareTurnstileVerifier } from "@/infra/leads/turnstile";
import { QUOTE_COPY_TO, mailboxAddress } from "@/domain/content/contacts";
import { TURNSTILE_SITE_KEY } from "@/domain/content/turnstile";

// Composição dos pedidos de orçamento (SP-3, ADR-032). Sem SITE_ORGANIZATION_ID não há onde gravar: o formulário
// diz para usar o WhatsApp. Sem LEADS_NOTIFY_TO não há aviso por e-mail; o pedido fica no backoffice.

/** Sem Turnstile: o segredo ainda não está no servidor (ou a chave do site saiu do código). */
const noChallenge: ChallengeVerifier = { enabled: false, verify: async () => true };

const log = (event: string, detail?: Record<string, string | number | boolean>) =>
  console.info(`[leads] ${event}${detail ? ` ${JSON.stringify(detail)}` : ""}`);

/**
 * Turnstile (SP-3.10, ADR-032 §2.3): só com as duas chaves. O segredo sem a chave do site no código
 * recusaria todos os pedidos (a página não teria widget), por isso aí fica desligado.
 */
export function challengeFor(secret: string | undefined, siteKey: string | null, deps: { fetch?: typeof fetch } = {}): ChallengeVerifier {
  return secret && siteKey ? new CloudflareTurnstileVerifier({ secret, fetch: deps.fetch, log }) : noChallenge;
}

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
    ? new EmailLeadNotifier(new ResendEmailSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM }), env.LEADS_NOTIFY_TO, env.APP_URL, QUOTE_COPY_TO.map(mailboxAddress))
    : null;
  cached = {
    store: env.SITE_ORGANIZATION_ID ? new PrismaLeadStore(env.SITE_ORGANIZATION_ID) : null,
    limiter: new RedisRateLimiter(redis()),
    once: new RedisOnceStore(),
    challenge: challengeFor(env.TURNSTILE_SECRET_KEY, TURNSTILE_SITE_KEY),
    notifier,
    now: () => Date.now(),
    log,
  };
  return cached;
}

export function leadReader(): LeadReader {
  return new PrismaLeadStore(serverEnv().SITE_ORGANIZATION_ID ?? null);
}

// Pedidos no backoffice (ADR-033): registar e eliminar. Com sessão, na organização de quem está a usar.
export function leadAdmin(): LeadAdminDeps {
  return { store: new PrismaLeadAdminStore(), deletions: new PrismaDeletionStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}
