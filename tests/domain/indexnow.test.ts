// IndexNow (ADR-030): chave, ficheiro da chave, corpo do envio só com URLs do domínio sem `www`, aceitação
// só com 200/202, um envio falhado nunca lança, e a ligação ao deploy e ao Compose.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  INDEXNOW_ENDPOINT, INDEXNOW_MAX_URLS, indexNowKeyFile, indexNowKeyLocation, indexNowPayload, isIndexNowKey, pathsToUrls, sitemapUrls,
} from "@/domain/content/indexnow";
import { sitemapEntries } from "@/domain/content/seo";
import { SITE_URL } from "@/domain/content/site";
import { notifySearchEngines, type IndexNowSender } from "@/application/seo/notify-search-engines";
import { HttpIndexNowSender } from "@/infra/seo/indexnow-client";
import { parseIndexNowEnv, parseServerEnv } from "@/infra/config/env";

const KEY = "0123456789abcdef0123456789abcdef";

describe("chave IndexNow", () => {
  it("32 caracteres hexadecimais minúsculos", () => {
    expect(isIndexNowKey(KEY)).toBe(true);
    for (const bad of ["", KEY.slice(1), `${KEY}0`, KEY.toUpperCase(), `${KEY.slice(1)}g`, `${KEY.slice(2)}\n`]) expect(isIndexNowKey(bad), bad).toBe(false);
  });

  it("o ficheiro da chave fica na raiz do domínio sem www", () => {
    expect(indexNowKeyLocation(KEY)).toBe(`https://versaodigitallda.com/${KEY}.txt`);
  });

  it("ficheiro da chave: 200 só com a chave pedida; outra, ou nenhuma configurada, 404", () => {
    expect(indexNowKeyFile(KEY, KEY)).toEqual({ status: 200, body: KEY });
    expect(indexNowKeyFile(KEY, "ffffffffffffffffffffffffffffffff").status).toBe(404);
    expect(indexNowKeyFile(undefined, KEY).status).toBe(404);
    expect(indexNowKeyFile("", "").status).toBe(404);
    expect(indexNowKeyFile(KEY, KEY).body).not.toMatch(/\s/);
  });
});

describe("corpo do envio", () => {
  it("host, chave, keyLocation e as URLs, como o protocolo pede", () => {
    expect(indexNowPayload(KEY, [`${SITE_URL}/`, `${SITE_URL}/servicos/fotografia`])).toEqual({
      host: "versaodigitallda.com",
      key: KEY,
      keyLocation: `https://versaodigitallda.com/${KEY}.txt`,
      urlList: ["https://versaodigitallda.com/", "https://versaodigitallda.com/servicos/fotografia"],
    });
  });

  it("recusa URLs fora de https://versaodigitallda.com (www, http, outro anfitrião, porta, credenciais, #)", () => {
    for (const bad of [
      "https://www.versaodigitallda.com/", "http://versaodigitallda.com/", "https://versaodigitallda.com.evil.test/",
      "https://outro.com/", "https://versaodigitallda.com:8443/", "https://user@versaodigitallda.com/", "https://versaodigitallda.com/#x", "/servicos/fotografia",
    ]) expect(() => indexNowPayload(KEY, [bad]), bad).toThrow();
  });

  it("recusa chave mal formada, lista vazia e mais de 10 000 URLs; tira repetidos", () => {
    expect(() => indexNowPayload("abc", [`${SITE_URL}/`])).toThrow();
    expect(() => indexNowPayload(KEY, [])).toThrow();
    expect(() => indexNowPayload(KEY, Array.from({ length: INDEXNOW_MAX_URLS + 1 }, (_, i) => `${SITE_URL}/p${i}`))).toThrow();
    expect(indexNowPayload(KEY, [`${SITE_URL}/`, `${SITE_URL}/`]).urlList).toEqual([`${SITE_URL}/`]);
  });

  it("depois do deploy: as URLs do sitemap, todas no domínio sem www", () => {
    expect(sitemapUrls()).toEqual(sitemapEntries().map((e) => e.url));
    expect(sitemapUrls().length).toBe(5);
    for (const url of sitemapUrls()) expect(url.startsWith("https://versaodigitallda.com/")).toBe(true);
    expect(() => indexNowPayload(KEY, sitemapUrls())).not.toThrow();
  });

  it("caminhos (para o envio à mão e o CMS) viram URLs absolutas; um caminho mal formado é recusado", () => {
    expect(pathsToUrls(["/", "/servicos/fotografia"])).toEqual(["https://versaodigitallda.com/", "https://versaodigitallda.com/servicos/fotografia"]);
    for (const bad of ["servicos", "//evil.test/x", "https://versaodigitallda.com/", "/a b", "/a#b"]) expect(() => pathsToUrls([bad]), bad).toThrow();
  });
});

function sender(status: number | Error): IndexNowSender & { sent: unknown[] } {
  const sent: unknown[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      if (status instanceof Error) throw status;
      return { status };
    },
  };
}

