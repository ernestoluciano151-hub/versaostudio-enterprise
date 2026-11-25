# ADR-032 — Pedido de orçamento no site: escrita anónima de leads

**Estado:** aceite (24/11/2026). Pedido do responsável: «inclua formulário no site, quando se clica em solicitar
orçamento deve redireccionar ao formulário e com um botão ao lado solicitar orçamento urgente que deve
redireccionar para o WhatsApp com uma mensagem predefinida».
**Relacionado:** [proposta do site](../roadmap/site-publico-proposta.md) (SP-3, riscos, D7), [ADR-013](ADR-013-rls-owner-integridade-financeira.md)
(contexto da organização e RLS), [ADR-020](ADR-020-envio-de-email-resend.md) (e-mail), [ADR-029](ADR-029-site-publico-sp1.md) (site público).

## 1. Contexto

- Até hoje, cada «Pedir orçamento» do site abria o WhatsApp. Não ficava registo, nem origem, nem forma de ver
  quantos pedidos chegavam por cada página ou campanha.
- A base tem desde a migração inicial o modelo `Lead` (com UTM, página de entrada e origem) e as permissões
  `lead:*` no [rbac.md](../security/rbac.md). Nunca foram usados.
- A proposta do site (§3) pediu, para o formulário: um único caso de uso anónimo, a organização lida da
  configuração, a RLS a impor a organização, limite por IP, campo-armadilha, tempo mínimo, Zod, sem HTML, aviso
  por e-mail com limite por hora e a política de privacidade publicada antes de o formulário abrir.

## 2. Decisão

### 2.1 Escrita anónima

- **Um caso de uso:** `submitPublicLead` (`src/application/leads/submit-public-lead.ts`). É o único caminho
  sem sessão que escreve na base.
- **Organização:** `SITE_ORGANIZATION_ID`, no `app.env`, colocada por `deploy/configure-leads.sh` a partir da
  base. Nunca vem do pedido nem do domínio. Sem ela, o formulário responde «indisponível» e manda para o WhatsApp.
- **Contexto:** `withTenant({ organizationId, userId: null })`. A base valida que a organização existe
  (`app_set_tenant`) e a RLS impõe-na nas escritas. Sem migração.
- **Lead e AuditLog na mesma transacção:** `lead.create`, `actorType` SYSTEM, com `{ origin, service, consent,
  privacyVersion }`. Os dados pessoais ficam só no `Lead`, que se pode apagar a pedido; o AuditLog é append-only e
  não os leva.

### 2.2 O que se guarda

Nome, telefone, e-mail e empresa (opcionais), serviço e pacote, mensagem; UTM, site de origem e página de
entrada da sessão (`sessionStorage` do separador, sem cookies); IP e navegador só no AuditLog. O consentimento
é obrigatório (caixa) e a versão da política aceite fica no AuditLog.

### 2.3 Protecção contra abuso (D7)

| Camada | Regra |
|---|---|
| Limite por IP | 5 pedidos por hora (`X-Real-IP` do Nginx), antes de ler o pedido. Redis em baixo: falha fechada |
| Campo-armadilha | Um campo invisível. Preenchido: responde «ok» e não grava (o robô não aprende) |
| Tempo mínimo | Menos de 3 s ou mais de 24 h entre abrir e enviar: igual ao campo-armadilha |
| Validação | Zod no servidor, tamanhos máximos, sem `<` nem `>`, serviço só da lista |
| Idempotência | Chave do formulário (gerada no browser) no Redis por 24 h: duplo clique = um lead |
| Aviso por e-mail | No máximo 30 por hora no total; a falhar, o lead fica gravado |
| Turnstile | Widget «Site Versão Digital» criado pelo responsável a 25/11 (modo Managed). A chave do site (pública) está em `src/domain/content/turnstile.ts`; o segredo só no servidor (`turnstile_secret_key`, colocado por `deploy/configure-turnstile.sh`). O servidor confirma cada resposta na Cloudflare: válida, de `versaodigitallda.com` (ou `www.`) e da acção `pedido-orcamento`. Sem resposta da Cloudflare, falha fechada: o pedido não entra e o formulário manda para o WhatsApp. O widget só aparece quando é preciso (`interaction-only`). A CSP pública ganha `challenges.cloudflare.com` em `script-src` e `frame-src`, em todo o site (navegação sem recarregar) |

