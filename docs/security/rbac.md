# RBAC — modelo de permissões

**Fonte única de verdade da matriz de permissões.** Em implementação, o ficheiro
`src/modules/identity/domain/policies/permissions.ts` espelha exatamente as tabelas deste
documento, e um teste automático compara os dois. Se divergirem, o CI falha.

Decisão em [ADR-008](../adr/ADR-008-rbac-strategy.md).

---

## 1. Conceitos

| Conceito | Definição |
|---|---|
| **Papel** (`Role`) | Conjunto nomeado de permissões. Um utilizador tem um papel por organização. |
| **Permissão** | Par `recurso:ação`, por exemplo `booking:confirm`. Granularidade de decisão. |
| **Concessão** (`Membership.permissions[]`) | Permissões extra atribuídas a um utilizador específico. **Só acrescenta, nunca remove.** |
| **Posse** | Um `CLIENT` só acede ao que é seu. Verificada na query, não por permissão. |
| **Elevação** | Sessão com MFA verificado. Sem elevação, nenhum acesso a `/admin`. |

**Princípio:** permissão responde a *"pode fazer isto?"*; posse responde a *"pode fazer isto
**a este registo**?"*. As duas verificações são independentes e ambas obrigatórias.

---

## 2. Papéis

6 papéis activos: 5 de equipa e o cliente. A equipa passou de 10 papéis a 5 com o
[ADR-040](../adr/ADR-040-papeis-unificados.md) (30/11), à medida das pessoas que o estúdio tem. Origem dos
papéis em [ADR-009](../adr/ADR-009-role-expansion.md); política operacional e diff em
[`rbac-policy-final.md`](rbac-policy-final.md).

| Papel | Sigla | Nome na aplicação | Descrição | Âmbito | MFA |
|---|---|---|---|---|---|
| `OWNER` | OWN | Titular | Tudo, incluindo destruir a organização e repor MFA. | Global | Obrigatório |
| `ADMIN` | ADM | Administrador | Tudo exceto destruição, alterações financeiras irreversíveis e valores. | Global | Obrigatório |
| `FINANCE_MANAGER` | FIN | Financeiro e comercial | Financeiro completo (faturas, pagamentos, reembolsos, overrides, reconciliação, contas a pagar) e comercial (leads, propostas, clientes, meta mensal). **Sem configurações do sistema.** | Financeiro e comercial | Obrigatório |
| `PRODUCER` | PRD | Produção e vídeo | Produção, captação de vídeo e pós-produção. Agenda, recursos, atribuições, edição e entregas de toda a operação. | Operacional global | Obrigatório |
| `CONTENT_MANAGER` | CNT | Fotografia e conteúdo | Conteúdo e marketing (site, SEO, blog, campanhas, redes sociais) e as sessões de fotografia que lhe são atribuídas. **Zero financeiro.** | Marketing; sessões atribuídas | Obrigatório |
| `CLIENT` | CLI | Cliente | Apenas os seus próprios dados, via portal. | Posse | Opcional |

### Papéis retirados (ADR-040)

`PHOTOGRAPHER`, `VIDEOGRAPHER`, `EDITOR`, `SALES` e `STAFF` continuam no tipo `"Role"` da base, mas ninguém os
pode ter: a migração 018 passou cada membro ao papel unificado (com registo no `AuditLog`) e dois `CHECK`
impedem-nos em membros e convites abertos. No código, `RETIRED_ROLES` lista-os, não têm nenhuma permissão, e uma
membership com um deles não dá acesso.

| Papel retirado | Passou a |
|---|---|
| `PHOTOGRAPHER`, `STAFF` | `CONTENT_MANAGER` (Fotografia e conteúdo) |
| `VIDEOGRAPHER`, `EDITOR` | `PRODUCER` (Produção e vídeo) |
| `SALES` | `FINANCE_MANAGER` (Financeiro e comercial) |

Cada papel unificado tem a união das permissões dos papéis que juntou; quando dois tinham a mesma com âmbitos
diferentes, fica o maior (✅ ganha a 🔒).

### Âmbito atribuído (🔒) na Fotografia e conteúdo

As permissões que vieram do fotógrafo e do colaborador (`client:read`, `booking:read`, `production:read`,
`production:update`, `availability:manage`, `deliverable:read`, `deliverable:create`, `file:download`,
`file:read`) são 🔒: a pessoa vê **apenas** as sessões, os projetos e os ficheiros que lhe estão atribuídos.

---

## 3. Catálogo de permissões

### Organização e utilizadores

