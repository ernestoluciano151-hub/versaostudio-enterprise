# Módulo do site público — Website e SEO (proposta)

> **Estado:** proposta de 23/11/2026. **D1, D2 e D3 aprovadas a 23/11 («Aprovo D1–D3»):** site público agora,
> SP-1 sozinha e rápida, canónico sem `www`. **Respostas de 24/11 (§9):** D4, D7 e D8 aprovadas; D5 decidida
> por delegação, à espera dos valores; D6 em aberto. SP-1 em produção desde 23/11.
> Base:
> - [`EXECUTION-LOG.md`](../EXECUTION-LOG.md), linha «Site público, portal, backoffice, CRM, reservas, facturação»;
> - [roadmap](README.md), fase 1 «Website & SEO»;
> - [`seo-strategy.md`](../business-bible/seo-strategy.md), [`content-copywriting.md`](../business-bible/content-copywriting.md),
>   [`site-migration-plan.md`](../audit/site-migration-plan.md), [`current-site-audit.md`](../audit/current-site-audit.md);
> - [`REFERENCES-ANALYSIS.md`](../REFERENCES-ANALYSIS.md) §5 a §8 e [`design-system.md`](../architecture/design-system.md).

O módulo de armazenamento está entregue e à espera do fecho. O registo de execução põe o site público
primeiro na ordem do protocolo, e o roadmap também (fase 1). Esta proposta diz o que construir, por que
ordem, e o que precisa de decisão sua antes de começar.

## 1. Onde estamos (verificado a 23/11)

**O site antigo já saiu do ar sem os redireccionamentos.** O DNS passou para a Hetzner a 16/11 (fase 4 da
reconstrução). Desde então:

| Endereço | Antes de 16/11 (GitHub Pages) | Hoje |
|---|---|---|
| `/` | Página inicial, 593 palavras | 200, página provisória («em construção»), ~40 palavras, com **`noindex, nofollow`** (o layout raiz de [`src/app/layout.tsx`](../../src/app/layout.tsx) marca toda a aplicação assim «até ao corte do site») |
| `/fotografia.html` | 690 palavras | **404** |
| `/videoclips.html` | 539 palavras | **404** |
| `/design.html` | 539 palavras | **404** |
| `/edicao-video.html` | 577 palavras | **404** |
| `/robots.txt`, `/sitemap.xml` | Existiam | **404** |
| `www.versaodigitallda.com` | Canónico | 301 para `versaodigitallda.com` |

O plano de migração dizia o contrário: o site antigo a servir até o novo estar pronto, e os 301 testados
antes do corte. A regra 1 da [estratégia SEO](../business-bible/seo-strategy.md) («nunca quebrar um URL
indexado») está a ser violada há 7 dias. A página inicial pede ao Google para sair do índice, e as outras 4
dão 404. Quanto mais tempo durar, mais o domínio perde do que tinha.

**O que ainda existe:**
- o site antigo, intacto, em `ernestoluciano151-hub.github.io/versaodigitallda.com` (o GitHub Pages
  continua activo, sem domínio próprio). O texto das 5 páginas pode ser recuperado;
- os modelos da base para o conteúdo: `SEOPage`, `ContentBlock`, `PageVersion`, `Redirect`, `Lead` com
  UTM, `Service` (desde a migração inicial, sem uso);
- as permissões: `content:*` (OWNER, ADMIN, CONTENT_MANAGER) e `lead:*` (OWNER, ADMIN, SALES e
  CONTENT_MANAGER para ler e criar), no [`rbac.md`](../security/rbac.md);
- o design system (Prestige Liquid Glass) já em uso no backoffice;
- o envio de e-mail pelo Resend (P-12).

**O que não existe:**
- a linha de base do Search Console. O plano pedia-a antes do corte; já não se consegue ter limpa;
- as fotografias reais do estúdio e dos trabalhos (R-2), o logótipo em SVG (R-4) e as autorizações de
  clientes (R-1, P-5);
- as decisões de negócio 1 (preços públicos) e 2 (prazos de vídeo, design e edição) da
  [Business Bible](../business-bible/README.md) §10.

## 2. Requisitos

