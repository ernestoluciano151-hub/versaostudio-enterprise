// Cloudflare Turnstile no formulário de orçamento (SP-3.10, ADR-032 §2.3): o widget só em produção e com a chave
// do site; o servidor confirma cada resposta na Cloudflare (válida, desta página, desta acção) e falha fechado;
// o segredo só por ficheiro em produção; sem as duas chaves, a verificação fica desligada.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  TURNSTILE_ACTION, TURNSTILE_FIELD, TURNSTILE_SITE_KEY, TURNSTILE_SITEVERIFY_URL, turnstileWidget,
} from "@/domain/content/turnstile";
import { TurnstileField } from "@/app/(public)/contacto/turnstile-field";
import { parseServerEnv } from "@/infra/config/env";
import { challengeFor } from "@/infra/leads/container";
import { CloudflareTurnstileVerifier } from "@/infra/leads/turnstile";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
// Valores gerados na hora: nenhuma chave fica escrita no teste.
const SECRET = `0x${randomBytes(16).toString("hex")}`;
const SITE = `0x${randomBytes(11).toString("hex")}`;

type Reply = { status?: number; body?: unknown; throws?: Error };
function fakeFetch(reply: Reply) {
  return vi.fn<typeof fetch>(async () => {
    if (reply.throws) throw reply.throws;
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
  });
}
const good = { success: true, hostname: "versaodigitallda.com", action: TURNSTILE_ACTION };

function verifier(reply: Reply) {
  const fetch = fakeFetch(reply);
  const events: string[] = [];
  const v = new CloudflareTurnstileVerifier({ secret: SECRET, fetch, log: (e, d) => events.push(`${e} ${JSON.stringify(d ?? {})}`) });
  return { v, fetch, events };
}

describe("turnstileWidget", () => {
  it("em produção, com a chave do site: a chave e a acção", () => {
    expect(turnstileWidget(SITE, "production")).toEqual({ siteKey: SITE, action: TURNSTILE_ACTION });
  });

  it("fora de produção ou sem chave: nada (o next dev e os testes não chamam a Cloudflare)", () => {
    for (const env of ["development", "test", undefined]) expect(turnstileWidget(SITE, env), String(env)).toBeNull();
    expect(turnstileWidget(null, "production")).toBeNull();
  });

  it("chave fora do formato: recusa (parte o build em vez de publicar lixo)", () => {
    for (const bad of ["", "1x123", SITE.slice(2), `${SITE}"`, `${SITE}<`]) expect(() => turnstileWidget(bad, "production"), bad).toThrow(/Turnstile/);
  });

  it("a chave do código é nula ou válida, numa linha que o verify.sh sabe ler", () => {
    if (TURNSTILE_SITE_KEY !== null) expect(TURNSTILE_SITE_KEY).toMatch(/^0x[A-Za-z0-9_-]{16,64}$/);
    expect(read("src/domain/content/turnstile.ts")).toMatch(/^export const TURNSTILE_SITE_KEY: string \| null = (null|"0x[A-Za-z0-9_-]{16,64}");( \/\/ gitleaks:allow)?$/m);
  });
});

describe("componente TurnstileField", () => {
  const render = (nodeEnv: string) => renderToStaticMarkup(createElement(TurnstileField, { attempt: 0, nodeEnv }));

  it("em produção, o lugar do widget; fora de produção, nada", () => {
    if (TURNSTILE_SITE_KEY !== null) expect(render("production")).toBe('<div class="min-h-0" data-turnstile=""></div>');
    expect(render("development")).toBe("");
  });

  it("está dentro do formulário (o widget põe lá o campo da resposta) e recomeça depois de cada envio recusado", () => {
    const form = read("src/app/(public)/contacto/quote-form.tsx");
    expect(form).toMatch(/<TurnstileField attempt=\{state\} \/>/);
    expect(form.indexOf("<TurnstileField")).toBeGreaterThan(form.indexOf("<form"));
    expect(form.indexOf("<TurnstileField")).toBeLessThan(form.indexOf("</form>"));
    expect(TURNSTILE_FIELD).toBe("cf-turnstile-response");
    expect(read("src/app/(public)/contacto/turnstile-field.tsx")).toMatch(/"response-field-name": TURNSTILE_FIELD/);
  });
});