| Permissão | Descrição |
|---|---|
| `org:read` | Ver definições da organização |
| `org:update` | Alterar definições |
| `org:delete` | Destruir a organização |
| `user:read` | Listar utilizadores |
| `user:invite` | Convidar membros |
| `user:update` | Alterar dados de utilizador |
| `user:change_role` | Alterar papel de outro utilizador |
| `user:deactivate` | Desativar conta |
| `user:reset_mfa` | Repor MFA de outro utilizador |
| `session:revoke_any` | Revogar sessões de terceiros |

### CRM

`lead:read` · `lead:create` · `lead:update` · `lead:delete` · `lead:assign`
`client:read` · `client:create` · `client:update` · `client:delete`
`proposal:read` · `proposal:create` · `proposal:send` · `proposal:delete`

### Reservas e produção

`booking:read` · `booking:create` · `booking:update` · `booking:confirm` ·
`booking:cancel` · `booking:reschedule`
`production:read` · `production:update` · `production:assign`
`resource:read` · `resource:manage` · `availability:manage`

### Financeiro

| Permissão | Descrição |
|---|---|
| `invoice:read` / `invoice:create` / `invoice:issue` / `invoice:void` | Faturação |
| `payment:read` | Ver pagamentos |
| `payment:request` | Criar um pedido de pagamento, cancelá-lo e gerar nova referência (ADR-046) |
| `payment:refund` | Aprovar reembolso |
| `payment:override` | **Confirmar pagamento manualmente.** Exige justificação. Num pedido de pagamento: cash ou TPA ao balcão, com o n.º do talão no TPA (ADR-049) |
| `ledger:read` | Consultar o ledger |
| `reconciliation:run` | Executar reconciliação manual |
| `price:read` / `price:manage` | Tabela de preços. **`price:manage` limita-se a preços de serviços e pacotes** — não abrange definições do sistema. Ver §4-A. |

### Ficheiros e entregas

`deliverable:read` · `deliverable:create` · `deliverable:publish` · `deliverable:delete` · `deliverable:release`
`file:upload` · `file:download` · `file:delete` · `file:read` · `file:update` · `file:purge` · `file:release_unscanned` · `file_category:manage`

Biblioteca (fase 7, ADR-021): `file:read` vê a biblioteca, o detalhe e o histórico; `file:update` renomeia, muda a
categoria, move entre projectos do mesmo cliente e envia novas versões; `file:delete` elimina logicamente e restaura
(30 dias); **`file:purge`** elimina definitivamente (tira o objecto do R2), só o OWNER, com o nome escrito para
confirmar; `file_category:manage` cria, renomeia, desactiva e reactiva categorias.

**`file:release_unscanned`** ([ADR-024](../adr/ADR-024-nao-analisado-por-origem.md)): libertar o download de um
ficheiro «não analisado» enviado por um cliente (bloqueado por omissão), só o OWNER, com justificação; `AuditLog`
CRITICAL. A base confirma também que quem liberta é OWNER activo da organização.

Confirmar a partilha com o cliente de um ficheiro «não analisado» da equipa ([ADR-025](../adr/ADR-025-partilha-nao-analisado-e-rollback.md)):
quem tem **`deliverable:publish`** (OWNER, ADMIN, PRODUCER), com a caixa de confirmação marcada; `AuditLog`
`file.scan.share_confirm` WARNING. Sem permissão nova: é quem já pode pôr um ficheiro à frente do cliente. A base
confirma que quem confirma é membro activo da organização.

Entregáveis no backoffice ([ADR-027](../adr/ADR-027-entregaveis-no-backoffice.md)). Sem permissões novas:
- `deliverable:read` vê a lista e o detalhe (`own` = projectos atribuídos) e o link a partir do ficheiro.
- **`deliverable:publish`** (OWNER, ADMIN, PRODUCER):
  - «Retirar do cliente» passa o entregável a `ARCHIVED`, com a caixa de confirmação marcada; `AuditLog` WARNING;
  - tira um ficheiro de um entregável fora do cliente; `AuditLog` WARNING.
- **`deliverable:delete`** (OWNER, ADMIN) elimina, com o título escrito; `AuditLog` CRITICAL. Um entregável que
  nunca saiu e não tem registos de acesso apaga-se. Os outros passam a `PURGED`, e os seus ficheiros ficam
  eliminados na biblioteca, com 30 dias de restauro.
- **Saldo e factura do projecto:** quem tem `deliverable:read` vê só «Bloqueado: pagamento pendente». O
  saldo por moeda e a factura só aparecem com **`ledger:read`**. O caso de uso não os devolve sem essa
  permissão. Pela matriz, quem tem as duas permissões é o OWNER e o ADMIN.