| # | Requisito | Critério de aceite |
|---|---|---|
| SP-1 | Recuperar os endereços antigos | Os 4 `.html` e `/index.html` dão 301 directo (sem cadeia) para páginas novas com 200 e **pelo menos o texto da antiga**. `robots.txt` e `sitemap.xml` servidos. As páginas públicas indexáveis; o `noindex` fica só no backoffice e na API. Teste no browser que falha o deploy se um 301 quebrar ou se o `noindex` voltar a uma página pública |
| SP-2 | Página inicial e 4 páginas de serviço | Página inicial com os 8 serviços; estrutura de serviço do [copywriting](../business-bible/content-copywriting.md) §6. `title`, `description`, canónico, Open Graph com imagem, JSON-LD `Organization`/`LocalBusiness`/`Service`/`FAQPage` válidos |
| SP-3 | Pedido de proposta → `Lead` | Formulário sem sessão que cria um `Lead` com UTM, página de entrada e origem. Aviso por e-mail à equipa. Lista de leads no backoffice para quem tem `lead:read`. Política de privacidade publicada antes de o formulário abrir |
| SP-4 | Os outros 4 serviços, hub, sobre, contacto | `/servicos`, as 4 páginas novas, `/sobre`, `/contacto`, `/politica-privacidade`. Só com o texto revisto pelo responsável |
| SP-5 | CMS no backoffice | Editor por blocos para o CONTENT_MANAGER; cada publicação cria uma `PageVersion`; mudar o slug de uma página publicada cria o 301 sozinho, imposto na base |
| SP-6 | Portefólio e blog | Só com fotografias reais e autorizações (R-1, R-2). Sem isso, a página não existe: não se publica um estado vazio com ar de portefólio |
| SP-7 | Qualidade e vigilância | Lighthouse ≥ 90 / 95 / 95 / **100 em SEO** nas rotas públicas, em CI. Teste em 3G simulado e em telemóvel. 4 semanas de vigilância no Search Console depois de SP-1 |

## 3. Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| **Cada dia com os 404 tira posições ao domínio** | Perda de tráfego orgânico que pode levar meses a recuperar | SP-1 primeiro e pequeno: os 4 serviços e a página inicial com o texto antigo, depois melhorados. Não esperar pelo site completo |
| Sem linha de base, não se mede a recuperação | Não se sabe se a migração correu bem | Exportar já o Search Console (3 e 16 meses), mesmo com os 7 dias de 404 dentro. Fica escrito o que está contaminado |
| O site antigo em `github.io` competir com o novo (conteúdo duplicado) | Ruído no índice | Desligar o GitHub Pages **depois** de SP-1 estar em produção, nunca antes. É a única cópia do texto |
| Um formulário público abrir a porta a spam ou abuso | Base cheia de lixo, e-mails em massa para a equipa | Limite por IP no Redis, campo-armadilha, tempo mínimo de preenchimento, Zod no servidor, tamanhos máximos, sem HTML. Aviso por e-mail com limite por hora |
| Escrever na base sem sessão | Uma falha de contexto expõe dados de outra organização | Um único caso de uso anónimo (`submit-public-lead`), com contexto de sistema e a organização do site lida da configuração e validada no arranque. A RLS continua a impor a organização. Teste de abuso como os da fase 8 |
| Dados pessoais sem base legal | Incumprimento da lei angolana de protecção de dados (Lei 22/11) | Política de privacidade e caixa de consentimento antes de o formulário abrir; o texto legal é do responsável |
| Conteúdo inventado (clientes, números, certificações) | Perda de confiança e risco legal | Regra do [REFERENCES-ANALYSIS](../REFERENCES-ANALYSIS.md) §6: nada disso sem prova e autorização. Revisão do responsável antes de cada publicação |
| Páginas públicas pesarem na CPX32 | Lentidão no backoffice | Páginas geradas no build (estáticas). A base só é usada no formulário e, com o CMS, na revalidação |
| Alterar a CSP para scripts de terceiros | Mais superfície de ataque | Nenhum script de terceiros nesta proposta (ver D6) |

## 4. Arquitectura proposta

- **Rotas** em `src/app/(public)`: `/`, `/servicos`, `/servicos/[slug]`, `/sobre`, `/contacto`,
  `/politica-privacidade`, e `robots.ts`, `sitemap.ts` e a imagem Open Graph gerada no build.
- **Redireccionamentos fixos** no `next.config.ts` (os 5 antigos). Os do CMS, mais tarde, na tabela
  `Redirect`.
- **Conteúdo, por etapas (D4):**
  - SP-1 a SP-4: em ficheiros tipados no repositório, validados por Zod no build. Publicar é um deploy.
    O histórico fica no git;
  - SP-5: passa para `SEOPage`/`ContentBlock`/`PageVersion`, com revalidação das páginas ao publicar.
