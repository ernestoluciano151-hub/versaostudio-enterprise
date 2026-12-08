# ADR-042: Página inicial nova, entrada do cliente e Área do Cliente

**Data:** 2026-11-26 · **Estado:** decisões D1 a D6 aceites pelo responsável a 26/11 («Aprovo D1–D6»), sobre o
relatório da Fase 0. O plano por fases (§8) avança uma fase de cada vez, com relatório e confirmação.

**Pedido do responsável (26/11):** o prompt «Página Inicial, Portal e Área do Cliente» (fora do git), com três
ecrãs do Google Stitch como referência visual: a Página Inicial pública, a entrada do cliente e o painel do
cliente. Tarefa isolada da sessão dos painéis da equipa ([ADR-034](ADR-034-paineis-da-equipa.md)), que trabalha ao
mesmo tempo em `feature/paineis-equipa`: worktree próprio, branch `feature/portal-cliente`, sem push, merge,
rebase nem deploy sem ordem.

**Complementa:** [ADR-014](ADR-014-autenticacao-better-auth.md) (sessão, 2FA, limites), [ADR-013](ADR-013-rls-owner-integridade-financeira.md)
(RLS por organização), [ADR-016](ADR-016-armazenamento-r2.md) §2.8 e [ADR-019](ADR-019-download-livro-razao-e-csp.md) (fecho
de caixa nos downloads), [ADR-029](ADR-029-site-publico-sp1.md) (site público), [ADR-032](ADR-032-pedido-de-orcamento.md)
(pedido de orçamento) e o [rbac.md](../security/rbac.md) (o papel `CLIENT`, «posse» e `404` no IDOR).

**Numeração.** Este ADR nasceu como ADR-036 num ramo paralelo ao dos painéis da equipa, que usou o mesmo número
para os [painéis de negócio](ADR-036-paineis-de-negocio.md). A 01/12, a pedido do responsável, passou a **ADR-042**, e
os documentos das migrações do portal passaram de 014–018 a 020–024 ([índice](../migrations/README.md)): a 020 (NIF
e faixa de orçamento no `Lead`, Fase 2), a 021 (convites, Fase 3), a 022 (dados do portal, Fase 4), a 023 (resposta
a propostas, Fase 5) e a 024 (permissões do portal). Os ficheiros SQL dessas migrações já foram aplicados e não se
alteram: os comentários deles continuam a dizer «ADR-036» e os números antigos.

---

## 1. Contexto

- O `main` está parado desde 17/08; a produção corre de `rebuild/hetzner`. A outra sessão partiu de
  `rebuild/hetzner` em `fb798f3`, e este trabalho parte do mesmo commit.
- O modelo de dados já tem o papel `CLIENT`, a ligação `ClientUser` (utilizador ↔ empresa cliente, sem
  `Membership`), `Client`, `Project` (de `BRIEFING` a `DELIVERED`), `Proposal`, `Invoice`, `EMISPaymentReference`,
  `Deliverable`, `FileObject`, `AuditLog`, `DomainEvent` e `NotificationEvent`, todos com RLS por organização.
- Falta o login do cliente: `resolveActor` recusa quem não tem `Membership` de equipa (o cliente cai em `no_access`).
- O download de um entregável protegido já segue a regra do fecho de caixa: o cliente só descarrega com o saldo
  do projecto liquidado e uma factura emitida, ou com libertação administrativa.
- O site público está no ar com 7 serviços, páginas `/servicos/<slug>` indexadas e o pedido de orçamento em
  `/contacto` (Turnstile, honeypot, tempo mínimo, `Lead` com `AuditLog`, aviso por e-mail).
- A outra sessão está a criar `Approval`, `ReviewComment` (comentários por timecode), `EditVersion`,
  `TeamNotification` e `TeamActivity`, e os painéis em `/admin/painel/<papel>`. Ainda não estão em `rebuild/hetzner`.
- O export do Stitch tem textos que as regras proíbem (TI, «certificado», referências a leis, NDA) e números,
  logótipos e testemunhos inventados.

## 2. Decisões (aceites a 26/11)

### D1. Base `rebuild/hetzner`

O worktree `../vd-portal-cliente` e o branch `feature/portal-cliente` partem de `rebuild/hetzner` (`fb798f3`), a
mesma base de `feature/paineis-equipa`. O `main` não tem a base de dados, a autenticação nem o site.

### D2. Rotas e dados existentes

- A equipa está em `/admin/*` (não em `/equipa/*`). O cliente nunca entra em `/admin/*`; um membro da equipa não
  entra em `/cliente/*` como cliente.
- O cliente é um `User` com `ClientUser` para uma `Client` da organização. O actor do portal resolve-se no
  servidor, a cada pedido: sessão válida → utilizador activo → `ClientUser` → `Client` não apagada. Nunca do cookie.
- Leituras directas, sempre com `organizationId` **e** `clientId` no `where` (CLAUDE.md regra 8), dentro de
  `withTenant` (RLS): `Project`, `Proposal`, `Invoice`, `EMISPaymentReference`, `Deliverable`, `FileObject`.
- Tabelas novas, só do portal (migração 021): convites de cliente, pedidos de serviço e mensagens por projecto.
  Os eventos para a equipa vão para `DomainEvent` (já existe, é a caixa de saída), com `eventType` `portal.*`.
- Aprovações de versões de vídeo e comentários por timecode: uma porta (`ClientReviewPort`) com dados de exemplo
  por trás e `TODO: ligar às entidades de feature/paineis-equipa (Approval, ReviewComment, EditVersion) depois da
  fusão`. A aprovação de **propostas** usa o `Proposal` que já existe.

### D3. Os 6 serviços

Marketing Digital & Ads, Produção Audiovisual, Fotografia Profissional, Imagens Aéreas com Drone, Podcast &
Estúdio e Gestão de Redes Sociais. Usados na Página Inicial, no pedido de orçamento e no «Novo pedido de serviço».
A Edição de vídeo e o Design deixam de ser serviços anunciados (confirmado pelo responsável a 26/11). As páginas
`/servicos/<slug>` publicadas mantêm o endereço; nenhum slug muda sem 301. Os pedidos antigos com `edicao` ou
`design` continuam a mostrar o rótulo antigo no backoffice.

### D4. Exemplos só fora da produção

Números, logótipos de clientes, portfólio e testemunhos do Stitch ficam em `src/domain/content/home-showcase.ts`,
cada um marcado `example: true` e com `// TODO: substituir por dados reais`. Aparecem em desenvolvimento; em
produção, uma secção sem itens reais **não é mostrada** (CLAUDE.md: nenhum resultado de cliente publicado sem
número verificável e autorização escrita). O mesmo vale para as portas com dados de exemplo do portal: em
produção devolvem listas vazias e o ecrã mostra o estado vazio.

### D5. O pedido de orçamento que já existe

A secção `#orcamento` da Página Inicial usa o caso de uso e as protecções de `/contacto` (ADR-032). Entram dois
campos, aditivos e opcionais na base: NIF e orçamento estimado em Kz (faixas, nunca um valor livre tratado como
preço). Lead gravado com `AuditLog` e aviso por e-mail, como hoje.

### D6. Design e textos

- Os tokens do Stitch entram no `globals.css` **com os mesmos nomes e valores** do ADR-034 D3 (bloco idêntico,
  para a fusão não ter conflito). Títulos em Playfair Display, texto em Raleway, ícones SVG próprios. Não entram
  a Plus Jakarta Sans nem a fonte Material Symbols.
- Textos em linguagem de cliente: projectos, aprovações, entregas, facturas, resultados. Nada de servidores,
  cloud, encriptação, certificações, «sistemas», «TI», ISO, AES, TLS, Hetzner, Cloudflare, «Tier» nem leis. Um
  teste procura estes termos nos textos do site e do portal.
- Formatos: português de Angola; `Kz 6.500.000` (ponto como separador de milhares, sem casas decimais quando são
  zero); datas `DD/MM/AA`; fuso `Africa/Luanda`.
