// A escolha do gateway de pagamentos por configuração (ADR-046 §3): PAYMENTS_GATEWAY e os quatro valores da
// AppyPay em src/infra/config/env.ts, e a composição em src/infra/payments/container.ts. Em produção só a
// AppyPay verdadeira; fora de produção nunca. Os valores daqui são de teste: nenhum é uma credencial verdadeira.
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { parsePaymentsToolsEnv, parseServerEnv, type PaymentsEnv } from "@/infra/config/env";
import { FILE_SECRETS } from "@/infra/config/secrets";
import { APPYPAY_ENVIRONMENTS, AppyPayGateway } from "@/infra/payments/appypay";
import { PaymentsConfigError, gatewayFor, paymentsMode, taskGatewayFor } from "@/infra/payments/container";
import { FakePaymentGateway } from "@/infra/payments/fake-gateway";

const VALUES = {
  APPYPAY_CLIENT_ID: "11111111-2222-3333-4444-555555555555",
  APPYPAY_CLIENT_SECRET: "Segredo~De.Teste_Nao-E-Verdadeiro8",
  APPYPAY_REFERENCE_KEY: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  APPYPAY_WEBHOOK_SECRET: "valor-de-teste-do-cabecalho-do-aviso-0001",
} as const;
const NAMES = Object.keys(VALUES) as (keyof typeof VALUES)[];
const fileOf = (name: string): string => `/run/secrets/${name.toLowerCase()}`;

const DEV = {
  NODE_ENV: "development", APP_URL: "http://localhost:3000", REDIS_URL: "redis://127.0.0.1:6380",
  DATABASE_URL: "postgresql://versaostudio_app:x@127.0.0.1:5433/versaostudio", BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
};
const PROD = {
  NODE_ENV: "production", APP_URL: "https://versaodigitallda.com", REDIS_URL: "redis://redis:6379",
  BETTER_AUTH_SECRET_FILE: "/run/secrets/better_auth_secret", DATABASE_URL_FILE: "/run/secrets/database_url_app",
  ...Object.fromEntries(NAMES.map((name) => [`${name}_FILE`, fileOf(name)])),
};
const BASE_FILES = {
  "/run/secrets/better_auth_secret": `1:${randomBytes(32).toString("hex")}\n`,
  "/run/secrets/database_url_app": "postgresql://versaostudio_app:x@postgres:5432/versaostudio\n",
};
const files = (values: Partial<Record<keyof typeof VALUES, string>> = VALUES): Record<string, string> => ({
  ...BASE_FILES, ...Object.fromEntries(NAMES.map((name) => [fileOf(name), values[name] === undefined ? "" : `${values[name]}\n`])),
});
const reader = (f: Record<string, string>) => (path: string) => {
  if (f[path] === undefined) throw new Error("ENOENT");
  return f[path]!;
};
const message = (source: Record<string, string | undefined>, f: Record<string, string> = {}): string => {
  try {
    parseServerEnv(source, reader(f));
    return "";
  } catch (error) {
    return (error as Error).message;
  }
};

