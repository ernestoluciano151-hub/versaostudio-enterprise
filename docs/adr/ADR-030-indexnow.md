# ADR-030 — IndexNow: avisar o Bing e o Yandex quando o site muda

**Estado:** aceite (23/11/2026, pedido do responsável depois do fecho da SP-1)
**Relacionado:** [ADR-029](ADR-029-site-publico-sp1.md) (site público, canónico sem `www`), [proposta do site](../roadmap/site-publico-proposta.md) D4 (conteúdo em ficheiros até SP-4, CMS em SP-5)

## 1. Contexto

O Google Search Console e o Bing Webmaster Tools estão configurados e têm o sitemap (23/11). O Bing e o Yandex
aceitam o protocolo [IndexNow](https://www.indexnow.org/documentation): um `POST` a `api.indexnow.org` com a
lista de URLs alteradas, provado por uma chave publicada no próprio domínio. O Google não usa IndexNow: continua
a ler o sitemap.

Hoje o conteúdo do site vive em ficheiros no repositório (`src/domain/content/`, D4). **Não há páginas
editáveis no backoffice**: uma página muda só com um deploy. O CMS chega na SP-5.

## 2. Decisão

### 2.1 Chave

- 32 caracteres hexadecimais (`openssl rand -hex 16`), gerada no servidor por `deploy/configure-indexnow.sh set`.
- Fica em `INDEXNOW_KEY`, no `shared/app.env` do servidor, não no código nem no repositório.
- **Não é um segredo:** o protocolo exige-a publicada. Pode aparecer nos relatórios e no Bing Webmaster Tools.
  Mesmo assim não vai para `NEXT_PUBLIC_*`: só o servidor a lê.

### 2.2 Ficheiro da chave

- `https://versaodigitallda.com/<chave>.txt`: `200`, `text/plain; charset=utf-8`, só a chave (sem quebra de linha).
- Um *rewrite* no `next.config.ts` (`/:key([0-9a-f]{32}).txt`) leva-o ao route handler `src/app/api/indexnow/[key]/route.ts`,
  que compara com `INDEXNOW_KEY` em tempo de execução: outra chave, ou nenhuma configurada, dá `404`.
- Não há ficheiro em `/public`: ficaria no repositório e na imagem.
- Uma pasta `[key]` na raiz da app apanharia qualquer endereço de um só nível, e os 404 do site deixariam de vir da página de erro.
- O `robots.txt`, o sitemap e a indexação das páginas não mudam. O `/api` continua bloqueado no `robots.txt`; o endereço público da chave é `/<chave>.txt`.

### 2.3 Envio

- **Função de domínio** `indexNowPayload(key, urls)` (`src/domain/content/indexnow.ts`):
  - recusa uma chave mal formada, uma lista vazia ou com mais de 10 000 URLs, e qualquer URL fora de
    `https://versaodigitallda.com/` (com `www`, `http`, outro anfitrião, porta, credenciais ou `#`);
  - tira os repetidos.
- **Caso de uso** `notifySearchEngines` (`src/application/seo/notify-search-engines.ts`): `200` e `202` são
  aceitação. Nunca lança: devolve o resultado, para um envio falhado não partir um deploy nem, no futuro, a
  gravação de uma página.
- **Cliente** `HttpIndexNowSender` (`src/infra/seo/indexnow-client.ts`): `POST` com
  `Content-Type: application/json; charset=utf-8` e 10 s de limite. Sem dependências novas (`fetch` do Node).

### 2.4 Quando se envia

- **Depois de cada deploy**, com todas as URLs do sitemap, **se o site público mudou** desde o último envio aceite.
  - O `deploy.sh` compara, com `git diff`, o commit do último envio (`shared/indexnow_sha`) com o novo, nos
    ficheiros do site público (lista em `deploy/lib/indexnow-paths`).
  - Sem mudança, não envia. O IndexNow pede que só se enviem URLs alteradas, e a maioria dos deploys é do
    backoffice.
  - Um envio recusado ou sem rede dá um aviso e o deploy continua: a app já está no ar.
- **À mão:** `deploy/configure-indexnow.sh submit [caminhos…]`.
- **No backoffice (publicar, editar, apagar):** não se aplica hoje, porque não há edição de páginas. O CMS
  (SP-5) chama `notifySearchEngines` com os caminhos alterados, depois de gravar. Fica como critério de aceite
  da SP-5 em `site-publico-tasks.md`.

### 2.5 Execução no servidor

- Serviço `indexnow-tools` no Compose (perfil `tools`), da imagem `migrate`, com `dist/ops/indexnow-submit.mjs`.
- Só a rede `edge` (saída para a Internet), sem segredos montados, sem base de dados nem Redis.

## 3. Consequências

- O Bing e o Yandex sabem das páginas novas ou alteradas sem esperar pelo próximo rastreio do sitemap.
- Mudar a chave obriga a confirmá-la outra vez no Bing; por isso o `set` recusa substituir uma chave existente.
- Custo: 0 USD. Um contentor descartável de segundos por deploy com mudanças no site.

## 4. Alternativas rejeitadas

- **Enviar em todos os deploys, mude ou não o site:** contra a orientação do IndexNow; envios repetidos de URLs
  sem mudanças podem ser ignorados.
- **Ficheiro da chave no Nginx:** mais uma variável no template e na impressão do Nginx, e sem teste no browser
  junto do resto da app.
- **`curl` no `deploy.sh`:** duplicava a validação das URLs, que o CMS vai precisar na app.