- Código por e-mail com o Resend, que já está configurado. Código por WhatsApp: stub com TODO (não há envio por
  WhatsApp). O 2FA é opcional para o cliente, como no `rbac.md`.

## 3. Segurança (no servidor, não só no ecrã)

| Regra | Onde |
|---|---|
| Cliente nunca em `/admin/*` | `resolveActor` já recusa `CLIENT`; teste novo com um utilizador só com `ClientUser` |
| Equipa nunca em `/cliente/*` como cliente | O actor do portal recusa quem tem `Membership` activa; `ClientUser` não se cria para esses e-mails |
| Isolamento por empresa | `organizationId` + `clientId` em cada `where`, RLS por baixo; ID de outro cliente → `404` |
| Nada interno chega ao cliente | DTOs do portal com Zod `.strict()`: sem custos, margens, orçamento de produção, notas internas, atribuições, `storageKey` nem nomes internos de ficheiros |
| Abuso | Limites por IP e por conta na entrada, no envio de códigos e nos pedidos (Redis, `limits.ts`) |
| Auditoria | `AuditLog` em aprovações, pedidos de alterações, downloads, novos pedidos e mensagens; `AuthEvent` nas entradas |
| Ficheiros | Download só por `/api/files/{id}/download` (posse + fecho de caixa, URL de 5 min); anexos dos pedidos com tamanho e tipos limitados e verificação antivírus como hoje |

## 4. Eventos para a equipa

`notifyTeam(event)` num serviço único, com o tipo fechado (`approval.approved`, `approval.changes_requested`,
`request.created`, `message.created`, `deliverable.downloaded`). Grava em `DomainEvent` dentro da mesma transacção
da acção, com os destinatários lógicos: o Comercial (gestor de conta), o Produtor e o Centro de Comando do Titular.
`TODO: ligar a TeamNotification/TeamActivity de feature/paineis-equipa depois da fusão`.

## 5. Riscos

| Risco | Mitigação |
|---|---|
| Conflitos na fusão em ficheiros partilhados (`schema.prisma`, `globals.css`, `proxy.ts`, `rbac.md`, `permissions.ts`, Nginx) | Alterações mínimas e aditivas, listadas no relatório de cada fase; bloco de tokens idêntico ao do ADR-034 |
| Números de ADR e de migração em colisão | Renumerar na fusão (nota no topo) |
| Dados de exemplo em produção | D4: portas e secções devolvem vazio em produção; teste dedicado |
| A mesma sessão do Better Auth para a equipa e para o cliente | O tipo de actor decide-se no servidor; testes nos dois sentidos |
| Vídeo para aprovação bloqueado pela CSP | Ajuste no Nginx só no caminho `/cliente` (`media-src` do R2), listado para o deploy |
| Base de desenvolvimento partilhada com a outra sessão | O worktree usa Postgres e Redis próprios (portas 5434 e 6381); os testes de base criam contentores descartáveis |

## 6. Testes previstos

- Domínio: formatos (Kz, datas, fuso), fases do projecto, estados das facturas, validação dos pedidos, termos
  proibidos nos textos, exemplos sempre marcados.
- Base: cliente A não vê nada de B (projectos, propostas, ficheiros, facturas, mensagens, pedidos), `404` com o ID
  de outro cliente, RLS nas tabelas novas, `AuditLog` e `DomainEvent` escritos na mesma transacção.
- Acesso: cliente → `/admin` recusado; equipa → `/cliente` recusado; sem sessão → `/cliente/entrar`.
- Contrato: as respostas do portal não têm campos internos (teste sobre os DTOs).
- E2E (Playwright): entrada, convite, 2FA, bloqueio, painel, aprovação com comentário obrigatório, a 375 px e em desktop.

## 7. Critérios de aceite

Lint, typecheck, testes unitários e de base, e2e e build a passar; os três ecrãs fiéis ao Stitch com as correcções
de texto; nenhum termo proibido; isolamento entre clientes provado; nada de exemplos em produção; lista de stubs,
TODOs e pontos de integração com `feature/paineis-equipa` entregue no fim.

## 8. Plano por fases

0. Análise e plano (feito, 26/11).
1. Base: worktree e branch, este ADR, tokens e moldura do portal, ficheiro de conteúdo da Página Inicial.
2. Página Inicial: secções, pedido de orçamento, SEO, responsivo.
3. Autenticação do cliente: entrar, activar convite, 2FA, recuperação, bloqueio, testes de acesso.
4. Dados do portal: migração 022, camada de acesso, portas com exemplos, seed só de desenvolvimento.
5. Área do Cliente: resumo, projectos, aprovações com leitor, entregáveis, pedidos, facturas, mensagens, relatório.
6. Eventos para a equipa: `notifyTeam` e auditoria.
7. Verificação final e passos de deploy para aprovação.

## 9. Notas da implementação

### Fase 1, base (26/11)

- Worktree `../vd-portal-cliente`, branch `feature/portal-cliente` a partir de `fb798f3`. `.env.local` próprio
  (Postgres 5434, Redis 6381, palavras-passe novas só de desenvolvimento), para não tocar na base de desenvolvimento
  da outra sessão (5433/6380).
- Tokens: o bloco do ADR-034 D3 copiado byte a byte para o `globals.css` (`git apply` do diff de
  `feature/paineis-equipa`). Teste de contraste AA para os pares do portal (`tests/ui/portal-tokens.test.ts`).
- Formatos: `src/domain/portal/format.ts` (`formatKz` em bigint, `formatShortDate`, `formatDateTime`, `greeting`,
  `daysUntil`, `formatFileSize`, `initials`), todos no fuso de Luanda.
- Conteúdo: `src/domain/content/core-services.ts` (os 6 serviços) e `src/domain/content/home-showcase.ts` (exemplos
  marcados, `visibleItems`). Teste dos termos proibidos sobre o conteúdo e o portal, com mutação provada (inserir
  «certificados» e «TI» faz o teste falhar).
- Moldura: `src/app/cliente/_components/` (`PortalShell`, `PortalNavLinks`, `PortalMobileNav`, `LuandaTime`,
  `PortalIcon`, `primitives`) e `src/app/cliente/_lib/nav.ts`. Ainda sem rotas em `/cliente` (chegam na Fase 3).
- Pré-visualização `/dev/portal`, só em desenvolvimento; no build de produção fica com estado 404 e sem os
  dados de exemplo no HTML (verificado em `.next/server/app/dev/portal.meta`).
- Verificado no browser a 1440 px e a 375 px: sem deslocamento horizontal, cartões numa coluna, gaveta abre e
  fecha (Escape devolve o foco ao botão), sem erros na consola.
- Resultados: lint 0 avisos, `tsc` sem erros, unitários 706 passados e 1 ignorado (49 ficheiros), build sem erros.
  `test:db` e e2e não correram nesta fase (nada tocou na base nem em rotas existentes).

**Pontos de integração com `feature/paineis-equipa` (Fase 1):**

| Ficheiro / peça | O que fazer na fusão |
|---|---|
| `src/app/globals.css` | Bloco de tokens idêntico ao de `c6205ef`: funde sem conflito enquanto a outra sessão não o mudar |
| `PortalIcon`, `PortalMobileNav`, `LuandaTime`, `primitives.tsx` | Duplicam `Icon`, `MobileNav`, `LuandaClock` e `primitives` da equipa com os mesmos desenhos e classes: unificar numa pasta comum |
| `initials` em `domain/portal/format.ts` | Duplica `src/app/admin/_lib/initials.ts`: ficar com um |
| Formato do dinheiro | O portal escreve `Kz 6.500.000` (pedido do responsável); a pré-visualização da equipa escreve `1 250 000 Kz`: decidir um só |
| `src/app/dev/` | As duas sessões criam subpastas diferentes (`paineis`, `portal`): sem conflito |
| Números | ADR-036 e migração 014, provisórios nessa altura. Definitivos desde 01/12: ADR-042 e migrações 020 a 024 |