describe("configuração dos pagamentos (env.ts)", () => {
  it("sem PAYMENTS_GATEWAY e sem valores: pagamentos desligados, e a aplicação arranca", () => {
    expect(parseServerEnv(DEV).PAYMENTS_GATEWAY).toBeUndefined();
    const env = parseServerEnv(PROD, reader(files({})));
    expect(env.PAYMENTS_GATEWAY).toBeUndefined();
    for (const name of NAMES) expect(env[name]).toBeUndefined();
  });

  it("os quatro valores da AppyPay são segredos: em produção só por ficheiro", () => {
    for (const name of NAMES) {
      expect(FILE_SECRETS).toContain(name);
      const noFile = Object.fromEntries(Object.entries(PROD).filter(([k]) => k !== `${name}_FILE`));
      const text = message({ ...noFile, PAYMENTS_GATEWAY: "appypay", [name]: VALUES[name] }, files());
      expect(text).toContain(`${name} (em produção só por ${name}_FILE)`);
      expect(text).not.toContain(VALUES[name]);
    }
  });

  it("produção com a AppyPay: lê os quatro dos ficheiros", () => {
    const env = parseServerEnv({ ...PROD, PAYMENTS_GATEWAY: "appypay" }, reader(files()));
    expect(env.PAYMENTS_GATEWAY).toBe("appypay");
    for (const name of NAMES) expect(env[name]).toBe(VALUES[name]);
  });

  it("em produção nunca o gateway falso nem o ambiente de testes", () => {
    expect(message({ ...PROD, PAYMENTS_GATEWAY: "fake" }, files({}))).toMatch(/PAYMENTS_GATEWAY/);
    expect(message({ ...PROD, PAYMENTS_GATEWAY: "appypay-test" }, files())).toMatch(/PAYMENTS_GATEWAY/);
  });

  it("fora de produção nunca a AppyPay verdadeira; o falso e o ambiente de testes servem", () => {
    expect(message({ ...DEV, PAYMENTS_GATEWAY: "appypay", ...VALUES })).toMatch(/PAYMENTS_GATEWAY/);
    expect(parseServerEnv({ ...DEV, PAYMENTS_GATEWAY: "fake" }).PAYMENTS_GATEWAY).toBe("fake");
    expect(parseServerEnv({ ...DEV, PAYMENTS_GATEWAY: "appypay-test", ...VALUES }).PAYMENTS_GATEWAY).toBe("appypay-test");
    expect(parseServerEnv({ ...DEV, NODE_ENV: "test", PAYMENTS_GATEWAY: "fake" }).PAYMENTS_GATEWAY).toBe("fake");
  });

  it("os quatro valores vão juntos: com um em falta não arranca", () => {
    for (const missing of NAMES) {
      const partial = Object.fromEntries(NAMES.filter((n) => n !== missing).map((n) => [n, VALUES[n]]));
      expect(message({ ...PROD, PAYMENTS_GATEWAY: "appypay" }, files(partial)), missing).toMatch(/APPYPAY_\*/);
      expect(message({ ...DEV, PAYMENTS_GATEWAY: "appypay-test", ...partial }), missing).toMatch(/APPYPAY_\*/);
    }
  });

  it("a AppyPay sem valores, ou valores sem a AppyPay: não arranca", () => {
    expect(message({ ...PROD, PAYMENTS_GATEWAY: "appypay" }, files({}))).toMatch(/PAYMENTS_GATEWAY/);
    expect(message({ ...DEV, PAYMENTS_GATEWAY: "appypay-test" })).toMatch(/PAYMENTS_GATEWAY/);
    expect(message(PROD, files())).toMatch(/APPYPAY_\*/);
    expect(message({ ...DEV, ...VALUES })).toMatch(/APPYPAY_\*/);
    expect(message({ ...DEV, PAYMENTS_GATEWAY: "fake", ...VALUES })).toMatch(/APPYPAY_\*/);
  });

  it("um gateway que não existe e valores fora do formato não arrancam, e a mensagem não tem o valor", () => {
    expect(message({ ...DEV, PAYMENTS_GATEWAY: "stripe" })).toMatch(/PAYMENTS_GATEWAY/);
    expect(message({ ...DEV, PAYMENTS_GATEWAY: "" })).toMatch(/PAYMENTS_GATEWAY/);
    const bad: Record<keyof typeof VALUES, string[]> = {
      APPYPAY_CLIENT_ID: ["curto", "com espaço 12345678", `${"a".repeat(65)}`],
      APPYPAY_CLIENT_SECRET: ["curto-de-mais", "segredo com espaços no meio 123", "segredo-com-acentuação-123456"],
      APPYPAY_REFERENCE_KEY: ["curta", "chave_com_sublinhado_123", "chave/com/barras/12345"],
      APPYPAY_WEBHOOK_SECRET: ["curto-de-mais-para-um-segredo", "valor com espaços que tem mais de 32 letras", `${"a".repeat(129)}`],
    };
    for (const name of NAMES) {
      for (const value of bad[name]) {
        const text = message({ ...PROD, PAYMENTS_GATEWAY: "appypay" }, files({ ...VALUES, [name]: value }));
        expect(text, `${name}: ${value}`).toContain(name);
        expect(text).not.toContain(value);
      }
    }
  });
});

