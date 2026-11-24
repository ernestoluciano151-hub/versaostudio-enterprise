# ADR-031 — Medição de visitas: Cloudflare Web Analytics no site público

**Estado:** aceite (24/11/2026, D6 escolhida pelo responsável: «Cloudflare Web Analytics»)
**Substitui:** [ADR-029](ADR-029-site-publico-sp1.md) §2.7, na parte «Scripts e CSP: nenhum script de terceiros; a CSP fica igual».
O resto do ADR-029 mantém-se.
**Relacionado:** [ADR-019](ADR-019-download-livro-razao-e-csp.md) (CSP no Nginx), [proposta do site](../roadmap/site-publico-proposta.md) D6

## 1. Contexto

- A D6 ficou em aberto a 24/11 com duas opções: Google Analytics 4 ou Cloudflare Web Analytics. O responsável
  escolheu o Cloudflare Web Analytics. O GA4 fica para quando houver campanhas Google Ads a medir (com aviso de
  consentimento e Consent Mode), e precisará de ADR próprio.
- **O site não passa pelo proxy da Cloudflare:** o DNS de `versaodigitallda.com` aponta directamente para a
  Hetzner e quem responde é o Nginx (verificado a 24/11 com `dig` e `curl -I`). A injecção automática da
  Cloudflare não se aplica: o script tem de ir na página.
- O que a documentação da Cloudflare diz (lida a 24/11):
  - script `https://static.cloudflareinsights.com/beacon.min.js`, com `type="module"` e o atributo
    `data-cf-beacon='{"token": "…"}'`, antes do fim do `<body>`;
  - CSP para um site sem proxy: `script-src` com o endereço do script e `connect-src` com
    `https://cloudflareinsights.com`;
  - navegação sem recarregar (como a do Next) medida sozinha (History API), sem configuração;
  - «não recolhe nem usa dados pessoais dos visitantes», mede com a Performance API e não regista a query string;
  - gratuito; até 10 sites sem proxy por conta; dados detalhados 7 dias, agregados até 6 meses;
  - o servidor da Cloudflare só aceita a medição de páginas cujo anfitrião acaba no do site registado;
  - as regras por caminho só existem para sites com proxy.

## 2. Decisão

### 2.1 Onde entra

- **Só no site público:** o componente `WebAnalytics` está no layout de `src/app/(public)/`. O backoffice
  (`/admin`) e a API não o carregam.
- **Só em produção:** com `NODE_ENV` diferente de `production` (`next dev`, os testes e2e, o Vitest) não há
  script. Os testes no browser não contam visitas.
- `type="module"` (adiado por natureza): não atrasa a primeira pintura em 3G.

### 2.2 Token do site

- Vem do painel da Cloudflare (Web Analytics → Add a site → `versaodigitallda.com`). Quem o cria é o
  responsável, na conta dele.
- **Não é um segredo:** aparece no HTML de todas as páginas, como em qualquer site que use o serviço. Fica no
  código, em `src/domain/content/analytics.ts` (`CLOUDFLARE_WEB_ANALYTICS_TOKEN`), como o resto dos dados públicos
  do site.
- **Porque não no `app.env`:** as páginas do site são geradas no `next build`, dentro da imagem, onde o `app.env`
  não existe. Lê-lo em tempo de execução tornaria as páginas dinâmicas (sem a cache que serve o 3G) ou
  deixaria a primeira versão de cada página sem o script até ser regenerada.
- Enquanto não houver token (`null`), não há script. Um token fora do formato (32 caracteres hexadecimais, o dos
  tokens do painel) parte o build e um teste.

### 2.3 CSP por caminho

O `map` do Nginx passa a escolher a CSP pelo caminho (`$uri`), não pelo anfitrião:

| Caminho | `script-src` | `connect-src` |
|---|---|---|
| `/admin…` e `/api…` | `'self' 'unsafe-inline'` (igual a antes) | `'self'` + R2 dos ficheiros (igual a antes) |
| Tudo o resto (site público, 404) | o mesmo + `https://static.cloudflareinsights.com/beacon.min.js` | o mesmo + `https://cloudflareinsights.com` |

- **O backoffice fica com a CSP de antes.** Com `'unsafe-inline'` (risco aceite no ADR-019 §3), um script injectado
  no backoffice poderia enviar dados para uma conta Cloudflare de terceiros através de `cloudflareinsights.com`.
  Não abrir esse caminho onde há dados de clientes.
- **O site público mantém a origem do R2:** o Next navega entre páginas sem recarregar, e a CSP que vale é a do
  documento carregado primeiro. Sem o R2 no público, quem entrasse pelo site e passasse ao backoffice sem
  recarregar ficaria sem envios de ficheiros.
- No público, o `script-src` autoriza o endereço exacto do script, não a origem inteira.

### 2.4 Verificação

- `tests/domain/web-analytics.test.ts`: sem token ou fora de produção não há script; token mal formado recusado;
  o componente está no layout público e não no da raiz nem no do backoffice; a CSP do template autoriza
  exactamente o script e o destino que o componente usa, e a do backoffice não os tem.
- `tests/tooling/nginx-csp.test.ts` (Nginx real em Docker): `/` e uma página inexistente com a CSP pública;
  `/admin/…` e `/api/…` com a de antes.
- `deploy/checks/verify.sh`: as duas CSP em produção e, havendo token, o script na página inicial.

## 3. Consequências

- **Custo:** 0 USD. Nenhum serviço novo além da Cloudflare, que já é fornecedora (R2, DNS).
- **Sem cookies nem aviso de consentimento.**
- **Peso:** um script pequeno, carregado depois da página, e um envio por visita.
- **Dados fora de Angola:** a Cloudflare recebe o pedido do visitante (como recebe o de qualquer recurso que
  sirva), mas, segundo a documentação, não guarda dados pessoais. Fica registado como risco para rever com a
  política de privacidade do site (Lei n.º 22/11).
- **Script de terceiros sem `integrity`:** a Cloudflare muda o ficheiro sem aviso, por isso não há SRI. Se a
  Cloudflare fosse comprometida, o script correria nas páginas públicas, onde não há sessão nem dados de clientes.
  O backoffice não o carrega e não o autoriza.
- **Trocar o token** é uma alteração de uma linha e um deploy.

## 4. Alternativas rejeitadas

- **Google Analytics 4 agora:** script maior, cookies e aviso de consentimento; fica para as campanhas.
- **Plausible ou Umami na VPS:** memória e manutenção numa máquina que já corre tudo.
- **Pôr o site atrás do proxy da Cloudflare** para ter a injecção automática: muda o DNS, os certificados e o
  caminho de todos os pedidos. Decisão de infraestrutura muito maior do que medir visitas.
- **Uma só CSP com a Cloudflare em todo o lado:** abre ao backoffice um destino de saída que ele não usa.
- **Token no `app.env`:** ver §2.2.