describe("notifySearchEngines", () => {
  it("200 e 202 são aceitação", async () => {
    for (const status of [200, 202]) {
      const s = sender(status);
      expect(await notifySearchEngines({ key: KEY, sender: s }, sitemapUrls())).toEqual({ ok: true, status, count: 5 });
      expect(s.sent).toHaveLength(1);
    }
  });

  it("outros estados são recusa (400, 403, 422, 429, 500)", async () => {
    for (const status of [400, 403, 422, 429, 500]) {
      expect(await notifySearchEngines({ key: KEY, sender: sender(status) }, sitemapUrls())).toEqual({ ok: false, reason: "rejected", status });
    }
  });

  it("sem rede não lança: devolve unreachable", async () => {
    expect(await notifySearchEngines({ key: KEY, sender: sender(new Error("ECONNRESET")) }, sitemapUrls())).toEqual({ ok: false, reason: "unreachable" });
  });

  it("sem chave não envia nada", async () => {
    const s = sender(200);
    expect(await notifySearchEngines({ key: undefined, sender: s }, sitemapUrls())).toEqual({ ok: false, reason: "not-configured" });
    expect(s.sent).toHaveLength(0);
  });

  it("URLs inválidas não saem: devolve invalid sem lançar", async () => {
    const s = sender(200);
    expect(await notifySearchEngines({ key: KEY, sender: s }, ["https://www.versaodigitallda.com/"])).toEqual({ ok: false, reason: "invalid" });
    expect(s.sent).toHaveLength(0);
  });
});

describe("cliente HTTP", () => {
  it("POST para api.indexnow.org com JSON e Content-Type application/json", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status: 202 });
    }) as unknown as typeof fetch;
    const payload = indexNowPayload(KEY, sitemapUrls());
    expect(await new HttpIndexNowSender(fake).send(payload)).toEqual({ status: 202 });
    expect(INDEXNOW_ENDPOINT).toBe("https://api.indexnow.org/indexnow");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(INDEXNOW_ENDPOINT);
    expect(calls[0]!.init.method).toBe("POST");
    expect(new Headers(calls[0]!.init.headers).get("content-type")).toBe("application/json; charset=utf-8");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(payload);
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("configuração", () => {
  const base = { APP_URL: "https://versaodigitallda.com", DATABASE_URL: "postgresql://a@b/c", REDIS_URL: "redis://r", BETTER_AUTH_SECRET: `1:${"k".repeat(43)}` };

  it("INDEXNOW_KEY é opcional e, quando existe, tem de ser uma chave válida", () => {
    expect(parseIndexNowEnv({}).INDEXNOW_KEY).toBeUndefined();
    expect(parseIndexNowEnv({ INDEXNOW_KEY: KEY }).INDEXNOW_KEY).toBe(KEY);
    expect(() => parseIndexNowEnv({ INDEXNOW_KEY: "nao-e-chave" })).toThrow(/INDEXNOW_KEY/);
    expect(() => parseServerEnv({ ...base, INDEXNOW_KEY: "nao-e-chave" })).toThrow(/INDEXNOW_KEY/);
  });

  it("a mensagem de erro não mostra o valor", () => {
    expect(() => parseIndexNowEnv({ INDEXNOW_KEY: "valor-errado-xyz" })).toThrow(expect.objectContaining({ message: expect.not.stringContaining("valor-errado-xyz") }));
  });
});

describe("ligação ao deploy e ao servidor", () => {
  const deploy = readFileSync("deploy/deploy.sh", "utf8");
  const compose = readFileSync("docker-compose.yml", "utf8");

  it("o deploy envia depois de a app nova estar no ar e um envio falhado não pára o deploy", () => {
    const step = deploy.indexOf('log "IndexNow');
    expect(step).toBeGreaterThan(deploy.indexOf('echo "$TAG" > "$SHARED_DIR/current_tag"'));
    const block = deploy.slice(step, deploy.indexOf("log ", step + 5));
    expect(block).toContain("indexnow-tools");
    expect(block).not.toMatch(/\bdie\b/);
    expect(block).toContain("indexnow_sha");
  });

  it("os caminhos do site público que disparam o envio existem", () => {
    const paths = readFileSync("deploy/lib/indexnow-paths", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    expect(paths).toEqual(expect.arrayContaining(["src/domain/content", "src/app/(public)", "src/app/sitemap.ts"]));
    for (const p of paths) expect(existsSync(p), p).toBe(true);
  });

  it("indexnow-tools: só a rede edge, sem segredos nem base de dados", () => {
    const service = /\n  indexnow-tools:\n([\s\S]*?)(?=\n  [a-z][a-z-]*:\n|\nsecrets:|\nvolumes:|\nnetworks:)/.exec(compose)?.[1] ?? "";
    expect(service).toContain("dist/ops/indexnow-submit.mjs");
    expect(service).toMatch(/networks: \[edge\]/);
    expect(service).not.toMatch(/secrets:|depends_on:|DATABASE_URL|env_file:/);
    expect(service).toContain("INDEXNOW_KEY: ${INDEXNOW_KEY:-}");
    expect(service).toMatch(/profiles: \[tools\]/);
  });

  it("o ficheiro da chave chega à app por um rewrite, sem pasta dinâmica na raiz", () => {
    const config = readFileSync("next.config.ts", "utf8");
    expect(config).toContain('source: "/:key([0-9a-f]{32}).txt"');
    expect(config).toContain('destination: "/api/indexnow/:key"');
  });
});
