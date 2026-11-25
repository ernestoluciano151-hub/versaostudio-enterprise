# Migração 010 — eliminação com autorização do titular

**Data:** 2026-11-25 · **Migração:** `prisma/migrations/20261125090000_eliminacao_autorizada`
**Decisão:** [ADR-033](../adr/ADR-033-leads-no-backoffice-e-eliminacao-autorizada.md) (aprovada a 25/11, «Aprovo tudo»)

Só acrescenta: uma tabela, quatro enums, CHECKs, a política de RLS, funções `SECURITY DEFINER` e cinco
triggers. Não apaga nem reescreve dados (a guarda das migrações destrutivas não encontra nada). Correu pelo
`deploy.sh` a 25/11 (`840074c`).

**Pré-condições (produção, 25/11):** última migração aplicada `20261123090000_partilha_nao_analisado`; dois
leads de teste, 0 pedidos de eliminação.

## O que muda

| Onde | O quê |
|---|---|
| `DeletionRequest` | Tipo e identificador do registo, motivo, canal e dia do pedido do titular, nota, estado, `direct`, quem pediu, quem decidiu, quando, caducidade. RLS activa e forçada (`DeletionRequest_tenant_isolation`) |
| CHECKs | `deletion_request_text` (nota e motivo da recusa curtos), `deletion_request_subject` (canal e dia só com `SUBJECT_REQUEST`, e obrigatórios aí), `deletion_request_decision` (decidido ⇔ quem e quando) |
| Trigger `DeletionRequest_guard` | INSERT: quem pede é o utilizador da sessão, membro activo; directo só de um OWNER activo, já aprovado; pendente: um por registo (bloqueio consultivo), o registo existe na organização. UPDATE: só a decisão, uma vez; aprovar e recusar um OWNER activo que não pediu; cancelar quem pediu; caducar depois do prazo. DELETE: só pela remoção da organização |
| Trigger `DeletionRequest_no_truncate` | TRUNCATE recusado |
| `Lead_delete_guard`, `FileObject_delete_guard`, `Deliverable_delete_guard` | Com sessão de utilizador, eliminar (apagar o lead, marcar o ficheiro como eliminado ou pedir a eliminação definitiva, apagar ou passar a `PURGED` o entregável) exige um OWNER activo com uma autorização `APPROVED` decidida por ele na mesma transacção. Sem utilizador (tarefas de sistema) não se aplica |
| Privilégios da app | `SELECT`, `INSERT`, `UPDATE` em `DeletionRequest`; sem `DELETE` nem `TRUNCATE` (repetido em `deploy/postgres/app-privileges.sql`). Nenhuma das funções novas é da app |

## Dados existentes

Nenhum dado muda. Os leads, ficheiros e entregáveis existentes passam a estar protegidos pelas guardas.

## Rollback

- **A base** não recua (ADR-011). As guardas continuam a valer com a versão anterior da aplicação.
- **Atenção:** a versão anterior não regista a autorização antes de eliminar. Durante um rollback para antes
  desta migração, ninguém consegue eliminar ficheiros nem entregáveis pelo backoffice (a base recusa com
  `deletion_not_authorized`, sem perder dados); restaurar, enviar e publicar continuam a funcionar. É o lado
  seguro: nada se apaga sem autorização.
- **Os privilégios**: o `deploy.sh` corre o `app-privileges.sql` da última migração aplicada.

## Testes

`tests/db/deletions.test.ts` (12): registo manual; OWNER directo; ADMIN pede e o OWNER aprova; recusar,
cancelar, caducar; lead com cliente; e as recusas da base (sem autorização, autorização de outra transacção,
ADMIN directo, pedido em nome de outro, dois pendentes, registo inexistente ou de outra organização, decidir
o próprio pedido, mudar o motivo, `DELETE` e `TRUNCATE`, ficheiros e entregáveis com sessão). Ajustados:
`deliverables-admin.test.ts`, `library.test.ts`, `scan-model.test.ts` e `schema.test.ts` (66 tabelas, 59 com
RLS). Mutações `deletion.db-self-approve` e `deletion.db-lead-unguarded`. `verify.sh`: privilégios, as cinco
guardas activas.