describe("a escolha do gateway (container.ts)", () => {
  const env = (o: Partial<PaymentsEnv>): PaymentsEnv => ({
    NODE_ENV: "development", PAYMENTS_GATEWAY: undefined, APPYPAY_CLIENT_ID: undefined, APPYPAY_CLIENT_SECRET: undefined,
    APPYPAY_REFERENCE_KEY: undefined, APPYPAY_WEBHOOK_SECRET: undefined, ...o,
  });
  /** Um fetch que regista os endereços e responde como o token do Azure AD e uma lista vazia. */
  function recording() {
    const calls: { url: string; body: string }[] = [];
    const fake = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? "") });
      return String(url).includes("/oauth2/token")
        ? new Response(JSON.stringify({ access_token: "token-de-teste", expires_in: "3599" }), { status: 200 })
        : new Response(JSON.stringify({ payments: [] }), { status: 200 });
    }) as typeof fetch;
    return { calls, fake };
  }

  it("sem PAYMENTS_GATEWAY não há gateway: pagamentos desligados", () => {
    expect(gatewayFor(env({}))).toBeNull();
    expect(gatewayFor(env({ NODE_ENV: "production" }))).toBeNull();
    expect(paymentsMode(env({}))).toBe("off");
    expect(paymentsMode(env({ PAYMENTS_GATEWAY: "appypay" }))).toBe("appypay");
  });

  it("«fake» dá o gateway falso, fora de produção", () => {
    expect(gatewayFor(env({ PAYMENTS_GATEWAY: "fake" }))).toBeInstanceOf(FakePaymentGateway);
    expect(gatewayFor(env({ NODE_ENV: "test", PAYMENTS_GATEWAY: "fake" }))).toBeInstanceOf(FakePaymentGateway);
  });

  it("em produção o gateway falso e o ambiente de testes são recusados, mesmo que a validação do arranque falhasse", () => {
    expect(() => gatewayFor(env({ NODE_ENV: "production", PAYMENTS_GATEWAY: "fake" }))).toThrow(PaymentsConfigError);
    expect(() => gatewayFor(env({ NODE_ENV: "production", PAYMENTS_GATEWAY: "appypay-test", ...VALUES }))).toThrow(PaymentsConfigError);
  });

  it("fora de produção a AppyPay verdadeira é recusada", () => {
    for (const NODE_ENV of ["development", "test"] as const) {
      expect(() => gatewayFor(env({ NODE_ENV, PAYMENTS_GATEWAY: "appypay", ...VALUES }))).toThrow(PaymentsConfigError);
    }
  });

  it("«appypay-test» fala com o ambiente de testes e «appypay» com a produção, cada um com o seu token e resource", async () => {
    const cases = [
      { e: env({ PAYMENTS_GATEWAY: "appypay-test", ...VALUES }), target: APPYPAY_ENVIRONMENTS.test },
      { e: env({ NODE_ENV: "production", PAYMENTS_GATEWAY: "appypay", ...VALUES }), target: APPYPAY_ENVIRONMENTS.production },
    ];
    for (const { e, target } of cases) {
      const { calls, fake } = recording();
      const gateway = gatewayFor(e, { fetch: fake });
      expect(gateway).toBeInstanceOf(AppyPayGateway);
      expect(await gateway!.getCharge("VD0123456789ABC")).toEqual({ outcome: "not_found" });
      expect(calls.map((c) => c.url)).toEqual([target.tokenUrl, `${target.apiBaseUrl}/charges?merchantTransactionId=VD0123456789ABC`]);
      expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
        grant_type: "client_credentials", client_id: VALUES.APPYPAY_CLIENT_ID, client_secret: VALUES.APPYPAY_CLIENT_SECRET, resource: target.resource,
      });
    }
  });

  it("a AppyPay sem os quatro valores não se constrói, e o erro não mostra valores", () => {
    for (const missing of NAMES) {
      let caught: unknown = null;
      try {
        gatewayFor(env({ PAYMENTS_GATEWAY: "appypay-test", ...VALUES, [missing]: undefined }));
      } catch (error) {
        caught = error;
      }
      expect(caught, missing).toBeInstanceOf(PaymentsConfigError);
      for (const value of Object.values(VALUES)) expect(`${(caught as Error).message} ${inspect(caught)}`).not.toContain(value);
    }
  });
});

