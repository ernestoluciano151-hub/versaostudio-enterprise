// Envio IndexNow (ADR-030 §2.4). Corre no contentor descartável indexnow-tools (só a rede edge, sem segredos):
//
//   docker compose run --rm -T indexnow-tools                                    # todas as URLs do sitemap
//   docker compose run --rm -T indexnow-tools node dist/ops/indexnow-submit.mjs / /servicos/fotografia
//
// Chamado pelo deploy/deploy.sh (quando o site público mudou) e pelo deploy/configure-indexnow.sh submit.
// Saída: 0 = aceite (200/202); 1 = recusado ou sem rede; 2 = sem chave ou configuração/caminhos inválidos.
import { pathsToUrls, sitemapUrls } from "@/domain/content/indexnow";
import { notifySearchEngines } from "@/application/seo/notify-search-engines";
import { parseIndexNowEnv } from "@/infra/config/env";
import { HttpIndexNowSender } from "@/infra/seo/indexnow-client";

async function main(): Promise<number> {
  let key: string | undefined;
  let urls: string[];
  try {
    // Vazia = desligado (o Compose passa "" quando o app.env não a tem).
    key = parseIndexNowEnv({ INDEXNOW_KEY: process.env.INDEXNOW_KEY || undefined }).INDEXNOW_KEY;
    const paths = process.argv.slice(2);
    urls = paths.length > 0 ? pathsToUrls(paths) : sitemapUrls();
  } catch (error) {
    console.error(`ERRO: ${error instanceof Error ? error.message : "configuração inválida"}`);
    return 2;
  }
  const result = await notifySearchEngines({ key, sender: new HttpIndexNowSender() }, urls);
  if (result.ok) {
    console.log(`IndexNow: HTTP ${result.status} (${result.status === 202 ? "aceite, chave por validar" : "aceite"}), ${result.count} URL(s):`);
    for (const url of urls) console.log(`  ${url}`);
    return 0;
  }
  switch (result.reason) {
    case "not-configured":
      console.error("ERRO: sem INDEXNOW_KEY no app.env (deploy/configure-indexnow.sh set).");
      return 2;
    case "invalid":
      console.error("ERRO: URLs fora de https://versaodigitallda.com/ ou lista inválida; nada enviado.");
      return 2;
    case "unreachable":
      console.error("ERRO: api.indexnow.org sem resposta (rede ou limite de 10 s).");
      return 1;
    case "rejected":
      console.error(`ERRO: o IndexNow recusou (HTTP ${result.status}). 403: chave não encontrada no site; 422: URLs de outro anfitrião; 429: demasiados envios.`);
      return 1;
  }
}

process.exitCode = await main();
