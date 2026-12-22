import "server-only";
import { randomBytes } from "node:crypto";
import type { NoticeDeps, PaymentGateway, PaymentsDeps } from "@/application/billing/ports";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { serverEnv, type PaymentsEnv, type PaymentsToolsEnv } from "@/infra/config/env";
import { APPYPAY_ENVIRONMENTS, AppyPayGateway } from "./appypay";
import { FakePaymentGateway } from "./fake-gateway";
import { HeaderNoticeSecret, PrismaGatewayNotices } from "./notices";
import { payCodes } from "./pay-codes";
import { AuditPaymentAlerts, PrismaPaymentsStore } from "./store";

// Composição dos pagamentos por referência (ADR-046 §3). O gateway é escolhido por configuração
// (PAYMENTS_GATEWAY): sem ela não há pagamentos, e quem chama recebe `null` em vez de um gateway que não cobra.

export class PaymentsConfigError extends Error {
  constructor(reason: string) {
    // Só o motivo: nunca um valor da configuração.
    super(`Configuração dos pagamentos inválida: ${reason}.`);
    this.name = "PaymentsConfigError";
  }
}

/**
 * O gateway que a configuração pede, ou `null` com os pagamentos desligados. A validação do arranque
 * (`serverEnv`) já recusa as combinações erradas; aqui confirma-se outra vez, porque é o último sítio antes do
 * dinheiro: o gateway falso e o ambiente de testes nunca correm em produção, e a AppyPay verdadeira só em produção.
 */
export function gatewayFor(env: PaymentsEnv, deps: GatewayOverrides = {}): PaymentGateway | null {
  return build(env, deps, true);
}

/**
 * O gateway da tarefa de reconciliação (scripts/ops/payments-reconcile.ts): as mesmas regras, sem o valor do
 * cabeçalho do aviso, que a tarefa não recebe porque não atende avisos.
 */
export function taskGatewayFor(env: PaymentsToolsEnv, deps: GatewayOverrides = {}): PaymentGateway | null {
  return build(env, deps, false);
}

interface GatewayOverrides { readonly fetch?: typeof fetch; readonly now?: () => Date }

function build(env: Omit<PaymentsEnv, "APPYPAY_WEBHOOK_SECRET"> & Partial<Pick<PaymentsEnv, "APPYPAY_WEBHOOK_SECRET">>, deps: GatewayOverrides, receivesNotices: boolean): PaymentGateway | null {
  const choice = env.PAYMENTS_GATEWAY;
  if (choice === undefined) return null;
  const production = env.NODE_ENV === "production";
  if (production && choice !== "appypay") throw new PaymentsConfigError("em produção só a AppyPay verdadeira");
  if (!production && choice === "appypay") throw new PaymentsConfigError("a AppyPay verdadeira só em produção");
  if (choice === "fake") return new FakePaymentGateway({ environment: env.NODE_ENV, ...(deps.now ? { now: deps.now } : {}) });

  const { APPYPAY_CLIENT_ID: clientId, APPYPAY_CLIENT_SECRET: clientSecret, APPYPAY_REFERENCE_KEY: referenceKey } = env;
  // O valor do cabeçalho do aviso não é usado pelo gateway, mas sem ele os avisos não se aceitam: vão os quatro.
  if (clientId === undefined || clientSecret === undefined || referenceKey === undefined || (receivesNotices && env.APPYPAY_WEBHOOK_SECRET === undefined)) {
    throw new PaymentsConfigError("faltam valores da AppyPay");
  }
  return new AppyPayGateway({
    ...APPYPAY_ENVIRONMENTS[choice === "appypay" ? "production" : "test"],
    clientId, clientSecret, referenceKey,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });
}

/** Como a configuração deixa os pagamentos, para as páginas e a verificação. Sem valores. */
export function paymentsMode(env: Pick<PaymentsEnv, "PAYMENTS_GATEWAY">): "off" | "fake" | "appypay-test" | "appypay" {
  return env.PAYMENTS_GATEWAY ?? "off";
}

let cached: { readonly deps: PaymentsDeps | null } | undefined;

const PROCESS_GATEWAY = Symbol.for("versaostudio.payments.gateway");
type WithGateway = typeof globalThis & { [PROCESS_GATEWAY]?: { readonly gateway: PaymentGateway | null } };

/**
 * Um só gateway por processo. O Next pode carregar este módulo mais do que uma vez (rotas, páginas e acções, e de
 * novo a cada alteração em desenvolvimento); o gateway falso guarda as cobranças em memória e tem de ser o mesmo
 * em todos. A AppyPay só ganha com isto: o token fica num sítio.
 */
function processGateway(env: PaymentsEnv): PaymentGateway | null {
  const holder = globalThis as WithGateway;
  holder[PROCESS_GATEWAY] ??= { gateway: gatewayFor(env) };
  return holder[PROCESS_GATEWAY].gateway;
}

/**
 * Chamado uma vez ao arrancar o servidor (src/instrumentation.ts): com a AppyPay, o token pede-se já e renova-se
 * antes de acabar, para nenhuma referência esperar por ele. Com os pagamentos desligados ou o gateway falso, nada.
 */
export function keepPaymentsGatewayWarm(): void {
  const gateway = processGateway(serverEnv());
  if (gateway instanceof AppyPayGateway) gateway.keepTokenWarm();
}

/** As peças dos casos de uso dos pagamentos, ou `null` com os pagamentos desligados. */
export function paymentsDeps(): PaymentsDeps | null {
  if (cached) return cached.deps;
  const env = serverEnv();
  const gateway = processGateway(env);
  cached = {
    deps: gateway === null ? null : {
      store: new PrismaPaymentsStore(),
      gateway,
      limiter: new RedisRateLimiter(redis()),
      clock: { now: () => new Date() },
      codes: payCodes,
      entropy: { bytes: (length) => randomBytes(length) },
      alerts: new AuditPaymentAlerts(),
      siteUrl: env.APP_URL,
    },
  };
  return cached.deps;
}

let cachedNotices: { readonly deps: NoticeDeps | null } | undefined;

/**
 * As peças do aviso do gateway, ou `null` quando não há avisos a aceitar: pagamentos desligados, ou sem o valor
 * do cabeçalho (o gateway falso não manda avisos). Com `null`, a rota recusa tudo.
 */
export function paymentNoticeDeps(): NoticeDeps | null {
  if (cachedNotices) return cachedNotices.deps;
  const deps = paymentsDeps();
  const secret = serverEnv().APPYPAY_WEBHOOK_SECRET;
  cachedNotices = {
    deps: deps === null || secret === undefined ? null : {
      store: deps.store, gateway: deps.gateway, limiter: deps.limiter, clock: deps.clock, alerts: deps.alerts,
      notices: new PrismaGatewayNotices(), secret: new HeaderNoticeSecret(secret),
    },
  };
  return cachedNotices.deps;
}