Libertação e retenção na página do entregável ([ADR-028](../adr/ADR-028-libertacao-e-retencao-dos-entregaveis.md)).
Sem permissões novas:
- **`deliverable:release`** (OWNER, FINANCE_MANAGER) liberta ao cliente um entregável protegido, com
  justificação (10 a 500 caracteres), ou revoga a libertação, com a caixa marcada; `AuditLog` CRITICAL com o
  saldo do momento. O ADMIN e o PRODUCER não. Como o FINANCE_MANAGER não tem `deliverable:read`, na página
  só o OWNER o faz.
- **`deliverable:delete`** (OWNER, ADMIN) marca ou tira a data de retenção; `AuditLog` WARNING. A data não
  elimina nada: o entregável aparece em «Retenção vencida» e quem elimina decide.

### Conteúdo e marketing

`content:read` · `content:create` · `content:publish` · `content:delete`
`campaign:read` · `campaign:create` · `campaign:update` · `campaign:launch`
`post:read` · `post:create` · `post:approve` · `post:publish`

### Projetos

`project:read` · `project:create` · `project:update` · `project:deploy` · `domain:manage`

### Área do Cliente ([ADR-042](../adr/ADR-042-portal-do-cliente.md), Fase 5)

`proposal:respond` · `review:respond` · `service_request:create` · `project_message:send`

Só `CLIENT`, sempre com âmbito 🔒 (a empresa do utilizador, filtrada na query por `organizationId` e `clientId`).
A equipa não as tem: o lado da equipa destas acções é do ramo `feature/paineis-equipa` (por exemplo
`approval:decide`) e junta-se na fusão.

- **`proposal:respond`**: aprovar a última versão de uma proposta enviada e no prazo, ou pedir alterações com
  comentário obrigatório. Uma resposta por versão; `AuditLog`.
- **`review:respond`**: aprovar uma versão em revisão (vídeo, fotos) ou pedir alterações com comentário
  obrigatório, e deixar notas por timecode.
- **`service_request:create`**: «Novo pedido de serviço» (um dos 6 serviços, anexos só com projecto).
- **`project_message:send`**: escrever nas mensagens de um projecto da empresa e marcá-las como lidas.

### Conversa com o cliente, do lado da equipa ([ADR-048](../adr/ADR-048-conversa-cliente-equipa.md), aprovado a 10/12)

`conversation:read` · `conversation:reply` · `service_request:review`

🔒 quer dizer «só as conversas da empresa de que a pessoa é gestor de conta, ou dos projectos em que está na equipa
(`ProjectAssignment`, membro activo)». Sem gestor de conta activo, o Financeiro e comercial conta como gestor dessa
empresa. É a mesma regra dos avisos da P-26 (ADR-048 §3.2).

- **`conversation:read`**: abrir a caixa de atendimento (`/admin/atendimento`) e as conversas.
- **`conversation:reply`**: responder ao cliente e marcar como lidas as mensagens dele. O administrador lê todas,
  mas só responde nas conversas em que é gestor de conta ou está na equipa do projecto. Ler sem poder responder não
  marca nada como lido, para o «Visto» do cliente querer dizer que alguém que pode responder já leu.
- **`service_request:review`**: mudar o estado de um pedido de serviço (Recebido, Em análise, Aceite, Não
  avançou). O Financeiro e comercial (🔒) só nas empresas de que é gestor de conta, ou nas que não têm gestor. Cada
  mudança fica no `AuditLog`.
- A base repete a regra (migração 029): recusa a mensagem da equipa, a leitura e a mudança de estado de quem não
  pode, mesmo que a aplicação deixe passar.

### Auditoria e analytics

`audit:read` · `analytics:read` · `analytics:financial`

### Eliminações com autorização prévia ([ADR-033](../adr/ADR-033-leads-no-backoffice-e-eliminacao-autorizada.md))

**`deletion:approve`** (só o OWNER, o «Titular»): aprovar ou recusar os pedidos de eliminação e eliminar
directamente. Desde a ADR-033, `lead:delete`, `file:delete`, `file:purge` e `deliverable:delete` dão o direito de
**pedir** a eliminação: quem os tem sem `deletion:approve` cria um pedido pendente, e nada se apaga até o OWNER
aprovar. Cada eliminação leva um motivo (a pessoa ou o cliente pediu, teste, duplicado, lixo, outro). A base
recusa uma eliminação feita com sessão de utilizador que não seja de um OWNER activo, com a autorização registada
na mesma transacção, e recusa que alguém aprove o próprio pedido. Restaurar um ficheiro continua com `file:delete`.

### Painéis da equipa ([ADR-034](../adr/ADR-034-paineis-da-equipa.md), aprovada a 25/11)

