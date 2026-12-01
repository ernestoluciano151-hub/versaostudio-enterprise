# Migração 016: dados da Área do Cliente

**Data:** 2026-11-26 · **Migração:** `prisma/migrations/20261126200000_dados_portal`
**Decisão:** [ADR-036](../adr/ADR-036-portal-do-cliente.md) D2 e notas da Fase 4

Só acrescenta: quatro tabelas, um enum, quatro funções de guarda e os privilégios. Não altera tabelas nem dados
existentes. Corre pelo `deploy.sh`, como as anteriores, seguida de `deploy/postgres/app-privileges.sql`.

**Numeração provisória.** Este ramo tem a 014 (NIF e orçamento no `Lead`) e a 015 (convites). O ramo
`feature/paineis-equipa` tem as suas (011 a 013 e seguintes). O carimbo `20261126200000` é posterior a todas as
desse ramo até 26/11. Se a ordem mudar na fusão, renumera-se o documento, não o SQL.

## O que muda

| Onde | O quê |
|---|---|
| `ClientAccountManager` | O gestor de conta de cada empresa cliente (um por empresa): o membro da equipa que o portal mostra em «Falar com o gestor». Decisão do responsável a 26/11 («tabela nova do portal») |
| `ClientServiceRequest` | «Novo pedido de serviço»: um dos 6 serviços, descrição, prazo desejado (data), projecto opcional, estado (`RECEIVED`, `IN_REVIEW`, `ACCEPTED`, `DECLINED`) |
| `ClientServiceRequestFile` | Anexo de um pedido: um `FileObject` do projecto do pedido. Decisão do responsável a 26/11: anexos só em pedidos com projecto |
| `ClientProjectMessage` | Mensagem de um projecto entre a empresa e a equipa; `fromClient` e `readAt` |
| FK `(organizationId, projectId, clientId)` → `Project` | Pedidos e mensagens: o projecto é sempre da mesma empresa (a mesma FK que o `FileObject` usa) |
| CHECK | Serviço entre os 6; descrição de 20 a 2000 caracteres; mensagem de 1 a 2000; `readAt` não antes de `createdAt` |
| Guarda `client_account_manager_guard` | O gestor é um membro activo da equipa da organização |
| Guarda `client_service_request_guard` | Só um utilizador da empresa (`ClientUser`, sem nenhuma `Membership` na organização) cria um pedido, e o pedido nasce `RECEIVED` |
| Guarda `client_service_request_file_guard` | O anexo é um ficheiro activo do projecto do pedido e da mesma empresa; um pedido sem projecto não tem anexos |
| Guarda `client_project_message_guard` | `fromClient` decide-o a base (o valor da aplicação é ignorado): `Membership` activa → equipa; nenhuma `Membership` e `ClientUser` da empresa → cliente; outro → recusado. A mensagem nasce por ler e a leitura, uma vez marcada, não muda |
| RLS (`ENABLE` + `FORCE`) | Nas quatro tabelas, política `<tabela>_tenant_isolation` por `organizationId` (ADR-013) |
| Privilégios da app | Pedidos: só `status` e `updatedAt` mudam, sem `DELETE`. Anexos e mensagens: sem `UPDATE` (só `readAt` nas mensagens) nem `DELETE`. Gestor: sem `TRUNCATE` |

Os ids de utilizadores (`userId`, `createdById`, `authorId`) não têm FK para `User`: a guarda confirma a
`Membership` ou a `ClientUser` no momento da escrita, e um `User` nunca se apaga (só `deletedAt`). Assim o modelo
`User`, que a outra sessão também altera, fica como estava.

## O que não está aqui (de propósito)

- **Aprovações de versões de vídeo e comentários por timecode**: são as entidades `Approval`, `EditVersion` e
  `ReviewComment` de `feature/paineis-equipa`. Até à fusão, uma porta (`ClientReviewSource`) com dados de exemplo,
  só fora de produção.
- **Avisos à equipa** (Fase 6): vão para `DomainEvent`, que já existe.
- **Projectos, propostas, facturas, entregáveis e publicações** já existem e lêem-se directamente, com
  `organizationId` e `clientId` no `where`.

## Dados existentes

Nenhum: as tabelas nascem vazias.

## Rollback

- **A base** não recua (ADR-011). A versão anterior da aplicação continua a funcionar: não conhece as tabelas nem
  as funções.
- **A aplicação** volta à imagem anterior sem passos extra.

## Testes

- `tests/db/portal-data.test.ts` (15): a empresa A não vê nada da A2 (mesma organização) nem da B (outra
  organização), em projectos, propostas, facturas, entregáveis e ficheiros, pedidos, mensagens, gestor e redes. Um
  id de outra empresa dá `null` e não escreve. Testa também as guardas, os privilégios (`42501`), a RLS e o
  `AuditLog` dos pedidos e das mensagens. Provado por mutação: sem o filtro `clientId`, três testes falham.
- `tests/db/schema.test.ts`: 71 tabelas, 64 com RLS forçado, lista de migrações, esquema Prisma = migrações.
- `deploy/checks/verify.sh`: 64/64 tabelas com RLS forçado; as funções que a app executa não mudam (as guardas
  são de triggers).
