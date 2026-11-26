# Migração 017: resposta do cliente a uma proposta

**Data:** 2026-11-26 · **Migração:** `prisma/migrations/20261126220000_resposta_proposta`
**Decisão:** [ADR-036](../adr/ADR-036-portal-do-cliente.md), notas da Fase 5

Só acrescenta: uma tabela, um enum, duas funções de guarda e os privilégios. Não altera tabelas nem dados
existentes. Corre pelo `deploy.sh`, como as anteriores, seguida de `deploy/postgres/app-privileges.sql`.

**Numeração provisória**, como a 016: se a ordem mudar na fusão com `feature/paineis-equipa`, renumera-se o
documento, não o SQL.

## O que muda

| Onde | O quê |
|---|---|
| `ClientProposalResponse` | A resposta da empresa a uma versão de proposta, no portal: `APPROVED` ou `CHANGES_REQUESTED`, comentário, autor, data. Uma por versão (`UNIQUE (organizationId, proposalId)`) |
| FK `(organizationId, proposalId)` → `Proposal` | A resposta é de uma proposta da mesma organização |
| CHECK | Pedir alterações leva sempre comentário; o comentário tem de 1 a 2000 caracteres |
| Guarda `client_proposal_response_guard` | Só um utilizador da empresa da proposta (`ClientUser`, sem `Membership`) responde; só a uma proposta `SENT` ou `VIEWED`, dentro do prazo, sem versão mais recente enviada |
| Trigger `client_proposal_response_apply` | Na mesma transacção: aprovar passa a proposta a `ACCEPTED`; as duas respostas marcam `respondedAt` |
| RLS (`ENABLE` + `FORCE`) | Política `ClientProposalResponse_tenant_isolation` por `organizationId` (ADR-013) |
| Privilégios da app | Sem `UPDATE`, `DELETE` nem `TRUNCATE`: a resposta fica como foi dada |

`authorId` não tem FK para `User`, pela mesma razão da 016: a guarda confirma a `ClientUser` no momento da escrita
e o modelo `User` fica como estava.

## Dados existentes

Nenhum: a tabela nasce vazia. As propostas existentes não mudam.

## Rollback

- **A base** não recua (ADR-011). A versão anterior da aplicação continua a funcionar: não conhece a tabela.
- **A aplicação** volta à imagem anterior sem passos extra.

## Testes

- `tests/db/portal-writes.test.ts` (10): aprovar e pedir alterações pela camada de acesso, com `AuditLog` (sem o
  texto do comentário); outra empresa da mesma organização e outra organização dão 404 sem mudar nada; versão
  substituída, fora do prazo, rascunho e recusada; três respostas ao mesmo tempo → só uma fica; guardas, CHECK,
  privilégios (`42501`) e RLS; PDFs só da empresa e o registo do download; utilizadores da empresa.
- `tests/db/schema.test.ts`: 72 tabelas, 65 com RLS forçado, lista de migrações.
- `deploy/checks/verify.sh`: 65/65 tabelas com RLS forçado.