| Permissão | Descrição |
|---|---|
| `finance:amounts` | Ver valores em Kz nos painéis, propostas e projectos. Só o titular e o Financeiro e comercial (ADR-040; antes o comercial via só os dos seus negócios) |
| `panel:supervise` | Abrir o painel de outro membro, só para leitura, com a faixa «A ver como» e registo no `AuditLog`. O painel do titular fica fora: ninguém o supervisiona ([ADR-039](../adr/ADR-039-salarios-e-supervisao-do-titular.md)) |
| `task:read` / `task:assign` / `task:update` | Tarefas: ver, criar e atribuir, mudar o estado (🔒 = as atribuídas ao próprio) |
| `activity:log` / `activity:read_team` | «O que fiz hoje» (cada um regista o seu) e o feed da equipa |
| `report:create` / `report:read` | «Reportar ao Titular»: todos enviam, só o titular lê |
| `approval:decide` | Aprovar ou rejeitar propostas, orçamentos e entregáveis finais |
| `expense:create` / `expense:read` / `expense:approve` | Despesas: pedir, ver (🔒 = as próprias), aprovar ou rejeitar |
| `time:log` / `time:read` | Registo de horas: o próprio regista; ver (🔒 = as próprias) |
| `production:budget` | Orçamento de produção e gasto real (despesas aprovadas) por projecto ([ADR-035](../adr/ADR-035-paineis-de-producao.md)). Nunca facturas, contrato, saldo nem margem. Definir o orçamento exige também `finance:amounts` |
| `payable:manage` | Contas a pagar (fornecedores, freelancers, salários): ver, registar, pagar, cancelar ([ADR-036](../adr/ADR-036-paineis-de-negocio.md)). Fica no `AuditLog`, nunca no feed |
| `sales:target` | Definir a meta mensal de cada membro do Financeiro e comercial ([ADR-036](../adr/ADR-036-paineis-de-negocio.md)). Sem comissões desde o [ADR-039](../adr/ADR-039-salarios-e-supervisao-do-titular.md) |
| `content:request` | Pedir uma peça ao Produtor, a partir de uma publicação em curso: cria-lhe uma tarefa, e ele decide quem a faz ([ADR-036](../adr/ADR-036-paineis-de-negocio.md)) |
| `payroll:manage` | Salários da equipa ([ADR-039](../adr/ADR-039-salarios-e-supervisao-do-titular.md)): definir o salário de cada membro (o valor a creditar) e autorizar os do mês, o que cria um salário em «Contas a pagar» por membro e uma tarefa para o gestor financeiro creditar. Só o titular vê o salário de cada um; o gestor financeiro vê os que lhe chegam para pagar; o próprio membro e o administrador não vêem |

---

## 4. Matriz papel × permissão

Legenda: ✅ concedido · — negado · 🔒 apenas registos próprios ou **atribuídos**

