// Cloudflare Web Analytics (ADR-031): script só no site público e só em produção, token público validado,
// e a CSP do Nginx a autorizar exactamente o que o componente usa — no público, nunca no backoffice.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CLOUDFLARE_BEACON_REPORT_ORIGIN, CLOUDFLARE_BEACON_SRC, CLOUDFLARE_WEB_ANALYTICS_TOKEN, webAnalyticsBeacon,
} from "@/domain/content/analytics";
import { WebAnalytics } from "@/app/(public)/_components/web-analytics";
import { TURNSTILE_ORIGIN, TURNSTILE_SCRIPT_SRC } from "@/domain/content/turnstile";

// Token fictício. O gitleaks toma-o por uma chave: aceite em .gitleaksignore (commit df03996, linha 13).
const TOKEN = "0123456789abcdef".repeat(2);
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("webAnalyticsBeacon", () => {
  it("em produção, com token: o script da Cloudflare e o token em JSON", () => {
    expect(webAnalyticsBeacon(TOKEN, "production")).toEqual({
      src: "https://static.cloudflareinsights.com/beacon.min.js",
      config: `{"token":"${TOKEN}"}`,
    });
  });

  it("fora de produção ou sem token: nada (os testes e o next dev não contam visitas)", () => {
    for (const env of ["development", "test", undefined, ""]) expect(webAnalyticsBeacon(TOKEN, env), String(env)).toBeNull();
    expect(webAnalyticsBeacon(null, "production")).toBeNull();
  });

  it("token fora do formato: recusa (parte o build em vez de publicar lixo no HTML)", () => {
    for (const bad of ["", TOKEN.slice(1), `${TOKEN}0`, TOKEN.toUpperCase(), `${TOKEN.slice(1)}"`, `${TOKEN.slice(2)}'>`]) {
      expect(() => webAnalyticsBeacon(bad, "production"), bad).toThrow(/token/i);
    }
  });

  it("o token do código é nulo ou válido, numa linha que o verify.sh sabe ler", () => {
    if (CLOUDFLARE_WEB_ANALYTICS_TOKEN !== null) expect(CLOUDFLARE_WEB_ANALYTICS_TOKEN).toMatch(/^[0-9a-f]{32}$/);
    expect(read("src/domain/content/analytics.ts")).toMatch(/^export const CLOUDFLARE_WEB_ANALYTICS_TOKEN: string \| null = (null|"[0-9a-f]{32}");( \/\/ gitleaks:allow)?$/m);
  });
});

describe("componente WebAnalytics", () => {
  const render = (token: string | null, nodeEnv: string) => renderToStaticMarkup(createElement(WebAnalytics, { token, nodeEnv }));

  it("produção com token: <script type=module> com data-cf-beacon", () => {
    const html = render(TOKEN, "production");
    expect(html).toContain('type="module"');
    expect(html).toContain(`src="${CLOUDFLARE_BEACON_SRC}"`);
    expect(html).toContain(`data-cf-beacon="{&quot;token&quot;:&quot;${TOKEN}&quot;}"`);
  });

  it("sem token ou fora de produção: não escreve nada", () => {
    expect(render(null, "production")).toBe("");
    expect(render(TOKEN, "development")).toBe("");
  });
});

describe("onde o script entra", () => {
  it("no layout do site público, e não no da raiz nem no do backoffice", () => {
    expect(read("src/app/(public)/layout.tsx")).toMatch(/<WebAnalytics \/>/);
    for (const path of ["src/app/layout.tsx", "src/app/admin/layout.tsx"]) expect(read(path), path).not.toMatch(/WebAnalytics|cloudflareinsights/);
  });
});

describe("CSP do template do Nginx", () => {
  const template = read("deploy/nginx/templates/default.conf.template");
  const map = /map \$uri \$content_security_policy \{([\s\S]*?)\n\}/.exec(template)?.[1] ?? "";
  const policy = (key: string) => {
    const line = map.split("\n").find((l) => l.trim().startsWith(`${key} `));
    return new Map((/"([^"]*)"/.exec(line ?? "")?.[1] ?? "").split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k!, v]));
  };
  const site = policy("default");
  const admin = policy("~^/(admin|api)(/|$)");

  it("o site público autoriza exactamente o script e o destino do componente, e o Turnstile (ADR-032 §2.3)", () => {
    expect(site.get("script-src")).toEqual(["'self'", "'unsafe-inline'", CLOUDFLARE_BEACON_SRC, TURNSTILE_ORIGIN]);
    expect(site.get("frame-src")).toEqual([TURNSTILE_ORIGIN]);
    expect(TURNSTILE_SCRIPT_SRC.startsWith(`${TURNSTILE_ORIGIN}/`)).toBe(true);
    expect(site.get("connect-src")).toEqual(["'self'", "${R2_FILES_ORIGIN}", CLOUDFLARE_BEACON_REPORT_ORIGIN]);
  });

  it("o backoffice e a API ficam com a CSP de antes, sem a Cloudflare", () => {
    expect(admin.get("script-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(admin.get("connect-src")).toEqual(["'self'", "${R2_FILES_ORIGIN}"]);
    expect(admin.has("frame-src")).toBe(false);
  });

  it("as duas só diferem no script-src, no connect-src, no frame-src (só no site) e na média do site (ADR-041 D7)", () => {
    // img-src e media-src: o site tem a origem da média; o que cada uma leva está em site-media.test.ts.
    const differ = new Set(["script-src", "connect-src", "img-src", "media-src"]);
    for (const [k, v] of admin) if (!differ.has(k)) expect(site.get(k), k).toEqual(v);
    for (const k of ["img-src", "media-src"]) expect(site.get(k)?.slice(0, admin.get(k)!.length), k).toEqual(admin.get(k));
    expect([...site.keys()].filter((k) => k !== "frame-src")).toEqual([...admin.keys()]);
    expect(map.match(/^\s+\S+ "/gm)).toHaveLength(2);
  });
});
