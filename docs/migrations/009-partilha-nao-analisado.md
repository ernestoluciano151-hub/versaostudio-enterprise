# Migração 009 — confirmação da partilha de um ficheiro «não analisado» da equipa com o cliente

**Data:** 2026-11-20 · **Migração:** `prisma/migrations/20261123090000_partilha_nao_analisado`
**Decisão:** [ADR-025](../adr/ADR-025-partilha-nao-analisado-e-rollback.md) (ajuste do responsável de 20/11)

Só acrescenta: duas colunas que aceitam nulo, um valor de enum, uma FK, uma CHECK e um trigger; e
substitui (`CREATE OR REPLACE`) as duas funções da 007 que impedem um ficheiro por verificar de chegar
a um entregável publicado, com uma recusa a mais. Não apaga nem reescreve dados (a guarda das
migrações destrutivas não encontra nada). Corre pelo `deploy.sh`, como as anteriores.

**Pré-condições (produção, 20/11):** 0 ficheiros, 0 entregáveis; última migração aplicada
`20261122090000_nao_analisado_origem`.

## O que muda

| Onde | O quê |
|---|---|
| `FileAction` | `SCAN_SHARE_CONFIRMED` (só acrescentar) |
| `FileObject` | `clientShareConfirmedAt`, `clientShareConfirmedById` (FK `User`, `RESTRICT`) |
| CHECK `file_object_share_confirm` | As duas colunas vão juntas, e só num `NOT_SCANNED` enviado pela equipa (`NOT "uploadedByClient"`) |
| Trigger `file_object_share_guard` | BEFORE INSERT OR UPDATE, `SECURITY DEFINER`, `search_path` fixo. `INSERT`: nasce sem confirmação. `UPDATE`: a confirmação passa de nada a tudo uma vez, num ficheiro activo, por um membro activo da equipa da organização, com o «quando» da base (`now()`); depois não muda nem se retira |
| `deliverable_publish_scan_check` | Publicar um entregável com um `NOT_SCANNED` da equipa por confirmar: recusa `file_share_not_confirmed` |
| `file_object_deliverable_scan_check` | Associar esse ficheiro a um entregável publicado: a mesma recusa |
| Privilégios da app | `UPDATE` coluna a coluna, igual à 008 (as colunas novas entram; `uploadedByClient` e as do verificador continuam de fora); repetido em `deploy/postgres/app-privileges.sql` |

A permissão de quem confirma (`deliverable:publish`) e a caixa explícita ficam no caso de uso; a base
garante o membro activo, a vez única e o «quando».

## Dados existentes

As linhas que existem ficam sem confirmação. Em produção há 0 ficheiros e 0 entregáveis, por isso
nenhum entregável publicado fica com um ficheiro por confirmar.

## Rollback

- **A base** não recua (ADR-011). A versão anterior da aplicação continua a funcionar: não lê nem
  escreve as colunas novas. As recusas novas da base continuam a valer (publicar com um `NOT_SCANNED`
  da equipa por confirmar falha também na versão anterior).
- **Os privilégios**: o `deploy.sh` corre o `app-privileges.sql` da última migração aplicada
  (`shared/db-scripts`, ADR-023 §2.1).
- **Atenção:** a versão anterior da aplicação deixa o cliente descarregar um `NOT_SCANNED` da equipa
  sem confirmação. Por isso o `deploy.sh` avisa e pede confirmação num rollback para antes desta
  migração ou da 008 (ADR-025 §2.4, `deploy/lib/rollback-guard.sh`).

## Testes

`tests/db/not-scanned-origin.test.ts` (21; 7 do ADR-025): o cliente só descarrega depois da
confirmação; permissão e caixa obrigatória; confirmação por um PRODUCER com o livro de auditoria
(quem, quando); ficheiro não confirmável; publicar e associar recusados; a guarda da base.
`downloads.test.ts` (o cliente recebe `not_confirmed` e, depois de confirmar, `ok`), `schema.test.ts`,
`ops-queries.test.ts` (a consulta nova do `verify.sh`), `tests/tooling/rollback-guard.test.ts`.