| Permissão | OWN | ADM | FIN | PRD | CNT | CLI |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| **Organização** | | | | | | |
| `org:read` | ✅ | ✅ | — | — | — | — |
| `org:update` | ✅ | ✅ | — | — | — | — |
| `org:delete` | ✅ | — | — | — | — | — |
| `user:read` | ✅ | ✅ | — | — | — | — |
| `user:invite` | ✅ | ✅ | — | — | — | — |
| `user:update` | ✅ | ✅ | — | — | — | — |
| `user:change_role` | ✅ | ✅ | — | — | — | — |
| `user:deactivate` | ✅ | ✅ | — | — | — | — |
| `user:reset_mfa` | ✅ | — | — | — | — | — |
| `session:revoke_any` | ✅ | ✅ | — | — | — | — |
| **CRM** | | | | | | |
| `lead:read` | ✅ | ✅ | ✅ | — | ✅ | — |
| `lead:create` | ✅ | ✅ | ✅ | — | ✅ | — |
| `lead:update` | ✅ | ✅ | ✅ | — | — | — |
| `lead:assign` | ✅ | ✅ | ✅ | — | — | — |
| `lead:delete` | ✅ | ✅ | — | — | — | — |
| `client:read` | ✅ | ✅ | ✅ | ✅ | 🔒 | 🔒 |
| `client:create` | ✅ | ✅ | ✅ | — | — | — |
| `client:update` | ✅ | ✅ | ✅ | — | — | 🔒 |
| `client:delete` | ✅ | — | — | — | — | — |
| `proposal:read` | ✅ | ✅ | ✅ | — | — | 🔒 |
| `proposal:create` | ✅ | ✅ | ✅ | — | — | — |
| `proposal:send` | ✅ | ✅ | ✅ | — | — | — |
| `proposal:delete` | ✅ | ✅ | — | — | — | — |
| **Reservas** | | | | | | |
| `booking:read` | ✅ | ✅ | ✅ | ✅ | 🔒 | 🔒 |
| `booking:create` | ✅ | ✅ | ✅ | ✅ | — | 🔒 |
| `booking:update` | ✅ | ✅ | ✅ | ✅ | — | — |
| `booking:confirm` | ✅ | ✅ | ✅ | ✅ | — | — |
| `booking:cancel` | ✅ | ✅ | ✅ | ✅ | — | 🔒 |
| `booking:reschedule` | ✅ | ✅ | — | ✅ | — | — |
| `production:read` | ✅ | ✅ | — | ✅ | 🔒 | — |
| `production:update` | ✅ | ✅ | — | ✅ | 🔒 | — |
| `production:assign` | ✅ | ✅ | — | ✅ | — | — |
| `resource:read` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `resource:manage` | ✅ | ✅ | — | ✅ | — | — |
| `availability:manage` | ✅ | ✅ | — | ✅ | 🔒 | — |
| **Financeiro** | | | | | | |
| `invoice:read` | ✅ | — | ✅ | — | — | 🔒 |
| `invoice:create` | ✅ | — | ✅ | — | — | — |
| `invoice:issue` | ✅ | — | ✅ | — | — | — |
| **`invoice:void`** | ✅ | — | ✅ | — | — | — |
| `payment:read` | ✅ | — | ✅ | — | — | 🔒 |
| `payment:request` | ✅ | — | ✅ | — | — | — |
| `payment:refund` | ✅ | — | ✅ | — | — | — |
| **`payment:override`** | ✅ | — | ✅ | — | — | — |
| `ledger:read` | ✅ | — | ✅ | — | — | — |
| `reconciliation:run` | ✅ | — | ✅ | — | — | — |
| `price:read` | ✅ | ✅ | ✅ | ✅ | — | — |
| `price:manage` | ✅ | ✅ | ✅ | — | — | — |
| **Ficheiros** | | | | | | |
| `deliverable:read` | ✅ | ✅ | — | ✅ | 🔒 | 🔒 |
| `deliverable:create` | ✅ | ✅ | — | ✅ | 🔒 | — |
| `deliverable:publish` | ✅ | ✅ | — | ✅ | — | — |
| `deliverable:delete` | ✅ | ✅ | — | — | — | — |
| **`deliverable:release`** | ✅ | — | ✅ | — | — | — |
| `file:upload` | ✅ | ✅ | — | ✅ | ✅ | — |
| `file:download` | ✅ | ✅ | — | ✅ | 🔒 | 🔒 |
| `file:delete` | ✅ | ✅ | — | — | — | — |
| `file:read` | ✅ | ✅ | — | ✅ | 🔒 | — |
| `file:update` | ✅ | ✅ | — | ✅ | — | — |
| **`file:purge`** | ✅ | — | — | — | — | — |
| **`file:release_unscanned`** | ✅ | — | — | — | — | — |
| `file_category:manage` | ✅ | ✅ | — | — | — | — |
| **Conteúdo e marketing** | | | | | | |
| `content:read` | ✅ | ✅ | ✅ | — | ✅ | — |
| `content:create` | ✅ | ✅ | — | — | ✅ | — |
| `content:publish` | ✅ | ✅ | — | — | ✅ | — |
| `content:delete` | ✅ | ✅ | — | — | — | — |
| `campaign:read` | ✅ | ✅ | ✅ | — | ✅ | — |
| `campaign:create` | ✅ | ✅ | — | — | ✅ | — |
| `campaign:update` | ✅ | ✅ | — | — | ✅ | — |
| `campaign:launch` | ✅ | ✅ | — | — | ✅ | — |
| `post:read` | ✅ | ✅ | ✅ | — | ✅ | — |
| `post:create` | ✅ | ✅ | — | — | ✅ | — |
| `post:approve` | ✅ | ✅ | — | — | ✅ | — |
| `post:publish` | ✅ | ✅ | — | — | ✅ | — |
| **Projetos** | | | | | | |
| `project:read` | ✅ | ✅ | ✅ | ✅ | — | 🔒 |
| `project:create` | ✅ | ✅ | ✅ | — | — | — |
| `project:update` | ✅ | ✅ | — | ✅ | — | — |
| `project:deploy` | ✅ | ✅ | — | — | — | — |
| `domain:manage` | ✅ | ✅ | — | — | — | — |
| **Área do Cliente ([ADR-042](../adr/ADR-042-portal-do-cliente.md))** | | | | | | |
| `proposal:respond` | — | — | — | — | — | 🔒 |
| `review:respond` | — | — | — | — | — | 🔒 |
| `service_request:create` | — | — | — | — | — | 🔒 |
| `project_message:send` | — | — | — | — | — | 🔒 |
| **Conversa com o cliente ([ADR-048](../adr/ADR-048-conversa-cliente-equipa.md))** | | | | | | |
| `conversation:read` | ✅ | ✅ | 🔒 | 🔒 | 🔒 | — |
| `conversation:reply` | ✅ | 🔒 | 🔒 | 🔒 | 🔒 | — |
| `service_request:review` | ✅ | ✅ | 🔒 | — | — | — |
| **Auditoria** | | | | | | |
| `audit:read` | ✅ | ✅ | ✅ | — | — | — |
| `analytics:read` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `analytics:financial` | ✅ | — | ✅ | — | — | — |
| **Eliminações (ADR-033)** | | | | | | |
| **`deletion:approve`** | ✅ | — | — | — | — | — |
| **Painéis da equipa ([ADR-034](../adr/ADR-034-paineis-da-equipa.md))** | | | | | | |
| `finance:amounts` | ✅ | — | ✅ | — | — | — |
| `panel:supervise` | ✅ | ✅ | — | — | — | — |
| `task:read` | ✅ | ✅ | 🔒 | ✅ | 🔒 | — |
| `task:assign` | ✅ | ✅ | — | ✅ | — | — |
| `task:update` | ✅ | ✅ | 🔒 | ✅ | 🔒 | — |
| `activity:log` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `activity:read_team` | ✅ | ✅ | — | — | — | — |
| `report:create` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `report:read` | ✅ | — | — | — | — | — |
| `approval:decide` | ✅ | — | — | — | — | — |
| `expense:create` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `expense:read` | ✅ | — | ✅ | 🔒 | 🔒 | — |
| `expense:approve` | ✅ | — | ✅ | — | — | — |
| `time:log` | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `time:read` | ✅ | ✅ | 🔒 | ✅ | 🔒 | — |
| `production:budget` | ✅ | — | ✅ | ✅ | — | — |
| **Painéis de negócio ([ADR-036](../adr/ADR-036-paineis-de-negocio.md))** | | | | | | |
| `payable:manage` | ✅ | — | ✅ | — | — | — |
| `sales:target` | ✅ | — | — | — | — | — |
| `content:request` | ✅ | — | — | — | ✅ | — |
| **Salários ([ADR-039](../adr/ADR-039-salarios-e-supervisao-do-titular.md))** | | | | | | |
| `payroll:manage` | ✅ | — | — | — | — | — |

