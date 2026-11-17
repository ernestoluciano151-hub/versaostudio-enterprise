# Migração 003 — ficheiros no R2 (ST-3.1 e ST-3.2)

**Data:** 2026-11-18 · **Migração:** `prisma/migrations/20261118090000_ficheiros_st3`
**Decisões:** [ADR-016](../adr/ADR-016-armazenamento-r2.md) · [STORAGE-ARCHITECTURE.md §4](../STORAGE-ARCHITECTURE.md) ·
**Plano:** [storage-r2-tasks.md](../roadmap/storage-r2-tasks.md), fase 3

Só acrescenta: o detector de migrações destrutivas (`deploy/lib/migration-guard.sh`) não encontra
nenhuma instrução que apague dados. Corre pelo `deploy.sh`, como as anteriores.

## Pré-condição

`FileObject` vazia. `projectId` e `clientId` entram como `NOT NULL` sem valor por omissão, o que só
é possível sem linhas (0 em produção a 2026-11-17). Se houver linhas, a migração pára na primeira
instrução, antes de mudar o que quer que seja, e pede um backfill com autorização.

## O que muda

| Onde | O quê |
|---|---|
| `FileObject` | `projectId` e `clientId` obrigatórios, com FK composta `(organizationId, projectId, clientId)` → `Project`: o cliente do ficheiro é sempre o do projecto. `categoryId` (opcional) → `FileCategory` da mesma organização. `status` (`PENDING`, `UPLOADING`, `COMPLETED`, `ABORTED`, `FAILED`), `multipartUploadId`, `partSizeBytes`, `etag`, `version`, `storageClass`, `completedAt`, `purgeAt`, `purgedAt`. FK `uploadedById` → `User` |
| `FileObject` → `Deliverable` | A FK passa a incluir o projecto `(organizationId, deliverableId, projectId)`: um ficheiro publicado é do projecto do entregável. Deixa de apagar em cascata (`RESTRICT`): apagar um entregável com ficheiros é recusado, em vez de levar os registos e deixar os objectos órfãos no R2 |
| `FileCategory` (nova) | Categorias por organização (`slug` único por organização). RLS forçada, como as outras tabelas com `organizationId`. A gestão é a ST-7.2 |
| `FileAction` | `UPLOAD_STARTED`, `UPLOAD_COMPLETED`, `UPLOAD_ABORTED`, `UPLOAD_REJECTED`, `ACCESS_DENIED` |
| `FileAccessLog` | `reason`: motivo de uma recusa, até 200 caracteres, recusado se contiver `X-Amz-Signature` ou `X-Amz-Credential` |
| Índices | `FileObject`: organização + projecto + data, organização + cliente + data, organização + estado + data (uploads abandonados), organização + categoria, `purgeAt` (retenção) |

## Regras na base (CHECK e trigger)

- **Chave:** `storageKey = 'org/' || organizationId || '/files/' || id`.
- **Conclusão:**
  - `COMPLETED` exige `checksumSha256`, `etag` e `completedAt`;
  - `completedAt` só existe em `COMPLETED`;
  - ETag em hexadecimal minúsculo, sem aspas, com `-N` (1 a 10 000) no multipart.
- **Multipart:**
  - parte de 8 a 64 MiB;
  - um `multipartUploadId` exige `partSizeBytes`.
- **Versão:** `version ≥ 1`.
- **Trigger `FileObject_guard` (antes de cada UPDATE):**
  - transições `PENDING → UPLOADING | COMPLETED | ABORTED | FAILED` e `UPLOADING → COMPLETED | ABORTED | FAILED`; `COMPLETED`, `ABORTED` e `FAILED` são finais;
  - chave, bucket, tamanho, parte, autor e data de início não mudam;
  - o id do multipart define-se uma vez;
  - num ficheiro concluído, o ETag, o SHA-256 e a data de conclusão não mudam;
  - `purgedAt` não se apaga.
- **Projecto e cliente:** trocar o cliente de um projecto com ficheiros é recusado (`ON UPDATE RESTRICT`), e apagar o projecto, o entregável ou a categoria também. Mover entre projectos e clientes fica para um fluxo próprio, que acerta as quotas (ST-4.3).

## Diferenças em relação ao resumo da arquitectura (§4)

| Arquitectura | Implementado | Porquê |
|---|---|---|
| `declaredSizeBytes` | `sizeBytes` | A conclusão só aceita o objecto se o tamanho for igual ao declarado. Duas colunas guardariam sempre o mesmo valor |
| `checksumSha256Declared` | `checksumSha256` (coluna existente, com comentário na base) | Mesmo significado. Mudar o nome obrigaria a apagar e recriar a coluna |
| «disponibilidade» (ST-3.1) | Derivada: `COMPLETED`, sem `deletedAt` e sem `purgedAt` | Uma coluna à parte podia contradizer o estado |
| `category` | `categoryId` → `FileCategory` | As categorias são configuráveis por organização (ST-7.2) |

## Verificação

- `npm run test:db`: `tests/db/files-model.test.ts` (modelo, estados, referências, RLS e teste de
  mutação); `schema.test.ts` (o `prisma migrate diff` entre a base migrada e o schema está vazio;
  62 tabelas; RLS em 55); `restore.test.ts` (um ficheiro concluído vem com a cópia e o trigger
  continua a recusar).
- `bash deploy/checks/migration-guard-test.sh` e o detector sobre esta migração: nada destrutivo.

## Reverter

Não há migração para trás. As colunas e a tabela novas podem ficar sem uso. Se a aplicação nova
falhar, o rollback do `deploy.sh` volta à imagem anterior, que ignora as colunas novas. O antigo
`FileObject` não tinha leitores nem escritores.
