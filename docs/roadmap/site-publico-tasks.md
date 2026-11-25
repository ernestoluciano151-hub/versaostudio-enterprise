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
| SP-1.11.3 Token do site (responsável) | CONCLUÍDO (no ar a 25/11, `8e4ec2c`, `verify.sh` 163/0) | Em `src/domain/content/analytics.ts`; script na página inicial |
| SP-1.11.4 Visitas no painel | PENDENTE (depende de SP-1.11.3) | Com o token no ar, o script na página inicial (`verify.sh`) e as visitas a aparecer no painel da Cloudflare (o responsável confirma) |

## SP-2.0 — Logótipo oficial e favicon (pedido do responsável a 24/11)

| Tarefa | Estado | Critério de aceite |
|---|---|---|
| SP-2.0.1 `BrandLogo` com o logótipo oficial | CONCLUÍDO (no ar a 24/11, `0572f70`; unitários, browser a 320/375/768/1024/1280) | Geometria dos 3 cubos do prompt do responsável, sem alterações; variantes `full`, `header`, `icon`, `watermark`; símbolo decorativo |
| SP-2.0.2 Onde aparece | CONCLUÍDO no código | Cabeçalho e rodapé do site, entrada do backoffice, topo do painel; sem scroll horizontal em nenhuma largura |
| SP-2.0.3 Favicon | CONCLUÍDO (no ar a 24/11; os três ficheiros 200 em produção) | `src/app/icon.svg` (só o símbolo sobre o squircle espresso), `favicon.ico` 16/32/48/64 e `apple-icon.png` 180; 200 com o tipo certo |

## SP-2.1 — Textos humanizados, serviços e logótipo só com o nome (pedidos do responsável a 24/11)

| Tarefa | Estado | Critério de aceite |
|---|---|---|
| SP-2.1.1 Textos sem travessões | CONCLUÍDO (no ar a 24/11, `6aad9b4`) | «tem muito travessão, logo na cara que é IA»: página inicial e 4 serviços reescritos num tom próximo, factos iguais; teste que falha com um «—» ou «–» no texto público |
| SP-2.1.2 Os 7 serviços e os drones | CONCLUÍDO (no ar, `6aad9b4`) | Sem desenvolvimento web; «Filmagem com drone em 4K» na produção, com a pergunta frequente: plano Essencial, Premium ou orçamento à medida |
| SP-2.1.3 Logótipo só com o nome | CONCLUÍDO (no ar, `6aad9b4`) | «apenas o nome Versão Digital, tira o texto agência de marketing»: sem a assinatura nem o traço, no site e no backoffice |

## SP-3 — Pedido de orçamento ([ADR-032](../adr/ADR-032-pedido-de-orcamento.md)), pedido do responsável a 24/11

| Tarefa | Estado | Critério de aceite |
|---|---|---|
| SP-3.1 Formulário em `/contacto` | CONCLUÍDO (no ar a 24/11) | Nome, telefone, e-mail e empresa opcionais, serviço, pacote, mensagem, consentimento; serviço e pacote vindos do botão; erros por campo sem perder o que foi escrito |
| SP-3.2 Botões | CONCLUÍDO (no ar) | «Pedir orçamento» → formulário; ao lado «Orçamento urgente» → WhatsApp com a mensagem escrita (serviço e pacote). Cabeçalho, heróis, pacotes, bloco final |
| SP-3.3 Lead na base | CONCLUÍDO (no ar; testes na base) | Organização da configuração, contexto de sistema, AuditLog sem dados pessoais, RLS |
| SP-3.4 Protecções | CONCLUÍDO (no ar) | Limite por IP, armadilha, tempo mínimo, Zod, idempotência, limite dos avisos |
| SP-3.5 Aviso por e-mail | CONCLUÍDO (no ar, para request@versaodigitallda.com) | Para `LEADS_NOTIFY_TO`, com o texto escapado; a falhar, o lead fica |
| SP-3.6 Lista no backoffice | CONCLUÍDO (no ar) | `/admin/leads` para quem tem `lead:read` |
| SP-3.7 Política de privacidade | CONCLUÍDO (aprovada pelo responsável a 24/11: «aprovo a politica») | Texto de `/politica-privacidade` (Lei n.º 22/11), versão 2026-11-24, retenção de 2 anos |
| SP-3.8 Ligar em produção | CONCLUÍDO a 25/11: pedido de teste do responsável às 09:43 (Luanda) gravado na base e aviso recebido em request@versaodigitallda.com | Deploy; `deploy/configure-leads.sh set request@versaodigitallda.com`; `verify.sh` verde; um pedido de teste do responsável chega ao e-mail e ao backoffice |
| SP-3.9 Limpeza dos pedidos antigos | PENDENTE | Apagar os leads sem contacto há 2 anos, como diz a política |
| SP-3.10 Turnstile (D7) | NO AR a 25/11 (`8e4ec2c`, `verify.sh` 163/0), ligado no servidor a 25/11 (`configure-turnstile.sh set`, `verify.sh` 163/0); pedido de teste do responsável às 11:32 de 25/11 confirmado pela Cloudflare, gravado e com aviso. CONCLUÍDO | Widget criado pelo responsável; chave do site no código, segredo em ficheiro, confirmação na Cloudflare com falha fechada, CSP pública com `challenges.cloudflare.com` |
| SP-3.11 Registar pedidos no backoffice ([ADR-033](../adr/ADR-033-leads-no-backoffice-e-eliminacao-autorizada.md) D1), pedido do responsável a 25/11 | NO AR a 25/11 (`840074c`, CI 6/6, `verify.sh` 167/0) | «Novo pedido» em `/admin/leads` para quem tem `lead:create`: nome, telefone ou e-mail, serviço, como chegou, a pessoa informada da política (obrigatório); aparece na lista com «Registado no backoffice · canal» e o responsável; AuditLog USER sem dados pessoais |
| SP-3.12 Eliminar com autorização do titular ([ADR-033](../adr/ADR-033-leads-no-backoffice-e-eliminacao-autorizada.md) D2 a D6), pedido do responsável a 25/11 | NO AR a 25/11 (`840074c`, CI 6/6, `verify.sh` 167/0); o OWNER apagou pela página os dois pedidos de teste às 18:24 (Luanda), motivo «Pedido de teste». CONCLUÍDO | Pedidos, Ficheiros e Entregáveis: o OWNER elimina com o nome escrito e o motivo; o ADMIN só pede; o OWNER aprova ou recusa em «Autorizações»; a base recusa o resto; política de privacidade revisão 2 (2026-11-25.2), aprovada («Aprovo tudo»). Depois do deploy o OWNER apaga os dois pedidos de teste de 25/11 com o motivo «Pedido de teste» |

## SP-2 a SP-7

Por planear depois do fecho da SP-1. D4, D6 (Cloudflare Web Analytics), D7 e D8 aprovadas, D5 decidida por delegação (faltam os valores dos pacotes) ([proposta](site-publico-proposta.md) §9, respostas de 24/11).

**Critério já fixado para a SP-5 (CMS):** publicar, editar ou apagar uma página no backoffice chama
`notifySearchEngines` (`src/application/seo/notify-search-engines.ts`) com os caminhos alterados, depois de
gravar, sem bloquear a gravação se o aviso falhar (ADR-030 §2.4). Antes da SP-5 não há edição de páginas no
backoffice: o conteúdo muda só por deploy.