### Fase 2, Página Inicial (26/11)

- Pedido de orçamento: os 6 serviços no formulário (o backoffice tem também «outro»); as chaves antigas
  (`edicao`, `design`, `outro`) continuam a mostrar o rótulo nos pedidos que já existem. NIF opcional (10 dígitos
  ou o do bilhete, normalizado) e faixa de orçamento opcional (as 5 faixas do Stitch). Migração 020
  ([docs/migrations/020-lead-nif-orcamento.md](../migrations/020-lead-nif-orcamento.md)): duas colunas com CHECK,
  só acrescenta. O `AuditLog` leva a faixa, não o NIF. Aviso por e-mail e lista do backoffice mostram os dois.
- Política de privacidade: a lista dos dados recolhidos passa a incluir o NIF e a faixa; versão `2026-11-26.1`.
  **Pendente de aprovação do texto pelo responsável antes de publicar.**
- Página Inicial (`src/app/(public)/page.tsx`): herói `#inicio`, sobre nós com marcas e números `#sobre`, os 6
  serviços `#servicos`, portfólio com filtros `#portfolio`, como trabalhamos `#metodo` (5 passos), Área do Cliente
  `#portal`, podcast `#podcast`, testemunhos `#testemunhos`, pedido de orçamento `#orcamento`. Cabeçalho com o menu
  para as secções, «Área do Cliente» e «Pedir orçamento»; rodapé `#contactos` com o NIF e a política.
- Exemplos (D4): `SHOW_EXAMPLES` fixo no build. Fora de produção cada bloco de exemplo leva a etiqueta «Exemplo».
  No build de produção o HTML de `/` não tem marcas, números, portfólio, testemunhos nem o episódio, e o menu não
  tem «Portfólio» (verificado em `.next/server/app/index.html`).
- Os cartões dos serviços e o «Agendar sessão de estúdio» levam ao formulário já com o serviço
  (`/?servico=<chave>#orcamento`). As páginas `/servicos/*` e `/contacto` ficam como estavam (mesmos endereços).
- Saem da Página Inicial: os «Planos de Marketing 360°» (não estão nas 11 secções) e o bloco de contactos (passa
  para o rodapé e para o lado do formulário).
- SEO: título e descrição novos; JSON-LD com `legalName`, `taxID` e o catálogo dos 6 serviços (sem preços);
  imagem de partilha com os 6 serviços; `robots.txt` também bloqueia `/cliente` e `/dev`.
- Testes novos ou alterados: `tests/domain/leads.test.ts` (NIF, faixas, versão da política, ligações),
  `tests/db/leads.test.ts` (colunas e CHECK na base), `tests/db/schema.test.ts` (lista de migrações),
  `tests/ui/site-nav.test.ts` (menu, âncoras, exemplos), `tests/domain/site-content.test.ts`,
  `tests/domain/portal-copy.test.ts` (passa a ler a Página Inicial, o cabeçalho, o rodapé e o formulário) e
  `e2e/site-publico.spec.ts` (secções, pedido da Página Inicial com NIF e faixa até ao backoffice, menu no telemóvel).

- Verificado no browser a 320, 375, 768, 1024 e 1440 px: sem deslocamento horizontal, menu do telemóvel opaco que
  fecha ao escolher uma secção e com Escape (foco volta ao botão), filtros do portfólio com `aria-pressed`, cartão
  do serviço leva ao formulário com o serviço escolhido, sem erros na consola.
- Resultados: lint 0 avisos, `tsc` sem erros, unitários 720 passados e 1 ignorado (50 ficheiros), `test:db` 567
  passados e 1 ignorado (30 ficheiros, depois de acertar o rótulo novo em `deletions.test.ts`), e2e de
  `site-publico` e `leads` nos três dispositivos sem falhas (42 passados; os ignorados são testes de um só
  dispositivo), build sem erros.

**Pontos de integração com `feature/paineis-equipa` (Fase 2):**

| Ficheiro / peça | O que fazer na fusão |
|---|---|
| `prisma/schema.prisma` (`Lead`) | Duas linhas novas no `Lead`; a outra sessão não mexe no `Lead`: junta sem conflito de conteúdo |
| `prisma/migrations/20261126120000_lead_nif_orcamento` | Carimbo depois das 011 a 013 da outra sessão; correr depois delas |
| `tests/db/schema.test.ts` | As duas sessões acrescentam migrações à lista: juntar as duas |
| `src/app/admin/(painel)/leads/page.tsx` | Alteração mínima: lista de serviços do backoffice e duas linhas (NIF, orçamento) |
| `PortalIcon` | Ganhou `camera`, `drone`, `mic`, `share`, `play`, `quote` (usados no site público) |
| `/cliente/entrar` | O cabeçalho já aponta para lá; a rota chega na Fase 3 |

### Fase 3, autenticação do cliente (26/11)

Decisões do responsável nesta fase: **Termos** em rascunho para aprovar (não se publicam antes); **sessão** de 8 h
sem actividade e 30 dias no máximo.

- **Rotas** (`src/app/cliente/entrar/`): `/cliente/entrar` (separadores «Entrar» e «Activar convite», como links
  `?separador=convite`), `/verificar` (segundo passo), `/codigo` (código sem senha), `/recuperar` e `/redefinir`.
  O proxy passa a cobrir `/cliente` com a mesma regra do `/admin`: `/cliente/entrar/*` é público, o resto pede o
  cookie e manda para `/cliente/entrar`. O proxy continua a não autorizar.
- **Actor do cliente** (`src/application/client-auth/resolve-client.ts`), a cada pedido: sessão → 30 dias no
  máximo desde a entrada (`CLIENT_SESSION_ABSOLUTE_SECONDS`; passado o limite a sessão é fechada) → utilizador não
  desactivado → **nenhuma** `Membership` → a primeira ligação `ClientUser` a uma `Client` não apagada (a principal,
  depois a mais antiga), lidas por `app_client_portal_links` (a `app_user_client_links` que já existia não traz
  o nome, não exclui empresas apagadas nem ordena, e não se altera uma migração aprovada). Papel `CLIENT`, `grants: []`, `clientId` da ligação. Nada vem do pedido nem do cookie.
  O layout `(area)` chama `requireClient()`: sem sessão → `/cliente/entrar`; sessão da equipa ou sem empresa →
  `/cliente/entrar?aviso=sem-acesso`.
- **Separação equipa/cliente.** Uma conta da equipa que tente entrar no portal recebe «Credenciais inválidas» e
  nunca chega à biblioteca. Uma sessão da equipa não resolve como cliente (`not_client`), mesmo que alguém a ligue
  a uma `Client` por engano. Um cliente no `/admin` recebe `no_access` do `resolveActor` que já existia. Um cliente
  com a sessão aberta há mais de 12 h que visite o `/admin` vê a sessão fechada pelo limite da equipa: inofensivo.
- **«Lembrar este dispositivo».** Desligado (por omissão): cookie de sessão sem `Max-Age`, acaba quando o browser
  fecha, e a biblioteca limita a sessão a 1 dia sem renovação. Ligado: 8 h sem actividade (o `expiresIn` da equipa,
  renovado a cada hora de uso) e 30 dias no máximo (o actor do cliente).
- **Segundo passo (opcional, D6).** Código de 6 dígitos por e-mail, pelo `twoFactor` do Better Auth
  (`otpOptions`, guardado com hash, 10 min, 5 tentativas). A biblioteca não envia o código: `code-capture.ts`
  guarda-o no pedido (AsyncLocalStorage) e o caso de uso só o envia se a conta for do portal. Um desafio da equipa
  (TOTP) que peça «Reenviar código» pelo portal não recebe nada; se a verificação abrir a sessão de uma conta da
  equipa, a sessão é fechada logo. «Reenviar código»: um por minuto por IP. Os clientes não ligam o 2FA no portal
  ainda (fica para a Fase 5, nas definições); a equipa pode ligá-lo na base.