describe("CloudflareTurnstileVerifier", () => {
  it("resposta válida, desta página e desta acção: aceita; manda o segredo, a resposta e o IP", async () => {
    const { v, fetch } = verifier({ body: good });
    expect(await v.verify("resposta", "102.0.0.9")).toBe(true);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(TURNSTILE_SITEVERIFY_URL);
    expect(init?.method).toBe("POST");
    const body = new URLSearchParams(String(init?.body));
    expect(Object.fromEntries(body)).toEqual({ secret: SECRET, response: "resposta", remoteip: "102.0.0.9" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("o www também conta; sem IP, não manda remoteip", async () => {
    const { v, fetch } = verifier({ body: { ...good, hostname: "www.versaodigitallda.com" } });
    expect(await v.verify("resposta", null)).toBe(true);
    expect(new URLSearchParams(String(fetch.mock.calls[0]![1]?.body)).has("remoteip")).toBe(false);
  });

  it("recusada pela Cloudflare: recusa e regista só os códigos, nunca o segredo nem a resposta", async () => {
    const { v, events } = verifier({ body: { success: false, "error-codes": ["timeout-or-duplicate"] } });
    expect(await v.verify("resposta-secreta", null)).toBe(false);
    expect(events).toEqual(['lead.challenge_rejected {"codes":"timeout-or-duplicate"}']);
    expect(events.join()).not.toContain(SECRET);
    expect(events.join()).not.toContain("resposta-secreta");
  });

  it("válida mas de outro site ou de outra acção: recusa (uma resposta não serve para outro formulário)", async () => {
    for (const body of [{ ...good, hostname: "outro-site.com" }, { ...good, hostname: undefined }, { ...good, action: "login" }, { ...good, action: undefined }]) {
      expect(await verifier({ body }).v.verify("resposta", null), JSON.stringify(body)).toBe(false);
    }
  });

  it("falha fechada: erro HTTP, resposta estranha, sem rede ou sem resposta a tempo", async () => {
    for (const reply of [{ status: 500, body: good }, { body: { ok: 1 } }, { body: "nada" }, { throws: new TypeError("fetch failed") }, { throws: new DOMException("t", "TimeoutError") }]) {
      const { v, events } = verifier(reply);
      expect(await v.verify("resposta", null), JSON.stringify(reply)).toBe(false);
      expect(events[0], JSON.stringify(reply)).toMatch(/^lead\.challenge_unreachable/);
    }
  });
});

describe("challengeFor (composição)", () => {
  it("só com o segredo e a chave do site; com um só, desligado", () => {
    expect(challengeFor(SECRET, SITE).enabled).toBe(true);
    expect(challengeFor(undefined, SITE).enabled).toBe(false);
    expect(challengeFor(SECRET, null).enabled).toBe(false);
  });

  it("ligado, usa a Cloudflare", async () => {
    const fetch = fakeFetch({ body: good });
    expect(await challengeFor(SECRET, SITE, { fetch }).verify("resposta", null)).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("TURNSTILE_SECRET_KEY no servidor", () => {
  const PROD = {
    NODE_ENV: "production",
    APP_URL: "https://versaodigitallda.com",
    REDIS_URL: "redis://redis:6379",
    BETTER_AUTH_SECRET_FILE: "/run/secrets/better_auth_secret",
    DATABASE_URL_FILE: "/run/secrets/database_url_app",
    TURNSTILE_SECRET_KEY_FILE: "/run/secrets/turnstile_secret_key",
  };
  const files = (secret: string): Record<string, string> => ({
    "/run/secrets/better_auth_secret": `1:${randomBytes(32).toString("hex")}\n`,
    "/run/secrets/database_url_app": "postgresql://versaostudio_app:x@postgres:5432/versaostudio\n",
    "/run/secrets/turnstile_secret_key": secret,
  });
  const reader = (f: Record<string, string>) => (path: string) => {
    if (f[path] === undefined) throw new Error("ENOENT");
    return f[path]!;
  };
  const message = (source: Record<string, string>, f: Record<string, string>) => {
    try {
      parseServerEnv(source, reader(f));
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  };

  it("lido do ficheiro; vazio = desligado", () => {
    expect(parseServerEnv(PROD, reader(files(`${SECRET}\n`))).TURNSTILE_SECRET_KEY).toBe(SECRET);
    expect(parseServerEnv(PROD, reader(files(""))).TURNSTILE_SECRET_KEY).toBeUndefined();
  });

  it("em produção nunca no ambiente; fora do formato não arranca, e a mensagem não tem o valor", () => {
    const noFile = Object.fromEntries(Object.entries(PROD).filter(([k]) => k !== "TURNSTILE_SECRET_KEY_FILE"));
    expect(message({ ...noFile, TURNSTILE_SECRET_KEY: SECRET }, files(""))).toMatch(/TURNSTILE_SECRET_KEY \(em produção só por TURNSTILE_SECRET_KEY_FILE\)/);
    const bad = `sk_${randomBytes(16).toString("hex")}`;
    expect(message(PROD, files(bad))).toMatch(/TURNSTILE_SECRET_KEY/);
    expect(message(PROD, files(bad))).not.toContain(bad);
  });
});