- **Renderização:** estática. Sem base nem Redis no caminho de uma visita.
- **Imagens:** optimizadas antes de entrar no repositório (AVIF/WebP, tamanhos fixos), sem optimização em
  tempo real na VPS. ~~O hero sem vídeo em autoplay (3G).~~ Substituído a 01/12 pelo
  [ADR-043](../adr/ADR-043-media-publica-do-site.md): vídeo com reprodução automática sem som, a pedido do responsável.
- **Formulário:**
  - Server Action com Zod, idempotência por chave do formulário, limite por IP no Redis e campo-armadilha;
  - `Lead` gravado com `withTenant` em contexto de sistema e `AuditLog` (`lead.create`, SYSTEM);
  - aviso por e-mail pelo Resend, para o endereço que o responsável escolher.
- **Organização do site:** o slug da organização numa variável de configuração, validada no arranque. Não
  vem do pedido nem do domínio.
- **Nginx:** a CSP de hoje chega (sem origens novas). `X-Robots-Tag: noindex` mantido em `/admin` e `/api`;
  `robots.txt` também os bloqueia.
- **ADR novo (ADR-029):** conteúdo em código na primeira entrega, canónico, escrita anónima de leads,
  imagens sem optimização em tempo real.

## 5. Domínio e dados

- **Sem migração em SP-1 e SP-2.**
- **SP-3:** possivelmente uma migração pequena: o índice dos leads por data e uma função da base para criar
  o lead anónimo com a organização fixa. Fica decidida no ADR.
- **SP-5:** triggers para o 301 automático na mudança de slug e para a `PageVersion` em cada publicação,
  com testes na base como os do armazenamento.
- **Dinheiro:** nenhum. Se D5 decidir mostrar preços, são texto do conteúdo («a partir de»), não a
  `PriceList`. Os preços que se cobram continuam só no servidor (CLAUDE.md, regra 2) e chegam com as reservas.

## 6. Testes

| Tipo | O quê |
|---|---|
| Unitários | Esquema do conteúdo (título ≤ 60, descrição 140–160, canónico, `alt` em todas as imagens, ≥ 2 ligações internas); geração do JSON-LD; validação do formulário |
| Base | Lead anónimo: organização fixa, RLS, `AuditLog`; recusa sem consentimento; (SP-5) 301 automático e versões |
| Browser (Playwright) | Os 5 redireccionamentos (301, destino, sem cadeia); 200 em todas as páginas do sitemap; formulário em desktop, tablet e telemóvel; abuso do formulário (limite, armadilha, campos grandes) |
| Mutações | Juntar ao catálogo: redireccionamento removido, canónico errado, lead sem organização, limite por IP desligado |
| Lighthouse | Em CI, nas rotas públicas, com os mínimos do [quality gate](../governance/quality-gate.md) |
| Produção | `verify.sh` com os 301, `robots.txt`, `sitemap.xml` e o `noindex` do backoffice |

## 7. Observabilidade

- **Search Console:** propriedade do domínio e sitemap submetido. Erros de rastreio, 404 e posições
  durante 4 semanas. O acesso é do responsável.
- **Registos do Nginx:** 404 por endereço, para criar redireccionamentos em falta. Um resumo semanal
  pelo `monitor.sh`.
- **Leads:** contagem por origem e UTM no backoffice. Sem scripts de análise de terceiros (D6).

## 8. Custos

| O quê | Custo |
|---|---|
| Páginas, formulário, CMS | 0 USD (VPS actual) |
| Resend (avisos de leads) | 0 USD até 3 000 e-mails por mês |
| Search Console | 0 USD |
| **Total novo por mês** | **0 USD** |

## 9. Decisões pedidas ao responsável