- **Código de acesso sem senha** (`emailOTP`, sem registo, com hash, 10 min, 3 tentativas). Só para contas do
  portal **sem** 2FA (a entrada por código não passa pelo segundo passo da biblioteca). A resposta é sempre a
  mesma, tenha ou não conta (sem enumeração). Limites: 3 pedidos por e-mail por hora e 5 por IP. WhatsApp: **stub**,
  a página diz que ainda não está disponível (`TODO(ADR-042 D6)` em `src/infra/client-auth/container.ts`).
- **Recuperar a palavra-passe**: link por e-mail para `/cliente/entrar/redefinir?token=…` (60 min, uma vez), só
  para contas do portal, mesma resposta para as outras. A troca usa o `resetPassword` da equipa (acaba com as
  sessões abertas).
- **Convite** (migração 021, [docs/migrations/021-convite-cliente.md](../migrations/021-convite-cliente.md)):
  código `XXXX-XXXX-XXXX` (≈ 59 bits, só o SHA-256 na base, 7 dias). Dois passos: validar o código (mostra só a
  empresa, o e-mail e se falta o NIF) → nome, NIF opcional (só se a empresa não tiver; nunca substitui o da
  equipa), palavra-passe com indicador de força, aceite dos Termos e da Política (as versões ficam no convite).
  A conta nasce com o e-mail confirmado (o código veio da equipa para esse e-mail; sem isso a primeira entrada por
  código apagaria a senha), sem `Membership`, com `ClientUser`. Um e-mail que já tenha conta não se junta por aqui.
  Dois pedidos em paralelo: só um aceita (`updateMany` condicional). Depois de activar, entra sem «Lembrar».
  `AuditLog`: `client.portal_invite_created`, `client.portal_access_activated`, `client.tax_id_declared` (sem o
  valor). `AuthEvent`: entradas, falhas com motivo `portal_*`, `MAGIC_LINK_SENT` e `MAGIC_LINK_USED`.
- **Gerar convites**: caso de uso `createClientInvitation` (precisa de `client:update` com âmbito total). **Stub**:
  sem ecrã da equipa até à fusão; em desenvolvimento, `scripts/dev/convite-cliente.ts` (recusa produção e bases que
  não sejam locais).
- **Limites e bloqueio** (`src/application/client-auth/limits.ts`, Redis, chaves `rl:portal:*`): entrar 10 por
  minuto por IP; bloqueio progressivo por IP + conta igual ao da equipa (5 falhas → 1 min, a crescer); segundo
  passo 3 por 10 s; convites 10 por hora por IP; recuperar 3 por hora por IP e por e-mail.
- **Termos de utilização** (`src/domain/content/terms.ts`, `/termos`): **aprovados pelo responsável a 02/12/2026**
  (versão 2026-11-26.1), `TERMS_APPROVED = true`: a página está publicada e o rodapé do site liga para ela. Com um
  texto novo por aprovar (`TERMS_APPROVED = false`), em produção a página dá 404 e fora dela mostra a faixa
  «Rascunho». A página não entra no mapa do site.
- **Textos**: mensagens em linguagem de cliente (`src/application/client-auth/messages.ts`); o teste dos termos
  proibidos passa a ler as mensagens, os casos de uso, os e-mails, os Termos e a entrada.
- Verificado no browser a 1440 px e a 375 px (sem deslocamento horizontal): activar convite até ao início do portal,
  senha errada, bloqueio à 5.ª falha, sair, cliente no `/admin` → `/admin/sem-acesso`, sem sessão → entrada.
- Resultados: lint 0 avisos, `tsc` sem erros, unitários 761 passados e 1 ignorado (52 ficheiros), `test:db` 579
  passados e 1 ignorado (31 ficheiros, depois de acrescentar as duas funções à lista de `ops-queries.test.ts`), e2e
  63 passados e 4 ignorados (todos os ficheiros, três dispositivos), build sem erros; em produção `/termos` e
  `/dev/portal` dão 404.
- **Ainda não** nesta fase: navegação do portal além do «Início» (Fase 5); ligar o 2FA nas definições do cliente;
  envio por WhatsApp; ecrã da equipa para convites.

**Pontos de integração com `feature/paineis-equipa` (Fase 3):**

| Ficheiro / peça | O que fazer na fusão |
|---|---|
| `src/infra/auth/auth.ts` | Aditivo: `otpOptions` no `twoFactor` e o plugin `emailOTP` antes do `nextCookies()`. Se a outra sessão mexer nos plugins, juntar as duas listas |
| `src/proxy.ts` | Aditivo: ramo `/cliente` e o matcher. A outra sessão protege `/admin`: juntar as condições |
| `src/application/identity/ports.ts` | Aditivo: `MAGIC_LINK_SENT`, `MAGIC_LINK_USED` e o método `MAGIC_LINK` no `AuthEvent` |
| `prisma/schema.prisma` | Aditivo: `model ClientInvitation` e a relação `portalInvites` na `Client` |
| `deploy/postgres/app-privileges.sql`, `deploy/checks/verify.sh` | Aditivo: sem `DELETE` na tabela, `EXECUTE` nas duas funções; 11 funções e 60/60 tabelas com RLS. Somar as da outra sessão |
| `tests/db/schema.test.ts`, `tests/db/ops-queries.test.ts` | Contagens (67 tabelas, 60 com RLS), lista de migrações e de funções com `EXECUTE`: juntar as duas |
| `PortalIcon` | Ganhou `arrowLeft`, `mail`, `lock`, `eyeOff`, `key` |
| Numeração | A migração 021 é o convite; as tabelas de dados do portal (§D2) passam a 022 |
| Ecrã de convites da equipa | Ligar `createClientInvitation` num painel de clientes da equipa (`/admin`) depois da fusão |

### Fase 4, dados do portal (26/11)

Decisões do responsável nesta fase: **anexos** dos pedidos só quando o pedido é sobre um projecto que já existe;
**gestor de conta** numa tabela nova do portal.

- **Migração 022** ([docs/migrations/022-dados-portal.md](../migrations/022-dados-portal.md)): `ClientAccountManager`,
  `ClientServiceRequest`, `ClientServiceRequestFile` e `ClientProjectMessage`, com RLS, CHECK e quatro guardas. Quem
  é cliente e quem é da equipa decide-o a base: um pedido só nasce de um utilizador da empresa; `fromClient` numa
  mensagem é calculado pela guarda e ignora o que a aplicação envia. Pedidos, anexos e mensagens não se apagam.
- **Domínio** (`src/domain/portal/`):
  - `project-phase.ts`: as 6 fases do cliente a partir do `ProjectStatus`. A pré-produção conta como «Proposta»;
    um site no ar ou em manutenção, e um projecto fechado, contam como «Entrega»; um projecto cancelado não aparece.
    A percentagem vem das etapas (`Milestone`) concluídas, sem chegar a 100 antes da entrega; sem etapas, da
    posição da fase. Rótulos dos tipos de projecto em linguagem de cliente.
  - `invoice-state.ts`: paga, por pagar ou vencida; só documentos emitidos com número; em aberto por moeda.
  - `service-request.ts`: os 6 serviços, descrição de 20 a 2000 caracteres, prazo de hoje (Luanda) até um ano.
    Anexos: até 5 ficheiros de 50 MB, PDF, imagem, MP4/MOV ou ZIP, e só com projecto.
  - `messages.ts` e `social-report.ts`: texto das mensagens; relatório do mês (alcance, interacções, por
    plataforma) a partir de `SocialMediaPost`, no mês fechado de Luanda.
- **Camada de acesso** (`src/application/portal/`, `src/infra/portal/`):
  - `ports.ts` define a `PortalStore`, a `ClientReviewSource` e os registos.
  - `dto.ts` tem um DTO Zod estrito por ecrã, construído campo a campo.
  - `read-portal.ts` tem as leituras. Cada uma faz `requirePermission` com as permissões do `CLIENT` que já
    existem no `rbac.md` e tira o âmbito do `ClientActor`.
  - `PrismaPortalStore` corre tudo dentro de `withTenant` e põe `organizationId` **e** `clientId` em cada `where`.
    Lê só as colunas que o portal mostra.
  - Um id de outra empresa dá `null`, que o ecrã mostra como 404.
