# Migração 006 — biblioteca de ficheiros: versões, eliminação em dois passos e categorias (ST-7.1 a ST-7.3)

**Data:** 2026-11-20 · **Migração:** `prisma/migrations/20261120090000_biblioteca_st7`
**Decisões:** [ADR-021](../adr/ADR-021-biblioteca-versoes-e-eliminacao-definitiva.md) ·
[ADR-016](../adr/ADR-016-armazenamento-r2.md) · **Proposta aprovada:** [storage-fase-7-proposta.md](../roadmap/storage-fase-7-proposta.md) (D1–D5) ·
**Plano:** [storage-r2-tasks.md](../roadmap/storage-r2-tasks.md), fase 7

Só acrescenta. O detector de migrações destrutivas (`deploy/lib/migration-guard.sh`) não encontra
nenhuma instrução que apague dados. Corre pelo `deploy.sh`, como as anteriores.

**Pré-condições, verificadas em produção a 20/11 (só leitura):** 0 ficheiros, 0 categorias, 1
organização. Nenhuma linha existente viola as CHECK novas. A migração cria as 11 categorias
iniciais da organização existente.

## O que muda

| Onde | O quê |
|---|---|
| `FileObject` | `versionOfId` (opcional; FK composta → `FileObject`, `RESTRICT`), `purgeRequestedAt`; único (`organizationId`, `versionOfId`, `version`); índices `(organizationId, kind, uploadedAt)` e trigram em `fileName` |
| `FileAction` | `RENAMED`, `MOVED`, `CATEGORY_CHANGED`, `VERSION_ADDED`, `RESTORED`, `PURGE_REQUESTED`, `PURGED` (só acrescentar) |
| CHECK | `FileObject_version_chain`, `FileObject_file_name`, `FileObject_deletion_steps` |
| `file_object_guard()` | Substituída (`CREATE OR REPLACE`); mantém as regras da migração 003 e acrescenta as de baixo |
| Triggers novos | `FileObject_version_check` (BEFORE INSERT), `FileObject_group_project` (constraint, `DEFERRABLE INITIALLY DEFERRED`), `Organization_file_categories` (AFTER INSERT) |
| Funções novas | `file_categories_defaults(text)` e `file_categories_for_new_organization()`, `SECURITY DEFINER`, sem `EXECUTE` para ninguém |
| Privilégios | `versaostudio_app` perde `DELETE` e `TRUNCATE` em `FileObject` e `FileCategory` (repetido em `deploy/postgres/app-privileges.sql`) |

## Regras na base

- **Versões:** a primeira tem `versionOfId` nulo e `version` 1; as seguintes apontam para a primeira
  (nunca para outra versão nem para si) e têm `version` > 1, único no grupo. A versão e o grupo não
  mudam. Uma versão nova nasce no projecto e no cliente da primeira; no fim de cada transacção,
  todas as versões de um grupo estão no mesmo projecto (por isso mover muda o grupo inteiro).
- **Nome:** 1 a 255 caracteres, sem `/`, `\` nem caracteres de controlo. É só metadado: a chave no
  R2 não muda.
- **Eliminação em passos:** `purgeAt` e `purgeRequestedAt` só com `deletedAt`; `purgedAt` só com
  `purgeRequestedAt`. Depois de `purgeRequestedAt`, nem ele, nem `deletedAt`, nem `purgeAt` mudam: o
  ficheiro já não se restaura (`file_object_purge_requested`). `purgedAt` nunca volta a nulo.
- **Quota:** sem mudança no trigger da migração 004. Os eliminados logicamente continuam a contar;
  só `purgedAt` liberta. Mover passa o consumo de um projecto para o outro e falha (23514, com o
  DETAIL em JSON) se o destino ficar acima da quota.
- **Categorias:** cada organização, existente ou nova, recebe as 11 iniciais (D5): 4K, 6K, 8K,
  ProRes, RAW, MP4, Verticais, WAV, Podcasts, Documentos, Arquivo. Repetir não duplica
  (`ON CONFLICT DO NOTHING`).

## Testes

- `tests/db/library-model.test.ts`, 18 testes: as regras de cima, uma a uma, pelo papel da
  aplicação (e o caminho do dono do esquema onde a FK é a última barreira).
- `tests/db/library.test.ts`, 19 testes: os casos de uso com os stores reais e o S3 local.
- `tests/db/uploads.test.ts`, +2: nova versão pelo envio da fase 5.
- Ajustados (sem retirar nenhum): `files-model.test.ts`, `storage-quotas.test.ts` e
  `schema.test.ts` passam pelo passo `purgeRequestedAt`, esperam `42501` ao apagar categorias, e
  incluem a migração e o trigger diferido novos.
- Mutação: 11 alterações às regras, 11 apanhadas; uma sobreviveu na primeira ronda (a data em `due()`, protegida em dobro) e ganhou um teste próprio (ver QUALITY-ASSURANCE.md, fase 7).

## Reverter

Não há reversão automática. As colunas são opcionais e os triggers só impõem regras às linhas
novas; uma migração nova pode desligar um trigger (`DROP TRIGGER` não apaga dados). Devolver o
`DELETE` à aplicação ou apagar colunas exige autorização expressa.