| # | Decisão | Proposta |
|---|---|---|
| D1 | Ordem dos módulos | **Site público agora**, antes do portal e das reservas. É o primeiro na ordem do protocolo e no roadmap, e os 404 estão a custar posições. Alternativa: reservas primeiro, por ser o que traz receita, com SP-1 feito à parte |
| D2 | Primeira entrega | **SP-1 sozinha e rápida:** página inicial e 4 serviços com o texto antigo recuperado do `github.io`, no design novo, com os 301, `robots.txt`, `sitemap.xml`, metadados e JSON-LD. Deploy logo que os testes passem, e o resto melhora depois. Alternativa: esperar pelo texto novo completo, com mais semanas de 404 |
| D3 | Canónico | **Manter `versaodigitallda.com` (sem `www`)**, como está desde 16/11, e corrigir a estratégia SEO, que dizia `www`. Mudar outra vez seria mais um sinal de mudança para o Google. Alternativa: voltar ao `www` |
| D4 | Onde vive o conteúdo | **Em ficheiros no repositório até SP-4**, com o CMS na base em SP-5. A equipa só edita sozinha a partir de SP-5. Alternativa: o CMS primeiro, que atrasa SP-1 algumas semanas |
| D5 | Preços no site | Decisão de negócio pendente (Business Bible §10, n.º 1): mostrar «a partir de» por serviço, ou manter «sob consulta». **Sugestão:** «a partir de» nos serviços com preço estável (fotografia), «sob consulta» nos restantes |
| D6 | Medição de visitas | **Sem scripts de terceiros nesta fase:** Search Console, registos do Nginx e a origem dos leads. Alternativa: Plausible ou Umami na VPS (memória e manutenção) ou Google Analytics (aviso de cookies, mais peso nas páginas) |
| D7 | Protecção do formulário | **Sem CAPTCHA:** limite por IP, campo-armadilha e tempo mínimo. Se o spam aparecer, propor o Cloudflare Turnstile (gratuito, mas é um serviço novo e precisa da sua autorização) |
| D8 | Site antigo no GitHub Pages | **Mantê-lo até SP-1 estar em produção**, e depois desligar o Pages e arquivar o repositório (não apagar). O passo é seu, no GitHub |

### Respostas do responsável (24/11)

| # | Resposta | Estado |
|---|---|---|
| D4 | «certo» | **Aprovada:** conteúdo em ficheiros até SP-4, CMS na SP-5 |
| D5 | «não pretendo ter a mesma dinâmica do site antigo… fica a teu critério» | **Decidida por delegação (abaixo).** Faltam os valores, que só o responsável pode dar |
| D6 | «google analytics, o que achas?»; depois da recomendação, «Cloudflare Web Analytics» | **Aprovada (24/11):** Cloudflare Web Analytics no site público ([ADR-031](../adr/ADR-031-cloudflare-web-analytics.md)); o GA4 fica para as campanhas Google Ads |
| D7 | «vamos utilizar o cloudflare turnstile» | **Aprovada:** Turnstile no formulário (serviço novo autorizado; gratuito). Entra com o formulário de contacto |
| D8 | «autorizo o desligamento» | **Feito a 24/11:** GitHub Pages desligado no repositório do site antigo (não tinha domínio próprio: o `github.io` era uma cópia duplicada, sem redireccionamento). Repositório mantido, não arquivado |

**D5 — preços, decisão por delegação:**
- **Fim do «A Negociar» e do «sob consulta».** Cada pacote mostra **«desde X Kz»**, com IVA incluído, o que
  inclui e o prazo de entrega (Business Bible, content-copywriting: «dizemos o preço e o prazo»).
- **Preço por pacote, não por serviço:** o «desde» é o pacote base. O que muda o valor final (deslocação, horas
  extra, número de fotos editadas, locais) fica escrito por baixo, para o cliente perceber antes de perguntar.
- **Planos Marketing 360°:** preço mensal («desde X Kz/mês») e o compromisso mínimo, se houver.
- **Cada pacote com o seu botão:** «Pedir orçamento deste pacote» abre o WhatsApp (ou o formulário) já com o
  serviço, o pacote e o valor de referência. O pedido chega qualificado, sem a pergunta «quanto custa?».
- **Dados:** o valor em `amountMinor` (`BigInt`, AOA), como a `PriceList` das reservas terá, e o texto «desde
  X Kz» formatado em pt-AO a partir dele: nunca um preço escrito à mão no texto.
- **SEO:** `Offer` com `priceSpecification` (`minPrice`, `priceCurrency: AOA`) no JSON-LD. Muda o ADR-029
  («JSON-LD sem preços»): ADR novo quando for implementado.
- **Falta, do responsável:** o valor de partida de cada pacote (4 serviços × 3 pacotes e os 3 planos 360°) e
  a confirmação de que os valores são com IVA. Não se inventam valores.

**D6 — Google Analytics, recomendação:**
- **Contra, nesta fase:**
  - o script tem cerca de 100 KB a mais em cada página, em rede 3G;
  - os cookies obrigam a um aviso de consentimento;
  - os dados vão para a Google, fora de Angola (Lei n.º 22/11, de Protecção de Dados Pessoais);
  - o Search Console já dá as pesquisas e os cliques.