- **O que o cliente nunca recebe**, provado pelos testes:
  - valores do contrato, saldo, notas e descrição interna do projecto;
  - notas, chave do PDF e assinatura da factura;
  - conteúdo congelado da proposta e quem a fez;
  - chaves e buckets dos ficheiros;
  - ficheiros fora de um entregável publicado, por verificar ou apagados;
  - propostas e facturas em rascunho;
  - projectos cancelados;
  - atribuições da equipa.
- **Gestor de conta**: só aparece enquanto for membro activo da equipa; sem gestor, `null` (na Fase 5 o botão abre
  o WhatsApp geral). Nenhum número pessoal da equipa chega ao cliente.
- **Referência de pagamento**: a referência Multicaixa ainda válida de um pagamento pendente, se a equipa a gerou;
  só enquanto há o que pagar. Sem pagamento online.
- **Aprovações de vídeo e fotografia (exemplos, D2 e D4)**: `ExampleClientReviewSource` gera uma versão de exemplo
  por projecto audiovisual, de podcast ou de fotografia em edição ou revisão. Gera-a a partir dos projectos que a
  camada já filtrou pela empresa, por isso um cliente nunca vê exemplos de outro. O caso de uso volta a filtrar
  pelos projectos da empresa. Em produção devolve sempre vazio. `TODO(ADR-042 D2)` para ligar a `Approval`,
  `EditVersion` e `ReviewComment`.
- **Escritas** (na camada, com `AuditLog` na mesma transacção, sem o texto das mensagens):
  - `createServiceRequest`;
  - `postProjectMessage`;
  - `markProjectMessagesRead`, que usa a hora da base.

  Os casos de uso que as expõem ao cliente chegam na Fase 5. **Pendente: as permissões.** O `CLIENT` do `rbac.md`
  não tem nenhuma permissão de escrita para pedidos, mensagens ou aprovações. Na Fase 5 é preciso acrescentá-las
  (alteração aditiva ao `rbac.md` e ao `permissions.ts`, ficheiros partilhados), com a aprovação do responsável.
- **Seed só de desenvolvimento** (`scripts/dev/seed-portal.ts`):
  - Recusa produção e bases que não sejam locais, e não faz nada se o cliente de exemplo já existir.
  - Cria «Grupo Capital Luanda» com Manuel dos Santos (`manuel.santos@empresa.ao`), Mauro Silveira como gestor e
    Joana Mendes como produtora.
  - Dados de A: 5 projectos (um cancelado), propostas (duas versões e um rascunho), 3 facturas (paga, por pagar
    com referência, vencida), um entregável com 3 ficheiros e um ficheiro interno fora dele, um pedido, mensagens
    e 16 publicações.
  - Cria também «Construtora Horizonte» (cliente B), para ver o isolamento.
  - A palavra-passe das contas é escrita uma vez no terminal. Tudo é fictício.
- Verificação sobre o seed na base local:
  - **A:** 3 projectos activos, 2 aprovações pendentes, próxima entrega «Montagem V2», Kz 3.705.000 em aberto,
    gestor Mauro Silveira, relatório de Outubro.
  - **B:** só os seus dados e sem gestor.
  - O cancelado, o rascunho e o ficheiro interno não aparecem.
- Resultados: lint 0 avisos, `tsc` sem erros, unitários 792 passados e 1 ignorado (54 ficheiros), build sem erros
  (o aviso de `process.exit` em `instrumentation.ts` já existia). `test:db` com 595 testes (594 passados e 1
  ignorado, em 32 ficheiros). A primeira corrida completa deu um tempo esgotado em `uploads.test.ts`, com o build a correr
  ao mesmo tempo; esse ficheiro sozinho passa (33/33). e2e `cliente-entrar` 10 passados nos três dispositivos.
- Sem ecrãs novos nesta fase: o Início do portal continua como na Fase 3 (os dados entram na Fase 5).

**Pontos de integração com `feature/paineis-equipa` (Fase 4):**

| Ficheiro / peça | O que fazer na fusão |
|---|---|
| `prisma/schema.prisma` | Aditivo: os 4 modelos e o enum; na `Client`, `portalRequests` e `accountManager`; no `Project`, `portalRequests` e `portalMessages` (a outra sessão acrescenta relações no fim do `Project`: juntar as duas listas) |
| `prisma/migrations/20261126200000_dados_portal` | Correr depois das da outra sessão (o carimbo já é posterior) |
| `deploy/postgres/app-privileges.sql`, `deploy/checks/verify.sh` | Aditivo: bloco das 4 tabelas; 64/64 com RLS. Somar as tabelas da outra sessão |
| `tests/db/schema.test.ts` | 71 tabelas, 64 com RLS, migração `_dados_portal`: juntar as contagens das duas sessões |
| `ClientReviewSource` | Trocar `ExampleClientReviewSource` por uma implementação sobre `Approval`/`EditVersion`/`ReviewComment` |
| `ClientAccountManager` | O painel do Comercial pode usar esta tabela para «os meus clientes»; o ecrã para escolher o gestor fica no painel de clientes da equipa |
| `ClientServiceRequest`, `ClientProjectMessage` | A equipa muda o estado dos pedidos e responde às mensagens nos seus painéis (a guarda marca as respostas como da equipa) |
| `rbac.md` / `permissions.ts` | Fase 5: permissões de escrita do `CLIENT` (pedidos, mensagens, aprovações), a combinar antes de mexer |

### Fase 5, Área do Cliente (26/11)

Decisão do responsável no início da fase: acrescentar ao `CLIENT` as permissões de escrita do portal.

- **Permissões** (`rbac.md` e `permissions.ts`, aditivo): `proposal:respond`, `review:respond`,
  `service_request:create` e `project_message:send`, só para o `CLIENT`, âmbito «own». Um teste garante que mais
  nenhum papel as tem. A matriz passa a 84 permissões.
- **Migração 023** ([docs/migrations/023-resposta-proposta.md](../migrations/023-resposta-proposta.md)):
  `ClientProposalResponse`, uma resposta por proposta.
  - A guarda da base só aceita a resposta de um utilizador da empresa, sem papel na equipa, a uma proposta enviada
    ou vista, dentro do prazo e sem versão mais nova.
  - «Pedir alterações» exige comentário (CHECK).
  - Aprovar passa a proposta a `ACCEPTED` (trigger). Pedir alterações deixa o estado como está e a equipa prepara
    uma versão nova.
  - Sem `UPDATE` nem `DELETE` para a aplicação.
- **Casos de uso** (`write-portal.ts`): pedido de serviço, mensagem, ler mensagens, responder a proposta, responder
  a uma versão e nota no vídeo (só exemplos, nada se guarda), link do PDF e utilizadores da empresa.
  - Cada caso de uso autoriza com `requirePermission` e valida com o domínio (`responses.ts`).
  - O âmbito vem sempre do `ClientActor`. O `AuditLog` fica na mesma transacção, sem o texto do cliente (só o
    comprimento).
- **PDFs das propostas e facturas**: `/cliente/documentos/{proposta|factura}/[id]` dá um link de 5 minutos e
  regista `portal.document_downloaded`.
  - Só abre documentos emitidos e visíveis da empresa activa. A chave tem de estar no formato do armazenamento
    (`org/<org>/files/<id>`); outra chave falha fechada (503).
- **Ficheiros dos entregáveis**: `/cliente/ficheiros/[id]` usa o `downloadFile` existente, com a regra financeira, a
  verificação e o `FileAccessLog`.
  - Alteração mínima e aditiva em `download-store.ts`: com o actor do portal, só ficheiros da empresa activa
    (`project.clientId`).
  - Testado com um utilizador ligado a duas empresas.