### Decisões explicadas

- **`FINANCE_MANAGER` não tem `org:read`.** "Financeiro completo sem configurações": gere dinheiro, não gere
  o sistema. Recebeu `booking:update` do comercial com o ADR-040 (antes: corrigir uma reserva era operação, não
  finanças).
- **`ADMIN` continua sem `payment:override`, `payment:refund` e `invoice:void`.** Separação de
  funções: quem administra o sistema não altera registos financeiros sozinho.
- **`CONTENT_MANAGER` (Fotografia e conteúdo) tem zero permissões financeiras.** Nenhuma linha do bloco
  Financeiro lhe é concedida, como antes ao fotógrafo e ao colaborador. `PRODUCER` vê orçamentos de produção
  (`production:budget`), mas não faturas nem pagamentos.
- **Financeiro e comercial no mesmo papel (ADR-040, aceite pelo responsável a 30/11).** Deixa de haver
  separação entre vender e mexer no dinheiro: quem vende pode confirmar pagamentos à mão, reembolsar, anular
  faturas e gerir contas a pagar. Estas ações continuam a exigir justificação, ficam no `AuditLog` (CRITICAL
  nas que já eram) e o titular vê-as no Centro de Comando. Antes, o comercial via só `invoice:read` 🔒 (ADR-034
  D2).
- **`ADMIN` não vê valores financeiros (ADR-034 D2, 25/11).** Perdeu `invoice:read`, `invoice:create`,
  `invoice:issue`, `payment:read`, `ledger:read`, `reconciliation:run` e `analytics:financial`, e não tem
  `finance:amounts`: administra o sistema e a operação, sem os números. `reconciliation:run` não estava na
  lista do §4 do ADR, mas reconciliar é ler pagamentos e o livro-razão, por isso sai pela mesma decisão.
  Efeito visível: o detalhe do entregável deixa de mostrar o saldo e a factura ao administrador.
  Continua com `price:read` e `price:manage` (os preços de catálogo são os que o site publica).
- **Fotografia e conteúdo gere a própria disponibilidade** (`availability:manage` 🔒); Produção e vídeo gere a
  de toda a equipa (✅). Quem sabe quando pode filmar é quem filma.
