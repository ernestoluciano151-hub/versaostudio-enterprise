// IndexNow (ADR-030): avisar o Bing e o Yandex das URLs criadas ou alteradas. Puro: sem rede nem ambiente.
// Só URLs do domínio canónico, sem `www` (ADR-029 §2.3).
import { sitemapEntries } from "./seo";
import { SITE_URL } from "./site";

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
/** 32 caracteres hexadecimais (`openssl rand -hex 16`). O protocolo aceita mais formatos; aqui só este. */
export const INDEXNOW_KEY_PATTERN = /^[0-9a-f]{32}$/;
/** Limite do protocolo por pedido. */
export const INDEXNOW_MAX_URLS = 10_000;

export interface IndexNowPayload {
  readonly host: string;
  readonly key: string;
  readonly keyLocation: string;
  readonly urlList: readonly string[];
}

const SITE = new URL(SITE_URL);

export function isIndexNowKey(value: string): boolean {
  return INDEXNOW_KEY_PATTERN.test(value);
}

export function indexNowKeyLocation(key: string): string {
  return `${SITE.origin}/${key}.txt`;
}

/** Resposta do ficheiro da chave: só a chave configurada, e só quando é a pedida. */
export function indexNowKeyFile(configured: string | undefined, requested: string): { readonly status: 200 | 404; readonly body: string } {
  if (!configured || !isIndexNowKey(configured) || requested !== configured) return { status: 404, body: "Não encontrado" };
  return { status: 200, body: configured };
}

function isSiteUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.origin === SITE.origin && url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash && value.startsWith(`${SITE.origin}/`);
}

/** O corpo do POST. Lança com uma chave mal formada, uma lista vazia ou longa demais, ou uma URL de fora. */
export function indexNowPayload(key: string, urls: readonly string[]): IndexNowPayload {
  if (!isIndexNowKey(key)) throw new Error("chave IndexNow inválida");
  const urlList = [...new Set(urls)];
  if (urlList.length === 0) throw new Error("IndexNow: nenhuma URL");
  if (urlList.length > INDEXNOW_MAX_URLS) throw new Error(`IndexNow: mais de ${INDEXNOW_MAX_URLS} URLs`);
  const outside = urlList.filter((url) => !isSiteUrl(url));
  if (outside.length > 0) throw new Error(`IndexNow: ${outside.length} URL(s) fora de ${SITE.origin}`);
  return { host: SITE.hostname, key, keyLocation: indexNowKeyLocation(key), urlList };
}

/** Todas as URLs do sitemap: o envio depois de um deploy com mudanças no site. */
export function sitemapUrls(): string[] {
  return sitemapEntries().map((entry) => entry.url);
}

/** Caminhos («/servicos/fotografia») em URLs absolutas do domínio canónico. Lança com um caminho mal formado. */
export function pathsToUrls(paths: readonly string[]): string[] {
  return paths.map((path) => {
    if (!/^\/(?!\/)[A-Za-z0-9\-._~/%]*$/.test(path)) throw new Error(`caminho inválido: ${path.slice(0, 80)}`);
    return `${SITE.origin}${path}`;
  });
}
