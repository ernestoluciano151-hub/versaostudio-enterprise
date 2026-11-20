# Migração 008 — ficheiros «não analisados» conforme quem os enviou, e libertação pelo OWNER

**Data:** 2026-11-20 · **Migração:** `prisma/migrations/20261122090000_nao_analisado_origem`
**Decisão:** [ADR-024](../adr/ADR-024-nao-analisado-por-origem.md) (decisão do responsável de 20/11)

Só acrescenta: três colunas que aceitam nulo e uma com valor por omissão, um valor de enum, uma FK,
uma CHECK e um trigger. Não apaga nem reescreve dados. Corre pelo `deploy.sh`, como as anteriores.

**Pré-condições (produção, 20/11):** 0 ficheiros; última migração aplicada
`20261121090000_seguranca_st8`.

## O que muda

| Onde | O quê |
|---|---|
| `FileAction` | `SCAN_RELEASED` (só acrescentar) |
| `FileObject` | `uploadedByClient` (`false` por omissão), `scanReleasedAt`, `scanReleasedById` (FK `User`, `RESTRICT`), `scanReleaseReason` |
| CHECK `file_object_scan_release` | A libertação vai inteira (as três colunas ou nenhuma) e só num `NOT_SCANNED` com `uploadedByClient`; justificação de 10 a 500 caracteres |
| Trigger `file_object_origin_guard` | BEFORE INSERT OR UPDATE, `SECURITY DEFINER`, `search_path` fixo. `INSERT`: calcula `uploadedByClient` (quem envia não é membro activo da equipa da organização, ou não é conhecido), ignorando o valor enviado; nasce sem libertação. `UPDATE`: `uploadedByClient` não muda; a libertação passa de nada a tudo uma vez, num ficheiro activo, por um OWNER activo da organização, com o «quando» da base (`now()`); depois não muda nem se retira |
| Privilégios da app | `UPDATE` coluna a coluna, agora também sem `uploadedByClient` (repetido em `deploy/postgres/app-privileges.sql`) |

## Dados existentes

As linhas que existem ficam `uploadedByClient = false` e sem libertação: até hoje os clientes não
enviam ficheiros (`file:upload` não está dado a `CLIENT`). Em produção há 0 ficheiros.

## Rollback

- **A base** não recua (as migrações só avançam, ADR-011). A versão anterior da aplicação continua
  a funcionar: não lê nem escreve as colunas novas, e o trigger calcula a origem sozinho.
- **Os privilégios**: o `deploy.sh` corre o `app-privileges.sql` da última migração aplicada (cópia
  em `shared/db-scripts`, ADR-023 §2.1), que mantém a app sem `UPDATE` em `uploadedByClient`.
- **Atenção:** a versão anterior da aplicação não aplica a regra do download (descarrega um
  `NOT_SCANNED` de um cliente como antes). Hoje os clientes não enviam, por isso não há nenhum.

## Testes

`tests/db/not-scanned-origin.test.ts` (14): origem decidida pela base (membro, cliente, desconhecido,
membro desactivado, valor da app ignorado, imutável); os três casos da decisão pelos casos de uso;
a guarda da base (ADMIN pela app, ficheiro da equipa, justificação curta, «quando» da base, não muda
nem se retira, não nasce libertado). `schema.test.ts` (sem diferenças entre o schema e a base),
`ops-queries.test.ts` (as consultas novas do `verify.sh`).