- **Segundo passo por e-mail** nas Definições: activar ou desactivar com a palavra-passe (Better Auth `twoFactor`).
  Regista `MFA_ENABLED`/`MFA_DISABLED`, tem limite de 5 tentativas em 10 minutos e não activa sem e-mail
  configurado.
- **Páginas**:
  - Início, Os meus projectos (e detalhe), Aprovações, Entregáveis, Pedidos, Facturas, Mensagens (e conversa),
    Relatórios, Definições e o relatório do mês para imprimir.
  - O menu e o sino têm contagens reais.
  - No telemóvel, o progresso do projecto mostra só a fase actual.
  - Depois de responder a uma proposta, a página vai às Aprovações com a confirmação (`?resposta=`, sem dados
    pessoais).
- **Decisões a confirmar pelo responsável:**
  1. **Anexos nos pedidos**: desligados, com nota. O `CLIENT` não tem `file:upload` e um teste das permissões
     bloqueia-o até se rever o ADR-019 §4 (envio pelo cliente com verificação). As tabelas e regras de anexos estão
     prontas.
  2. **Relatório mensal em PDF**: página própria com «Imprimir / guardar em PDF» do browser. Não foi acrescentada
     nenhuma biblioteca de PDF.
  3. **Versões de vídeo e fotografia**: continuam a ser exemplos fora da produção (D2, D4). Em produção a secção fica
     vazia até à fusão com `feature/paineis-equipa`.
  4. **«Pedir alterações» numa proposta** não muda o estado da proposta (o painel da equipa vê a resposta).
  5. **«Falar com o gestor»** abre o WhatsApp geral com uma mensagem pré-escrita. Nenhum número pessoal da equipa
     chega ao cliente.
- **Pendente para a Fase 6**: avisar a equipa (`notifyTeam`) depois de cada escrita (`TODO(ADR-042 Fase 6)`).
- **Resultados**:
  - lint 0 avisos e `tsc` sem erros;
  - unitários: 807 passados e 1 ignorado (55 ficheiros);
  - build sem erros (o aviso de `process.exit` em `instrumentation.ts` já existia);
  - `test:db`: 606 testes, 604 passados e 1 ignorado (33 ficheiros), com os 10 novos de `portal-writes.test.ts` e o
    de duas empresas em `downloads.test.ts`;
  - e2e: 75 passados nos três dispositivos, com os 12 novos de `portal-cliente.spec.ts`.
  - Falha intermitente, já existente e sem relação com esta fase: `not-scanned-origin.test.ts`, «confirma
    (PRODUCER)». Compara o `AuditLog.at`, posto pelo Prisma com o relógio da máquina, com o `now()` do Postgres em
    Docker; com uns milissegundos de desvio entre os dois relógios, falha. Nesta fase só mudou o `target()` do
    `download-store.ts`, que esse teste não usa.
- Verificação no browser sobre o seed, a 1440 e a 375 px, sem deslocação horizontal. Testado:
  - as páginas;
  - um id desconhecido, que dá 404;
  - pedir alterações sem comentário, que é recusado com a mensagem certa;
  - a nota num momento do vídeo de exemplo;
  - o menu do telemóvel com as contagens;
  - a confirmação depois de responder.

**Pontos de integração com `feature/paineis-equipa` (Fase 5):**

| Ficheiro / peça | O que fazer na fusão |
|---|---|
| `docs/security/rbac.md`, `src/domain/identity/permissions.ts`, `tests/domain/permissions.test.ts` | Aditivo: secção «Área do Cliente» e 4 permissões só do `CLIENT`. Somar as permissões da outra sessão às contagens (84 permissões) |
| `prisma/migrations/20261126220000_resposta_proposta` | Correr depois das da outra sessão; na `Proposal`, a relação `portalResponse` |
| `deploy/postgres/app-privileges.sql`, `deploy/checks/verify.sh`, `tests/db/schema.test.ts` | 72 tabelas, 65 com RLS: somar as da outra sessão |
| `src/infra/storage/download-store.ts` | Linha aditiva no filtro de posse do cliente (`portalClientId`) |
| `ClientProposalResponse` | O painel Comercial mostra a resposta e o comentário; uma versão nova da proposta reabre a resposta |
| `ClientReviewSource.respond` / `addNote` | Implementar sobre `Approval`/`ReviewComment` (hoje devolvem «example») |

### Fase 6, eventos para a equipa e auditoria (26/11)

- **`notifyTeam(tx, scope, event)`** (`src/infra/portal/team-events.ts`) é o serviço único. Os tipos fechados e o
  registo estão no domínio (`src/domain/portal/team-events.ts`):

  | Acção do cliente | Evento (`DomainEvent.eventType`) | Agregado |
  |---|---|---|
  | Aprovar proposta | `portal.approval.approved` | `Proposal` |
  | Pedir alterações | `portal.approval.changes_requested` | `Proposal` |
  | Novo pedido de serviço | `portal.request.created` | `ClientServiceRequest` |
  | Nova mensagem | `portal.message.created` | `ClientProjectMessage` |
  | Download de uma entrega | `portal.deliverable.downloaded` | `FileObject` |

- **Destinatários.** Todos os eventos levam os três destinatários lógicos da ADR: `ACCOUNT_MANAGER`, `PRODUCER` e
  `OWNER`. Levam também as pessoas já conhecidas na hora:
  - o gestor de conta (`ClientAccountManager`), só se ainda for membro activo;
  - a equipa atribuída ao projecto (`ProjectAssignment`), só membros activos.

  O Titular é o papel inteiro (Centro de Comando). As propostas não estão ligadas a projectos, por isso as respostas
  não têm equipa do projecto.
- **Sem texto do cliente no evento.** O evento não leva a descrição, a mensagem nem o comentário. Leva
  identificadores, o serviço, o número e a versão da proposta, e se há comentário. Quem o mostrar lê o texto na
  tabela de origem.
- **Mesma transacção.** O pedido, a mensagem e a resposta gravam a linha, o `AuditLog` e o `DomainEvent` juntos.
  - Um teste prova os dois sentidos: uma guarda de teste recusa o evento e a mensagem e o `AuditLog` desfazem-se; uma
    proposta fechada não gera evento.
  - Respostas em simultâneo dão um só evento.
- **Download de uma entrega: excepção à mesma transacção.** O `FileAccessLog` é escrito pelo `downloadFile`,
  partilhado com a equipa. O evento grava-se logo a seguir, numa transacção própria
  (`notifyDeliverableDownloaded` → `recordDeliverableDownload`), para não mexer nesse código.
  - Se o aviso falhar, o cliente recebe o ficheiro na mesma e o erro fica no registo da aplicação.
  - Só ficheiros de entregáveis visíveis da empresa geram evento.
  - Cada download gera um evento; agrupá-los fica para o painel da equipa.
- **As versões de vídeo e fotografia não avisam.** São exemplos e não guardam nada. A implementação real da
  `ClientReviewSource` tem de chamar `notifyTeam` (nota em `write-portal.ts`).
- **Ninguém processa ainda os eventos.** Ficam no outbox com `processedAt` a NULL.
  ~~`TODO(ADR-042 fusão)`: ligar a `TeamNotification`/`TeamActivity` de `feature/paineis-equipa`.~~
  **Actualização (07/12, [migração 028](../migrations/028-avisos-do-cliente.md)):** um pedido de teste em produção
  não chegou à equipa. O novo pedido, a mensagem e a resposta a uma proposta passam a gravar também a
  `TeamNotification` de cada destinatário (gestor de conta, ou sem ele o Financeiro e comercial; a equipa activa do
  projecto; os titulares), na mesma transacção, com um excerto do texto do cliente. O download continua só no
  outbox. A `TeamActivity` e o e-mail à equipa continuam por ligar.