describe("a tarefa de reconciliação (parsePaymentsToolsEnv e taskGatewayFor)", () => {
  const TASK_NAMES = NAMES.filter((name) => name !== "APPYPAY_WEBHOOK_SECRET");
  const taskSource = { NODE_ENV: "production", PAYMENTS_GATEWAY: "appypay", DATABASE_URL_FILE: "/run/secrets/database_url_app", ...Object.fromEntries(TASK_NAMES.map((name) => [`${name}_FILE`, fileOf(name)])) };
  const taskMessage = (source: Record<string, string | undefined>, f: Record<string, string>): string => {
    try {
      parsePaymentsToolsEnv(source, reader(f));
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  };

  it("recebe só a base, a escolha do gateway e os três valores da consulta: sem o valor do cabeçalho do aviso", () => {
    const env = parsePaymentsToolsEnv(taskSource, reader(files()));
    expect(Object.keys(env).sort()).toEqual(["APPYPAY_CLIENT_ID", "APPYPAY_CLIENT_SECRET", "APPYPAY_REFERENCE_KEY", "DATABASE_URL", "NODE_ENV", "PAYMENTS_GATEWAY"]);
    // O que o resto do app.env traz (o serviço usa o mesmo env_file) não entra.
    const noisy = parsePaymentsToolsEnv({ ...taskSource, APP_URL: "https://versaodigitallda.com", REDIS_URL: "redis://redis:6379", APPYPAY_WEBHOOK_SECRET_FILE: fileOf("APPYPAY_WEBHOOK_SECRET") }, reader(files()));
    expect(noisy).toEqual(env);
    expect(taskGatewayFor(env)).toBeInstanceOf(AppyPayGateway);
  });

  it("o e-mail do comprovativo: a chave e o remetente vão juntos; sem os dois a tarefa corre na mesma", () => {
    const key = `re_${"k".repeat(24)}`;
    const withEmail = parsePaymentsToolsEnv({ ...taskSource, RESEND_API_KEY_FILE: "/run/secrets/resend_api_key", EMAIL_FROM: "Versão Digital <geral@versaodigitallda.com>" }, reader({ ...files(), "/run/secrets/resend_api_key": key }));
    expect(withEmail).toMatchObject({ RESEND_API_KEY: key, EMAIL_FROM: "Versão Digital <geral@versaodigitallda.com>" });
    expect(taskMessage({ ...taskSource, EMAIL_FROM: "geral@versaodigitallda.com" }, files())).toContain("RESEND_API_KEY+EMAIL_FROM");
    expect(taskMessage({ ...taskSource, RESEND_API_KEY_FILE: "/run/secrets/resend_api_key" }, { ...files(), "/run/secrets/resend_api_key": key })).toContain("RESEND_API_KEY+EMAIL_FROM");
    expect(taskMessage({ ...taskSource, RESEND_API_KEY_FILE: "/run/secrets/resend_api_key" }, { ...files(), "/run/secrets/resend_api_key": key })).not.toContain(key);
  });

  it("com os pagamentos desligados (ficheiros vazios, sem PAYMENTS_GATEWAY) não há gateway nem erro", () => {
    const env = parsePaymentsToolsEnv({ ...taskSource, PAYMENTS_GATEWAY: undefined }, reader(files({})));
    expect(env.PAYMENTS_GATEWAY).toBeUndefined();
    expect(taskGatewayFor(env)).toBeNull();
  });

  it("com um valor em falta, ou a AppyPay sem valores, a tarefa não corre, e a mensagem só tem nomes", () => {
    for (const missing of TASK_NAMES) {
      const text = taskMessage(taskSource, files({ ...VALUES, [missing]: undefined }));
      expect(text, missing).toContain("APPYPAY_*");
      for (const value of Object.values(VALUES)) expect(text).not.toContain(value);
    }
    expect(taskMessage(taskSource, files({}))).toContain("PAYMENTS_GATEWAY");
    expect(taskMessage({ ...taskSource, DATABASE_URL_FILE: undefined }, files())).toContain("DATABASE_URL");
  });

  it("as regras de produção são as mesmas da app: nunca o falso nem o de testes, e a verdadeira só em produção", () => {
    const env = parsePaymentsToolsEnv(taskSource, reader(files()));
    expect(() => taskGatewayFor({ ...env, PAYMENTS_GATEWAY: "fake" })).toThrow(PaymentsConfigError);
    expect(() => taskGatewayFor({ ...env, PAYMENTS_GATEWAY: "appypay-test" })).toThrow(PaymentsConfigError);
    expect(() => taskGatewayFor({ ...env, NODE_ENV: "development" })).toThrow(PaymentsConfigError);
    expect(taskGatewayFor({ ...env, NODE_ENV: "test", PAYMENTS_GATEWAY: "fake" })).toBeInstanceOf(FakePaymentGateway);
  });

  it("a app continua a exigir o valor do cabeçalho do aviso; a tarefa não", () => {
    const three = { NODE_ENV: "development" as const, PAYMENTS_GATEWAY: "appypay-test" as const, ...VALUES, APPYPAY_WEBHOOK_SECRET: undefined };
    expect(() => gatewayFor(three)).toThrow(PaymentsConfigError);
    expect(taskGatewayFor({ ...three, DATABASE_URL: DEV.DATABASE_URL })).toBeInstanceOf(AppyPayGateway);
  });
});