- **`payment:request` (criar um pedido de pagamento, cancelá-lo e gerar nova referência, ADR-046) é de `OWNER` e
  `FINANCE_MANAGER`.** É o papel do comercial desde o ADR-040. O montante do pedido é escrito por quem tem esta
  permissão e fica guardado no servidor; quem paga nunca o define. `ADMIN` fica de fora, pela mesma separação de
  funções das outras permissões de dinheiro.
- **`deliverable:release` (libertar ao cliente um entregável protegido sem o saldo liquidado) segue
  `payment:override`: só `OWNER` e `FINANCE_MANAGER`.** Tem o mesmo efeito de confirmar um pagamento à
  mão (o cliente leva os masters sem pagar), por isso fica com quem responde pelo dinheiro e não com
  `ADMIN`. Exige justificação e gera `AuditLog` CRITICAL (ST-6.3, ADR-019).
- **`deliverable:publish` fica em `PRODUCER` e acima.** Quem executa pode preparar a entrega;
  publicar ao cliente é decisão de produção, com implicações de faturação.
- **Editar o próprio perfil não é permissão, é posse.** `user:update` refere-se a alterar dados
  de *outros*.
- **`CLIENT` nunca tem `Membership`.** O acesso é por `ClientUser`, limitado por `clientId`.

---

## 4-A. Política aprovada — `FINANCE_MANAGER`

Confirmada pelo responsável do projeto em 2026-08-05. Resolve a questão em aberto nº 1 de
[`rbac-policy-final.md §9`](rbac-policy-final.md): **`price:manage` fica no financeiro, mas
apenas para preços de serviços e pacotes.**

| Capacidade | Estado | Permissões no nosso catálogo |
|---|:--:|---|
| Ler dados financeiros | ✅ | `invoice:read` · `payment:read` · `ledger:read` · `analytics:financial` |
| Alterar dados financeiros | ✅ | `invoice:create` · `invoice:void` · `payment:refund` · `payment:override` · `reconciliation:run` |
| Emitir faturas | ✅ | `invoice:issue` |
| Confirmar pagamentos | ✅ | `payment:override` (confirmação manual, com justificação obrigatória e `AuditLog` `CRITICAL`) |
| Gerir despesas | ⚠️ | **Não existe ainda** — ver nota de lacuna abaixo |
| Gerir preços | ⚠️ | `price:manage` — **apenas preços de serviços e pacotes** |
| Gerir configurações do sistema | ❌ | `org:read` e `org:update` negados |
| Gerir papéis e utilizadores | ❌ | `user:*` e `session:revoke_any` negados |

### Nota de âmbito de `price:manage`

`price:manage` autoriza criar e alterar `PriceList` e `PriceListItem` — os preços comerciais
de serviços e pacotes. **Não autoriza** alterar `Organization.settings`, taxas de IVA,
série de faturação, moeda base, nem qualquer parâmetro de configuração do sistema. Esses
vivem em `org:update`, que o `FINANCE_MANAGER` não tem.

Onde isto é imposto: o use case de alteração de preços verifica `price:manage` e opera
exclusivamente sobre `PriceList`/`PriceListItem`. Qualquer alteração a `Organization` passa
por um use case distinto, que exige `org:update`. A separação está no use case, não na UI.

### Lacuna identificada: gestão de despesas (resolvida em parte pela ADR-034)

A política aprovada inclui `expense:manage`. **Esse conceito não existe no modelo de dados** —
não há `Expense`, `Supplier` nem `CostCenter` no schema. O sistema regista o que entra
(`Payment`, `LedgerEntry`), não o que sai.

Não foi acrescentada uma permissão `expense:manage` porque uma permissão sem ponto de aplicação
é código morto que dá falsa sensação de cobertura. Fica registado como **dependência da Fase 5
(ERP)**: quando o modelo de despesas existir, acrescenta-se `expense:read`, `expense:create`,
`expense:approve` e `expense:manage`, atribuídas a `OWNER` e `FINANCE_MANAGER`.

Consequência prática: até lá, a contabilidade de custos continua fora da plataforma.

**Actualização (ADR-034, 25/11):** os pedidos de despesa da equipa entram com `expense:create`, `expense:read`
e `expense:approve` (aprovar: `OWNER` e `FINANCE_MANAGER`). Fornecedores, centros de custo e o lançamento no
livro-razão continuam por fazer (ERP).

### Equivalência de nomenclatura

A política foi expressa com nomes agregados; o catálogo usa `recurso:ação` granular
([ADR-008](../adr/ADR-008-rbac-strategy.md)). Correspondência:

| Nome na política | Permissões equivalentes |
|---|---|
| `finance:read` | `invoice:read` + `payment:read` + `ledger:read` + `analytics:financial` |
| `finance:update` | `invoice:create` + `invoice:void` + `payment:refund` + `reconciliation:run` |
| `payment:confirm` | `payment:override` |
| `settings:manage` | `org:update` |
| `role:manage` | `user:change_role` |
| `expense:manage` | **por criar** — Fase 5 |