### 2.4 Botões

- «Pedir orçamento» leva a `/contacto#pedido`, com o serviço e o pacote no URL (`?servico=…&pacote=…`). O
  formulário vem preenchido.
- Ao lado, sempre, «Orçamento urgente» abre o WhatsApp com a mensagem escrita: «Olá Versão Digital! Preciso de
  um orçamento urgente para <serviço>, pacote <pacote>.»
- Estão no cabeçalho, nos heróis, em cada pacote, no bloco final de cada página e no próprio formulário.

### 2.5 Aviso e backoffice

- Aviso de cada pedido para `LEADS_NOTIFY_TO` pelo Resend (já ligado em produção), com o texto do cliente
  escapado e a ligação para `/admin/leads`. Sem endereço, sem aviso: o pedido fica no backoffice.
- `/admin/leads`: os 100 mais recentes, só leitura nesta entrega, para quem tem `lead:read`.

### 2.6 Páginas

- `/contacto` (formulário) e `/politica-privacidade`, estáticas, no sitemap, com canónico, Open Graph e JSON-LD
  (`ContactPage`, `WebPage`). O formulário desenha-se no browser (lê o serviço do URL); sem JavaScript, o botão
  fica desligado e ficam o WhatsApp e o telefone ao lado.

## 3. Consequências e riscos

| Risco | Mitigação |
|---|---|
| A política de privacidade é texto legal | Rascunho preparado a 24/11 com os factos verificados (servidor Hetzner na Alemanha, Resend). **Aprovada pelo responsável a 24/11** («aprovo a politica») |
| Spam sem CAPTCHA | As camadas de §2.3, e o Turnstile desde 25/11 |
| A Cloudflare em baixo bloqueia o formulário | Falha fechada de propósito (um robô não passa por a Cloudflare falhar); o «Orçamento urgente» no WhatsApp fica sempre ao lado. `deploy/configure-turnstile.sh off` desliga-o sem deploy |
| O Turnstile envia dados à Cloudflare | Acrescentado à política de privacidade (versão de 25/11), aprovada pelo responsável a 25/11 («aprovo a politica») |
| Uma organização errada no `app.env` | O script lê o id da base; `verify.sh` confirma que existe; a base recusa uma organização desconhecida |
| E-mail com dados pessoais | Vai só para o endereço da equipa; está na política |
| Leads guardados para sempre | A política diz 2 anos sem contacto. A limpeza automática fica por fazer (tarefa SP-3.9) |

## 4. Testes

- Unitários (`tests/domain/leads.test.ts`): botões, telefone, Zod, limite, armadilha, tempo, idempotência,
  Turnstile ligado, e-mail a falhar e no limite, escape do e-mail, configuração, permissão da lista, política.
- Base (`tests/db/leads.test.ts`): organização do site, AuditLog sem dados pessoais, organização inexistente
  recusada, lista só da própria organização, RLS sem contexto.
- Browser (`e2e/site-publico.spec.ts`): do pacote ao formulário preenchido, urgente com a mensagem certa, erro do
  servidor sem perder o que foi escrito, envio, lead na lista do backoffice, nos 3 dispositivos; armadilha.
- Mutações: `leads.ip-limit-off`, `leads.trap-ignored`, `leads.no-consent`, `leads.store-without-org`,
  `leads.list-cross-org`; Turnstile: `turnstile.fail-open`, `turnstile.any-hostname`, `turnstile.any-action`,
  `turnstile.secret-without-site-key`.
- Turnstile (`tests/domain/turnstile.test.ts`, `tests/tooling/turnstile-config.test.ts`): widget só em produção,
  confirmação na Cloudflare (aceite, recusada, outro site, outra acção, erro HTTP, sem rede, sem tempo), segredo só
  por ficheiro, script sem o segredo na linha de comando, CSP real do Nginx.
- Produção (`verify.sh`): as 7 páginas, a organização do site, o aviso só com o envio ligado, o urgente e a
  política na página de contacto, os botões dos pacotes.