- **Auditoria das acções do cliente** (revista nesta fase):

  | Acção | Registo |
  |---|---|
  | Novo pedido | `AuditLog` `portal.service_request_created` |
  | Mensagem | `AuditLog` `portal.message_posted` (tamanho, sem texto) |
  | Mensagens lidas | `AuditLog` `portal.messages_read` (**novo**, só quando muda algo; CLAUDE.md regra 16) |
  | Aprovar ou pedir alterações | `AuditLog` `portal.proposal_approved` / `portal.proposal_changes_requested` |
  | PDF de proposta ou factura | `AuditLog` `portal.document_downloaded` |
  | Ficheiro de uma entrega | `FileAccessLog` `DOWNLOAD` ou `ACCESS_DENIED` com o motivo |
  | Segundo passo | `AuthEvent` `MFA_ENABLED` / `MFA_DISABLED` |
  | Entrar, convite, código, recuperação | `AuthEvent` (Fase 3) |

  Não ficam registadas as tentativas de abrir o PDF de outra empresa: dão 404 sem registo. Os ficheiros, esses,
  ficam no `FileAccessLog`.
- **Sem migração nesta fase.** O `DomainEvent` já existia, com RLS (organização opcional) e escrita para a aplicação.
- **Ficheiros partilhados tocados:** nenhum novo. O `PortalStore` ganhou `recordDeliverableDownload`, e a rota
  `/cliente/ficheiros/[id]`, que é do portal, chama o aviso depois do download.
- **Resultados:**
  - lint 0 avisos e `tsc` sem erros;
  - unitários: 813 passados e 1 ignorado (56 ficheiros);
  - build sem erros (o mesmo aviso antigo de `instrumentation.ts`);
  - `test:db`: 615 passados e 1 ignorado (34 ficheiros), com os 10 de `portal-team-events.test.ts`;
  - e2e: 78 passados, com o download que gera o evento nos três dispositivos.
- **Browser**, a 1440 e a 375 px: a conversa sem deslocação horizontal, o sino limpo ao abrir e
  `portal.messages_read` registado na base local.

**Pontos de integração com `feature/paineis-equipa` (Fase 6):**

| Peça | O que fazer na fusão |
|---|---|
| `DomainEvent` com `eventType` `portal.*` | Um consumidor do outbox cria `TeamNotification`/`TeamActivity` para o gestor, a equipa do projecto e o Titular, e marca `processedAt` |
| `payload.subject` | Ligações para o painel: a proposta (Comercial), o pedido, a conversa do projecto, o entregável |
| `ClientReviewSource` real | Chamar `notifyTeam` ao aprovar ou pedir alterações a uma versão (tipos novos a acrescentar ao domínio) |

### Fase 7, verificação final (26/11)

- **Isolamento entre clientes.**
  - Todas as consultas do portal (`src/infra/portal/store.ts`, `team-events.ts`) filtram por `organizationId` e
    `clientId`, ou por um projecto já filtrado pela empresa.
  - Há duas excepções, ambas deliberadas:
    - os nomes dos autores das mensagens vêm de `User` (tabela global) e só pelos ids de linhas já filtradas;
    - a contagem de versões mais recentes de uma proposta usa o número da proposta, como a guarda da migração 023.
      É só uma contagem e não devolve dados.
  - Testes de isolamento: A e B na mesma organização e entre organizações, utilizador de duas empresas (só a
    empresa activa), RLS dos convites e dos eventos. Estão em `portal-data`, `portal-writes`, `portal-team-events`,
    `downloads` e `client-auth` (`test:db`), nas portas (unitários) e no e2e «duas empresas: B nunca vê nem abre
    o que é de A».
- **Termos proibidos.**
  - Procurei no código e no texto tal como aparece no ecrã (19 páginas do site e da Área do Cliente). Não há
    nenhum na Área do Cliente, na entrada, nos e-mails ao cliente, na Página Inicial, nos serviços, no contacto
    nem nos termos.
  - A única ocorrência é a Política de privacidade, anterior a este branch (SP-3, 24/11). Nomeia a Hetzner, a
    Cloudflare, «servidor», «sistema» e a Lei n.º 22/11. Uma política de privacidade tem de dizer onde ficam os
    dados, quem os trata e com que base legal.
  - **Decisão do responsável (27/11): simplificar a linguagem sem retirar os fornecedores, o país nem a lei.**
    - Saíram «sistema», «servidor», «sinais técnicos» e «robô».
    - Ficaram a Hetzner, «na Alemanha, ou seja, fora de Angola», a Resend, a Cloudflare e a Lei n.º 22/11.
    - A versão passou a `2026-11-27.1`, e cada pedido regista a versão que foi aceite.
    - Um teste prende as duas coisas: o que tem de lá estar e o jargão que não pode voltar.
    - Recomenda-se que alguém com conhecimento da lei angolana de protecção de dados leia o texto antes de
      publicar, sobretudo a transferência para a Alemanha.
- **375 px: corrigido um defeito.**
  - O nome escondido de cada fase do projecto (`sr-only`, com `w-full`) media o ecrã inteiro. A página passava a
    505 px no painel, nos projectos e no detalhe do projecto.
  - Os e2e não o apanhavam: comparavam com `window.innerWidth`, que num telemóvel emulado cresce com o conteúdo.
    Passaram a comparar com a largura do ecrã configurada e falhavam antes da correcção (CLAUDE.md regra 19).
  - Depois da correcção, as 19 páginas ficam a 375 px.
- **Resultados** (build limpo, sem `.next`):
  - lint 0 avisos e `tsc` sem erros;
  - unitários: 813 passados e 1 ignorado (56 ficheiros);
  - `test:db`: 615 passados e 1 ignorado (34 ficheiros);
  - build sem erros, só com o aviso antigo de `process.exit` em `instrumentation.ts`;
  - e2e: 78 passados e 4 ignorados (os do site público que só correm num dispositivo).
- **CI do PR (27/11):** duas falhas, ambas corrigidas.
  - O catálogo de mutações procurava a lista antiga do `robots.txt`. Foi actualizado e ganhou a mutação
    `site.robots-cliente`.
  - A cobertura de `src/application` no `test:db` estava em 70,8 %, abaixo do mínimo de 80 %. Os casos de uso
    novos só tinham testes com dados falsos.
    - `tests/db/portal-use-cases.test.ts` passa pelos casos de uso do portal com a camada de acesso real.
    - `client-auth.test.ts` ganhou a recuperação da palavra-passe e o segundo passo.
    - Resultado: 82,25 %.
  - Ao correr tudo junto apareceu um **defeito real**: com duas respostas à mesma proposta ao mesmo tempo, a
    segunda podia receber o erro do índice único em vez de «fechada». O adaptador do Prisma põe esse SQLSTATE
    em `originalCode`. Há agora um teste determinístico, que falhava antes da correcção.
  - Um teste antigo (`portal-data`) procurava uma mensagem em qualquer organização. Passou a filtrar pela
    organização A.
- **Stubs e TODOs que ficam** (todos marcados no código):
  - revisão de vídeo e fotografia só com exemplos fora de produção, até às entidades de `feature/paineis-equipa`:
    `review-examples.ts`, `ports.ts`, `container.ts`, `ReviewPanel.tsx`;
  - código de acesso por WhatsApp: não há fornecedor aprovado e o ecrã diz «brevemente» (`sign-in.ts`,
    `client-auth/container.ts`, `ports.ts`);
  - convite do cliente sem ecrã da equipa até à fusão (`invitation.ts`);
  - eventos `portal.*` no outbox sem consumidor (`team-events.ts`);
  - Página Inicial: números, logótipos, portefólio, testemunhos e podcast de exemplo, só fora de produção, mais a
    fotografia e o vídeo do estúdio (`home-showcase.ts`, `page.tsx`, `PortfolioGrid.tsx`);
  - termos sem ligação no rodapé até o texto ser aprovado (`site-chrome.tsx`); aprovados a 02/12, a ligação aparece;
  - `/dev/portal`: pré-visualização com dados de exemplo, que dá 404 em produção.