A granularidade mantém-se: `finance:read` como permissão única impediria dar leitura de
faturas a um papel sem lhe dar também o ledger — que é exatamente a distinção que a política
pretende.

---

## 5. Concessões pontuais

`Membership.permissions[]` acrescenta permissões a um utilizador concreto.

```
permissõesEfetivas = PAPEL[role] ∪ membership.permissions
```

**Nunca remove.** Se um utilizador não deve ter uma permissão do seu papel, o papel está
errado — muda-se o papel, não se cria uma exceção negativa. Exceções negativas tornam o
sistema impossível de raciocinar.

Toda a concessão pontual gera `AuditLog` com justificação obrigatória e é revista
trimestralmente.

---

## 6. Aplicação (enforcement)

### Camada 1 — Middleware (Edge, sem base de dados)

```ts
// Só decide: rota pública ou protegida? cookie presente e bem formado?
const PUBLIC = ['/', '/servicos', '/pacotes', '/contacto', '/entrar', '/recuperar'];
// Sem sessão numa rota protegida → redirect. NADA MAIS é decidido aqui.
```

O middleware **não** verifica papéis. Não tem como — não acede à base de dados.
Serve para redirecionar cedo, não para autorizar.

### Camada 2 — Layout / Server Component (Node)

```ts
// app/(admin)/admin/layout.tsx
const session = await requireSession();
requireStaff(session);                    // CLIENT → 403
requireMfaVerified(session);              // sessão não elevada → /admin/verificar
// A partir daqui, a área é adequada ao papel. A permissão fina é da camada 3.
```

### Camada 3 — Use case (única autorização real)

```ts
export async function confirmBooking(input: Input, actor: Actor) {
  requirePermission(actor, 'booking:confirm');            // permissão

  const booking = await bookings.findOwned(input.id, {    // posse na query
    organizationId: actor.organizationId,
  });
  if (!booking) throw new NotFoundError();                // não revela existência

  // ... regra de domínio ... + AuditLog
}
```

**`requirePermission()` é a única função que decide.** Não há `if (role === 'ADMIN')` espalhado pelo
código — isso é proibido por revisão de PR.

### Camada 4 — UI (conveniência, não segurança)

```tsx
<PermissionGate permission="payment:override">
  <OverrideButton />
</PermissionGate>
```

Esconde o que o utilizador não pode usar. **Não protege nada.** Um utilizador que force o
pedido é travado na camada 3.

---

## 7. Posse — a defesa contra IDOR

```ts
// ERRADO — janela para IDOR e revela existência
const b = await db.booking.findUnique({ where: { id } });
if (b.clientId !== actor.clientId) throw new Forbidden();

// CORRETO
const b = await db.booking.findFirst({
  where: { id, clientId: actor.clientId, organizationId: actor.organizationId },
});
if (!b) throw new NotFoundError();
```

Devolver `404` e não `403` é deliberado: `403` confirma que o registo existe.

**Teste obrigatório:** para cada recurso do portal, um teste tenta aceder com a sessão de
outro cliente e tem de receber `404`. Bloqueia o merge.

---

## 8. Papel na sessão

O papel **nunca** vem do cliente e **não** é guardado no cookie. É resolvido no servidor a
partir de `Membership` a cada pedido, junto com a sessão. Uma mudança de papel tem efeito
imediato — e revoga as sessões desse utilizador, por precaução.

---

## 9. Testes obrigatórios

| Teste | Descrição |
|---|---|
| Matriz completa | 6 papéis activos × 108 permissões — tabela inteira, não amostra; os papéis retirados sem nenhuma |
| Sincronização | `permissions.ts` coincide exatamente com este documento |
| Negação por papel | Cada papel tenta o que não pode e recebe `403` |
| IDOR | Cliente A tenta aceder a recursos de B e recebe `404` |
| Elevação | Sessão sem MFA não acede a `/admin` |
| Concessão pontual | Permissão extra funciona e fica auditada |
| Mudança de papel | Efeito imediato; sessões revogadas |
| Middleware isolado | Confirmar que o middleware sozinho **não** autoriza |

Cobertura exigida em `permissions.ts`: **100 %**.

---

## 10. Evolução

Adicionar uma permissão implica: acrescentar ao catálogo (§3) · acrescentar à matriz (§4) ·
atualizar `permissions.ts` · atualizar os testes · registar no PR.

Adicionar um papel exige **ADR**. Papéis novos multiplicam a superfície de decisão e o custo
de teste; a resposta certa é quase sempre uma concessão pontual, não um papel novo.
