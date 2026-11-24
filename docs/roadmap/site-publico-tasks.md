# Site público — plano de tarefas

Proposta: [`site-publico-proposta.md`](site-publico-proposta.md) (D1–D3 aprovadas a 23/11).
**SP-1 fechada:** em produção a 23/11 (`b3bb7a2`), aprovado pelo responsável a 23/11 («Approve both»). SP-1.8 e SP-1.9 continuam com o responsável.
Estados: PENDENTE · EM EXECUÇÃO · CONCLUÍDO · NECESSITA DE APROVAÇÃO.

## SP-1 — Recuperar os endereços antigos ([ADR-029](../adr/ADR-029-site-publico-sp1.md))

| Tarefa | Estado | Critério de aceite |
|---|---|---|
| SP-1.1 Texto do site antigo recuperado do GitHub Pages | CONCLUÍDO | As 5 páginas lidas do `github.io`; o texto em `src/domain/content/` com o mesmo conteúdo |
| SP-1.2 Indexação: `noindex` só no backoffice | CONCLUÍDO | Teste no browser: páginas públicas sem `noindex`, `/admin` com `noindex` |
| SP-1.3 Página inicial e 4 páginas de serviço | CONCLUÍDO | 200; título, descrição, canónico, Open Graph; ligações internas válidas |
| SP-1.4 Redireccionamentos num salto (Nginx e Next) | CONCLUÍDO | Teste no browser e `verify.sh`: 301 directo de todas as variantes; teste que compara as duas listas |
| SP-1.5 `robots.txt`, `sitemap.xml`, imagem Open Graph, JSON-LD | CONCLUÍDO | Sitemap = páginas com rota; robots bloqueia `/admin` e `/api`; JSON-LD sem preços nem números inventados |
| SP-1.6 Testes, mutações, regressão, CI | CONCLUÍDO (unitários 542, depois 543, `test:db` 547, mutações 42/42, Playwright 31/31, CI 6/6) | Unitários, `test:db`, Playwright, mutações, CI verdes |
| SP-1.7 Deploy e prova em produção | CONCLUÍDO (23/11, 20:44 UTC, `b3bb7a2`; `verify.sh` 150/0, R2 19, 0 erros em 10 min) | Depois do deploy do Next 16.4.6 provado; `verify.sh` com as verificações novas |
| SP-1.8 Search Console (responsável) | CONCLUÍDO (23/11, pelo responsável: Google Search Console e Bing Webmaster Tools configurados, sitemap enviado aos dois, as 5 páginas pedidas ao Google; sem dados anteriores para exportar, a linha de base começa agora) | Domínio verificado, sitemap submetido, dados dos últimos 3 e 16 meses exportados |
| SP-1.9 Revisão do texto (responsável) | NECESSITA DE APROVAÇÃO | O responsável confirma ou corrige o texto, os contactos, a morada e o horário |

## SP-1.10 — IndexNow ([ADR-030](../adr/ADR-030-indexnow.md)), pedido do responsável a 23/11

| Tarefa | Estado | Critério de aceite |
|---|---|---|
| SP-1.10.1 Chave e ficheiro da chave | CONCLUÍDO (23/11, `fbf51f1`; 200, `text/plain`, só a chave; outra 404) | `https://versaodigitallda.com/<chave>.txt`: 200, `text/plain`, só a chave; outra chave 404; chave só em `INDEXNOW_KEY` |
| SP-1.10.2 Função de envio | CONCLUÍDO (unitários, mutações, CI) | `POST` a `api.indexnow.org` com JSON; só URLs sem `www`; 200/202 = aceite; nunca parte quem a chama |
| SP-1.10.3 Envio depois de cada deploy | CONCLUÍDO (no ar; sem mudança no site: «nada a avisar», provado no 2.º deploy) | Todas as URLs do sitemap quando o site público mudou desde o último envio aceite; falha só avisa |
| SP-1.10.4 Envio de teste e chave confirmada no Bing | CONCLUÍDO (envio HTTP 202 a 23/11; chave validada pelo responsável no Bing a 24/11, envio seguinte 200) | 200 ou 202; o responsável confirma a chave no Bing Webmaster Tools |

## SP-1.11 — Medição de visitas ([ADR-031](../adr/ADR-031-cloudflare-web-analytics.md)), D6 escolhida a 24/11

| Tarefa | Estado | Critério de aceite |
|---|---|---|
| SP-1.11.1 CSP por caminho | CONCLUÍDO (24/11, `a6623d0`; `verify.sh` 157/0) | Site público com o script e o destino da Cloudflare; `/admin` e `/api` com a CSP de antes (Nginx real em Docker e `verify.sh`) |
| SP-1.11.2 Script no site público | CONCLUÍDO no código, sem token (unitários, mutações, build de produção com e sem token; no ar sem script, como esperado) | Só no layout público, só em produção, `type="module"`; sem token não há script |
| SP-1.11.3 Token do site (responsável) | PENDENTE | O responsável cria o site `versaodigitallda.com` em Cloudflare → Web Analytics e dá o token (público: vai no HTML) |
| SP-1.11.4 Visitas no painel | PENDENTE (depende de SP-1.11.3) | Com o token no ar, o script na página inicial (`verify.sh`) e as visitas a aparecer no painel da Cloudflare (o responsável confirma) |

## SP-2.0 — Logótipo oficial e favicon (pedido do responsável a 24/11)

| Tarefa | Estado | Critério de aceite |
|---|---|---|
| SP-2.0.1 `BrandLogo` com o logótipo oficial | CONCLUÍDO (no ar a 24/11, `0572f70`; unitários, browser a 320/375/768/1024/1280) | Geometria dos 3 cubos do prompt do responsável, sem alterações; variantes `full`, `header`, `icon`, `watermark`; símbolo decorativo |
| SP-2.0.2 Onde aparece | CONCLUÍDO no código | Cabeçalho e rodapé do site, entrada do backoffice, topo do painel; sem scroll horizontal em nenhuma largura |
| SP-2.0.3 Favicon | CONCLUÍDO (no ar a 24/11; os três ficheiros 200 em produção) | `src/app/icon.svg` (só o símbolo sobre o squircle espresso), `favicon.ico` 16/32/48/64 e `apple-icon.png` 180; 200 com o tipo certo |

## SP-2 a SP-7

Por planear depois do fecho da SP-1. D4, D6 (Cloudflare Web Analytics), D7 e D8 aprovadas, D5 decidida por delegação (faltam os valores dos pacotes) ([proposta](site-publico-proposta.md) §9, respostas de 24/11).

**Critério já fixado para a SP-5 (CMS):** publicar, editar ou apagar uma página no backoffice chama
`notifySearchEngines` (`src/application/seo/notify-search-engines.ts`) com os caminhos alterados, depois de
gravar, sem bloquear a gravação se o aviso falhar (ADR-030 §2.4). Antes da SP-5 não há edição de páginas no
backoffice: o conteúdo muda só por deploy.
