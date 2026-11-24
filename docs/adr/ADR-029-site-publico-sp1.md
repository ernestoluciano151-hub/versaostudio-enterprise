# ADR-029: Site público, primeira entrega (SP-1) — endereços antigos, indexação e conteúdo em código

**Data:** 2026-11-23 · **Estado:** aceite. O responsável aprovou a 23/11 as decisões D1 a D3 da
[proposta do site público](../roadmap/site-publico-proposta.md) («Aprovo D1–D3»).
**Substituído em parte (24/11):** §2.7, «Scripts e CSP», pelo [ADR-031](ADR-031-cloudflare-web-analytics.md)
(Cloudflare Web Analytics no site público, CSP por caminho).

**Complementa:**
- [`seo-strategy.md`](../business-bible/seo-strategy.md): muda o canónico de `www` para o domínio sem
  `www` (§2.3) e a forma dos redireccionamentos (§2.1);
- [`site-migration-plan.md`](../audit/site-migration-plan.md): o corte já aconteceu a 16/11, sem os passos
  do plano. Este ADR repara o que ficou partido.

**Sem migração** da base e sem mudanças na matriz de permissões. Tarefas:
[`site-publico-tasks.md`](../roadmap/site-publico-tasks.md). Testes e evidência:
[QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md), secção «Site público, SP-1».

---

## 1. Contexto

A 16/11 o DNS passou para a Hetzner (fase 4 da reconstrução). A aplicação só tinha uma página provisória,
e o layout raiz marcava tudo com `noindex, nofollow` «até ao corte do site». Desde então:
- os 4 endereços indexados do site antigo (`/fotografia.html`, `/videoclips.html`, `/design.html`,
  `/edicao-video.html`) dão 404;
- a página inicial pede ao Google para sair do índice;
- não há `robots.txt` nem `sitemap.xml`;
- o site antigo continua intacto no GitHub Pages, em `ernestoluciano151-hub.github.io/versaodigitallda.com`.

## 2. Decisão

### 2.1 Redireccionamentos dos endereços antigos: um salto, sempre

Uma lista só, em `src/domain/content/legacy-redirects.ts`:

| De | Para |
|---|---|
| `/index.html` | `/` |
| `/fotografia.html` | `/servicos/fotografia` |
| `/videoclips.html` | `/servicos/videoclipes` |
| `/design.html` | `/servicos/design-branding` |
| `/edicao-video.html` | `/servicos/edicao-video` |

- **No Nginx**, por um `map` no `$uri`, em todos os blocos que respondem ao domínio: HTTP e HTTPS, com e
  sem `www`. O canónico antigo era `https://www.…/fotografia.html`. Sem isto, esse endereço dava dois
  saltos: `www` → domínio sem `www`, e depois `.html` → página nova. Com o `map`, qualquer variante chega à
  página nova num só 301. A query string mantém-se.
- **No `next.config.ts`**, a mesma lista: serve o desenvolvimento e o Playwright (que corre sem Nginx), e
  é a rede de segurança se o Nginx falhar.
- **Um teste unitário** lê o `map` do template do Nginx e compara-o com a lista. Se divergirem, o CI falha.
- **O `verify.sh`** prova em produção as 4 variantes de cada endereço: HTTP e HTTPS, com e sem `www`.

### 2.2 Indexação

- O `noindex` sai do layout raiz. As páginas públicas são indexáveis.
- O `noindex, nofollow` passa para o layout de `/admin`. A API não serve HTML.
- `robots.txt`: permite tudo e bloqueia `/admin` e `/api`. Indica o sitemap.
- `sitemap.xml`: gerado da mesma lista de páginas que gera as rotas, para não haver uma página no sitemap
  sem rota, nem o contrário.
- Um teste no browser falha se uma página pública tiver `noindex`, ou se o backoffice deixar de o ter.

### 2.3 Canónico: `https://versaodigitallda.com` (sem `www`)

Está assim desde 16/11 (`www` → domínio sem `www`). Voltar ao `www` seria mais uma mudança de sinal
para o Google. Cada página declara o canónico absoluto. O `metadataBase` é a constante `SITE_URL` de
`src/domain/content/site.ts`. Não é o `APP_URL`, porque o canónico é um facto do negócio, igual em
desenvolvimento e em produção.

### 2.4 Conteúdo em ficheiros tipados no repositório (SP-1 a SP-4)

- **Onde:** em `src/domain/content/`, em TypeScript puro (sem Next nem React). Inclui as páginas, os
  serviços, as FAQ e os dados da empresa.
- **Validação:** uma função valida-o, e os testes falham se faltar o título, se a descrição tiver mais de
  160 caracteres, se um canónico ou um slug se repetir, ou se uma ligação interna apontar para uma página
  que não existe.
- **Publicação e histórico:** publicar é um deploy, e o histórico é o git. A decisão sobre o CMS (D4) fica
  para antes da SP-5; esta escolha não a prende.
- **O texto:** é o do site antigo, com o mesmo conteúdo, organizado no design novo. Ficam de fora:
  - a barra «360° · 4+ · 100% · AO», que o [copywriting](../business-bible/content-copywriting.md) §5
    manda retirar;
  - o formulário de contacto, que no site antigo não tinha destino verificável. Volta na SP-3, com
    `Lead`. Até lá, os contactos são o WhatsApp, o telefone e o e-mail;
  - os emojis dos títulos.
  O responsável revê o texto. Qualquer correcção dele é um commit.

### 2.5 Renderização e imagens

- **Renderização:** todas as páginas são estáticas, geradas no build (`generateStaticParams` para os
  serviços). Uma visita não toca na base nem no Redis.
- **Imagem Open Graph:** uma só, gerada no build (`opengraph-image`), com o nome e a assinatura da marca.
  Não há fotografias reais ainda (R-2) e não se usa stock. O `og:image` partido do site antigo deixa de
  existir.
- **Sem optimização de imagens em tempo real na VPS:** não há imagens nesta entrega.

### 2.6 Dados estruturados

- **Na página inicial:** `Organization` e `LocalBusiness`, com nome, telefone, e-mail, morada, horário e
  redes sociais, tal como estavam no site antigo.
- **Em cada serviço:** `Service` e, quando a página tem perguntas frequentes, `FAQPage`.
- **Sem invenções:** sem preços (o site antigo dizia «A negociar»), sem avaliações e sem números.

### 2.7 O que esta entrega não muda

- **Scripts e CSP:** nenhum script de terceiros (D6 por decidir); a CSP fica igual. *Substituído pelo
  [ADR-031](ADR-031-cloudflare-web-analytics.md) a 24/11.*
- **Base de dados e permissões:** nenhuma tabela, nenhuma permissão.
- **GitHub Pages:** continua activo até a SP-1 estar provada em produção (D8 por decidir).

## 3. Consequências

- **Para o Google:** os endereços com histórico voltam a responder num só salto, para páginas com pelo
  menos o mesmo texto, e a página inicial volta a poder ser indexada. Não se sabe quanto do índice se
  perdeu em 7 dias: o Search Console do responsável dirá.
- **Para a equipa:** mudar uma vírgula no site exige um deploy até à SP-5. É aceite, porque o texto muda
  pouco e o responsável revê cada alteração.
- **Para a manutenção:** a lista de redireccionamentos vive em dois sítios (Nginx e Next), presos por um
  teste.

## 4. Testes

Ver [QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md), secção «Site público, SP-1»:
- unitários: conteúdo, sitemap, robots, JSON-LD, e a lista do Nginx igual à do Next;
- browser: 301, 200, `noindex` e canónicos;
- mutações no catálogo;
- `verify.sh` em produção.