- **A favor:** é o padrão para medir campanhas Google Ads e as conversões delas.
- **Recomendação:** **Cloudflare Web Analytics** agora. É gratuito, sem cookies (sem aviso), tem um script de
  poucos KB e é da Cloudflare, que já usamos (R2, Turnstile). O Google Analytics 4 entra quando houver
  campanhas Google Ads a medir, com o aviso de consentimento e o Consent Mode.

### Serviços e letra (24/11)

**Letra:** Playfair Display + Raleway no site público; Inter no produto («Confirmo os dois»).
[design-system.md](../architecture/design-system.md) §2 actualizado.

**Serviços** — a referência Stitch tinha 8, sem Fotografia nem Edição de Vídeo (que têm páginas com histórico no
Google). Lista confirmada pelo responsável, com duas mudanças dele: «inclua filmagem com drones 4K» e «retire
desenvolvimento web, está fora do contexto, o mercado da Versão Digital é específico»:

| # | Serviço | Página |
|---|---|---|
| 1 | Fotografia | `/servicos/fotografia` (existe) |
| 2 | Produção audiovisual e videoclipes: spots, institucionais, cobertura de eventos, transmissão ao vivo, **filmagem com drones 4K** | `/servicos/videoclipes` (existe) |
| 3 | Edição de vídeo e pós-produção | `/servicos/edicao-video` (existe) |
| 4 | Identidade visual e branding | `/servicos/design-branding` (existe) |
| 5 | Podcast e videocast | nova (SP-4) |
| 6 | Redes sociais e conteúdo vertical | nova (SP-4) |
| 7 | Marketing 360° e tráfego pago | nova (SP-4) |

- **Fora:** desenvolvimento web; as afirmações da referência não confirmadas (drones homologados pelo INAV, estúdio
  em Talatona, Shure, ISO 9001, alvará). A filmagem com drones 4K entra porque o responsável a confirmou; a
  homologação, não.
- **Drones, decidido a 24/11:** «fica dentro da produção, mais para quem deseja um pacote essencial ou premium ou à medida da actividade». Ficam 7 serviços; a filmagem com drone em 4K é uma oferta da produção audiovisual, com uma pergunta frequente que diz isso.
- **Textos, 24/11:** «humaniza os textos do site, tem muito travessão, logo na cara que é IA». Reescritos sem travessões, factos iguais; um teste impede o travessão de voltar.
- **Formulário, 24/11:** «quando se clica em solicitar orçamento deve redireccionar ao formulário e com um botão ao lado solicitar orçamento urgente… para o WhatsApp com uma mensagem predefinida». É a SP-3, no [ADR-032](../adr/ADR-032-pedido-de-orcamento.md).
- **Falta, do responsável:** o que inclui e o prazo de cada serviço novo, para os textos da SP-4.

## 10. O que preciso do responsável

**Para SP-1:**
1. Aprovar D1 a D3.
2. Confirmar que o texto do site antigo pode ser reutilizado tal como está, e corrigir o que estiver
   desactualizado (serviços, telefone, morada).
3. Os dados do `LocalBusiness`: morada do estúdio, telefone e horário. O NIF, se o quiser no site.
4. No Search Console, verificar o domínio (registo DNS na Cloudflare) e exportar os últimos 3 e 16 meses.
   Eu preparo o passo a passo; a conta e o acesso são seus.

**Para SP-3:**
5. O endereço de e-mail que recebe os avisos de leads.
6. O texto da política de privacidade, ou a aprovação do rascunho que eu preparar (com revisão jurídica,
   se a quiser).

**Mais tarde:**
7. Logótipo em SVG (R-4), fotografias reais (R-2) e autorizações de clientes (R-1).
8. Decisões de negócio 1 e 2 (preços e prazos).

## 11. Entrega

- **Ordem:** SP-1 → SP-2 → SP-3 → SP-4 → SP-5 → SP-6, com SP-7 em cada uma. Cada etapa termina com o
  relatório, os testes, os documentos, os riscos e o pedido de aprovação, como no armazenamento.
- **Tarefas:** detalhadas num plano próprio (`site-publico-tasks.md`) depois da aprovação desta proposta.
- **No fim de SP-1:**
  - os 301 provados em produção;
  - o `verify.sh` com as verificações novas;
  - o sitemap submetido;
  - a primeira leitura do Search Console.