**Fusão com `feature/paineis-equipa` (levantamento só de leitura, sem checkout nem merge):**

- Os dois branches partem de `fb798f3` (`rebuild/hetzner`). Este tem 30 commits; o outro, 33.
- **Migrações:** não há tabelas, tipos nem índices com o mesmo nome. As datas cruzam-se: as nossas (26/11, 12h a
  22h) ficam entre as do outro (25/11 a 28/11). Nenhuma depende de outra, por isso a ordem por nome funciona.
  O caminho seguro é fundir os dois antes de qualquer deploy e fazer um só deploy.
- **A regra das concessões pontuais** (`Membership_granted_permissions_known`):
  - o outro branch redefine-a em três migrações, com o catálogo dele;
  - tem um teste (`tests/db/panels.test.ts`) que exige que a lista seja exactamente `PERMISSIONS`;
  - este branch acrescenta 4 permissões só do CLIENT (`proposal:respond`, `review:respond`,
    `service_request:create`, `project_message:send`);
  - depois da fusão, esse teste falha até uma **migração nova** (posterior à última do outro branch) redefinir a
    regra com as 4. Não se alteram as migrações existentes.
- **Ficheiros partilhados que os dois branches alteram** (conflitos esperados):

  | Ficheiro | O que este branch fez |
  |---|---|
  | `prisma/schema.prisma` | Modelos novos do portal e colunas `Lead.taxId`/`budgetRange` (só acrescenta) |
  | `src/domain/identity/permissions.ts` e `docs/security/rbac.md` | 4 permissões do CLIENT, âmbito «own» |
  | `tests/domain/permissions.test.ts` | O espelho dessas 4 |
  | `tests/db/schema.test.ts` | Lista de migrações e contagens (72 tabelas, 65 com RLS): somar com as do outro |
  | `deploy/checks/verify.sh` | Contagem RLS 65/65 e 11 funções da app: somar com as do outro |
  | `deploy/postgres/app-privileges.sql` | Privilégios das tabelas e funções novas do portal (só acrescenta) |
  | `src/app/globals.css` | Tokens do Stitch (D6) |
  | `src/application/identity/ports.ts` | `MAGIC_LINK_SENT`/`MAGIC_LINK_USED` e o método `MAGIC_LINK` |
  | `src/app/admin/(painel)/leads/page.tsx` | NIF e faixa de orçamento no lead |

- **Ficheiros partilhados só deste branch:**
  - `src/proxy.ts`: `/cliente` no matcher;
  - `src/infra/auth/auth.ts`: sessão do cliente, com 8 h inactivo e 30 dias no máximo;
  - `src/infra/storage/download-store.ts`: a empresa activa no download do cliente;
  - `src/infra/leads/*` e `src/application/leads/*`: NIF e orçamento;
  - o conteúdo do site público.
- **Ligações a fazer depois da fusão:** o consumidor do outbox `portal.*` para `TeamNotification` e
  `TeamActivity`; `ClientReviewSource` real (Approval, EditVersion e ReviewComment), que chama `notifyTeam`; o ecrã
  da equipa para gerar convites; o gestor de conta (`ClientAccountManager`) nos painéis.

**Passos de deploy (para aprovação do responsável; nada disto foi executado):**

1. **Antes da fusão, decisões do responsável:**
   - ~~aprovar o texto dos termos~~ (aprovado a 02/12/2026);
   - aprovar a Política de privacidade simplificada (versão `2026-11-27.1`), de preferência depois de um jurista a ler;
   - confirmar que os clientes só vão ser convidados depois da fusão: hoje não há ecrã da equipa para gerar
     convites, só o script de desenvolvimento.
2. **Fusão** (pedido explícito, noutra sessão ou à mão):
   - `feature/paineis-equipa` e `feature/portal-cliente` para `rebuild/hetzner`, que é a branch de produção
     (`DEPLOY_BRANCH`);
   - resolver os conflitos da tabela acima;
   - acrescentar a migração nova que junta as 4 permissões do CLIENT à regra das concessões pontuais;
   - correr no resultado da fusão: lint, `tsc`, unitários, `test:db`, build e e2e. Nenhum passo avança com testes
     a falhar.
3. **Push** de `rebuild/hetzner` para o `origin`: o servidor só faz fetch.
4. **Deploy no servidor**, como o utilizador `deploy`:
   `ssh -t deploy@<servidor> 'cd /opt/versaostudio/app && deploy/deploy.sh'`.
   - O `deploy.sh` constrói as imagens com os testes, faz a cópia de segurança, aplica as migrações (todas
     aditivas: não é preciso `ALLOW_DESTRUCTIVE_MIGRATION`), aplica o `app-privileges.sql`, faz o health check e
     repõe a versão anterior se falhar.
   - Não há variáveis de ambiente novas: o portal usa as que já existem (e-mail, R2, autenticação).
5. **Depois do deploy:**
   - `deploy/checks/verify.sh`, com as contagens somadas na fusão;
   - à mão:
     - a equipa entra com palavra-passe e 2FA como antes;
     - `/cliente` sem sessão leva a `/cliente/entrar`;
     - a Página Inicial não mostra exemplos;
     - um convite de teste a um e-mail interno, a activação, o painel e um download;
     - o evento `portal.deliverable.downloaded` aparece no outbox.
6. **Rollback:** `deploy/deploy.sh $(cat /opt/versaostudio/shared/previous_tag)`. As migrações não se revertem e
   são compatíveis com a versão anterior, porque só acrescentam tabelas, colunas e funções.

### Fusão com os painéis da equipa (27/11)

O `feature/paineis-equipa` entrou em `rebuild/hetzner` (PR n.º 3). Com autorização do responsável, juntou-se
`rebuild/hetzner` a este branch por merge, sem rebase nem reescrita do histórico.

- **Conflitos resolvidos (6 ficheiros), mantendo os dois lados:**
  - `permissions.ts`: as 20 dos painéis e as 4 do portal, 104 no total.
  - `permissions.test.ts`: 104 permissões e 1144 células. O teste «o cliente não tem nenhuma das permissões dos
    painéis» passou a delimitar a lista de `finance:amounts` a `payroll:manage`, porque as do portal vêm depois e
    são do CLIENT.
  - `schema.prisma`: as relações dos dois lados em `User`, `Proposal` e `Project`.
  - `app-privileges.sql`: os blocos dos dois lados.
  - `schema.test.ts`: 23 migrações, 92 tabelas e 85 com RLS.
  - `verify.sh`: RLS 85/85 e 90 políticas. As 90 foram medidas na base; o portal tinha deixado 62 por esquecimento
    nas fases 3 a 5.
- **Migração nova 018** (`20261129120000_permissoes_portal`): a regra das concessões pontuais volta a ser
  exactamente o catálogo do código, com as 4 do portal. Rollback em `docs/migrations/024-permissoes-portal.md`.
- **Guarda das publicações dos painéis:** a migração `negocio` só deixa nascer publicações como ideia, criadas por um
  membro da equipa com sessão. O histórico já publicado do relatório (o teste `portal-data` e o seed
  `scripts/dev/seed-portal.ts`) passa a entrar com os triggers parados só nessa transacção
  (`session_replication_role`), sem os desligar na tabela. O seed foi corrido numa base local descartável, migrada
  do zero: 16 publicações criadas.
- **Ordem das migrações:** na base local, que já tinha as do portal, o `prisma migrate deploy` aplicou depois as
  dos painéis, com datas anteriores, sem erros. Em produção, com os painéis primeiro, é o mesmo caso ao contrário.
- **Números repetidos, só na documentação:** os dois ramos usaram o ADR-036 (este e o `ADR-036-paineis-de-negocio`)
  e os números 014 a 018 nos documentos das migrações. Os ficheiros de migração não colidem, porque o nome tem a
  data. **Resolvido a 01/12:** este ADR passou a ADR-042 e os documentos das migrações do portal a 020 a 024; os dos
  painéis mantêm os números.
