# Migração 004 — quotas e consumo (ST-4.1 a ST-4.4)

**Data:** 2026-11-19 · **Migração:** `prisma/migrations/20261119120000_quotas_st4`
**Decisões:** [ADR-016](../adr/ADR-016-armazenamento-r2.md) §2.7 · [STORAGE-ARCHITECTURE.md §6](../STORAGE-ARCHITECTURE.md) ·
**Plano:** [storage-r2-tasks.md](../roadmap/storage-r2-tasks.md), fase 4 · **Valores:** ST-0.4, aprovados pelo responsável a 19/11

Só acrescenta: o detector de migrações destrutivas (`deploy/lib/migration-guard.sh`) não encontra
nenhuma instrução que apague dados. Corre pelo `deploy.sh`, como as anteriores. Não tem
pré-condições: cria a política das organizações existentes e calcula o consumo a partir dos
ficheiros que houver (0 em produção a 19/11; o cálculo está certo com qualquer número).

## O que muda

| Onde | O quê |
|---|---|
| `StoragePolicy` (nova) | Uma por organização (`organizationId` é a chave), criada por trigger com a organização. Valores da ST-0.4: 5 GB por ficheiro, 20 GB por projecto, cliente e organização sem limite, aviso aos 8 GB, 15 tipos, parte de 8 MiB, multipart a partir de 32 MiB. `updatedById` → `User` |
| `StorageUsage` (nova) | Consumo por âmbito (`ORGANIZATION`, `CLIENT`, `PROJECT`): `usedBytes`, `reservedBytes`, `fileCount`. Uma linha por organização + âmbito + id |
| `StorageReconciliation` (nova) | Resultado de cada reconciliação: contagens e até 20 exemplos por tipo (ids e chaves opacas). Só de acrescentar |
| `FileObject` | Trigger `FileObject_storage_usage` (depois de INSERT, UPDATE e DELETE) e `FileObject_no_truncate`. CHECK `sizeBytes > 0` |
| Funções | `app_storage_usage_drift()` (diferenças entre contadores e ficheiros, na organização do contexto) e `app_storage_organizations()` (ids das organizações, para a tarefa diária) |

## Regras na base

- **O que um ficheiro ocupa:**
  - `PENDING` e `UPLOADING` reservam o tamanho declarado;
  - `COMPLETED` passa-o a uso;
  - `ABORTED` e `FAILED` não ocupam;
  - `purgedAt` (objecto apagado do R2) deixa de ocupar;
  - a eliminação lógica (`deletedAt`) continua a ocupar, porque o objecto ainda está no R2.
- **Reserva no início:** o INSERT do ficheiro `PENDING` soma a reserva ao projecto, ao cliente e à
  organização, por esta ordem. O próprio `UPDATE` de cada linha de `StorageUsage` bloqueia-a até ao
  fim da transacção, por isso dois uploads em simultâneo esperam um pelo outro e o segundo vê o
  primeiro. Se a ocupação ficar acima da quota, a transacção inteira falha.
- **Quando se confirma a quota:** só quando a ocupação do âmbito sobe. Concluir (reserva → uso),
  cancelar, eliminar ou baixar a quota nunca falham por causa dela. Uma quota baixada abaixo da
  ocupação não apaga nada: recusa os envios seguintes.
- **Tamanho máximo por ficheiro:** confirmado no INSERT. Sem política, a organização não recebe
  ficheiros (falha fechada).
- **Mover entre projectos ou clientes** (UPDATE de `projectId`/`clientId`): a ocupação passa do
  âmbito antigo para o novo na mesma transacção; o destino confirma a quota. Os dois âmbitos são
  bloqueados pela ordem do id, para que dois movimentos cruzados não se bloqueiem um ao outro.
- **Erros:** SQLSTATE `23514`, constraint `storage_quota_exceeded` ou `storage_file_too_large`, e um
  DETAIL em JSON com `reason`, âmbito, id, limite e bytes pedidos. A aplicação traduz em
  `StorageLimitError` (`storageLimitError()` em `src/infra/storage/storage-admin-store.ts`).
- **Política:** os tipos têm de ser um subconjunto não vazio dos 15 aprovados, sem nulos. Tamanho
  máximo de 1 byte a 5 GB; quotas e aviso positivos; parte de 8 a 64 MiB; multipart de 8 MiB a 5 GiB.
- **Privilégios (papel da aplicação):**
  - `StorageUsage`: só leitura; os contadores só mudam pelo trigger;
  - `StoragePolicy`: leitura e alteração, sem criar nem apagar;
  - `StorageReconciliation`: só acrescentar.

  RLS forçada nas três tabelas (58 no total). `TRUNCATE` de `FileObject` é recusado, porque saltaria
  o trigger.

## Diferenças em relação à arquitectura (§6)

| Arquitectura | Implementado | Porquê |
|---|---|---|
| «Uma transacção que bloqueia as linhas de `StorageUsage`» no caso de uso | O trigger de `FileObject` faz-o, na transacção de cada alteração | Nenhum caminho da aplicação (upload, conclusão, cancelamento, mover, eliminar, restauro) pode esquecer ou contornar o acerto. O teste de mutação prova que, com o trigger, 8 envios de 3 GB para 20 GB dão 6; com uma versão sem bloqueio, passam os 8 |
| Erro identificado pelo nome da constraint | `reason` no DETAIL em JSON | O adaptador do Prisma 7 passa o código e o DETAIL, mas não o nome da constraint |
| Abandono liberta a reserva | O abandono é **detectado** (reconciliação: `PENDING`/`UPLOADING` há mais de 24 h); a reserva sai quando o ficheiro passa a `ABORTED` ou `FAILED` | Quem aborta o multipart no R2 e marca o ficheiro é a tarefa de retenção (ST-8.3); até lá, a reserva fica visível no painel |
| Aviso dos 8 GB no painel | O painel compara a ocupação **desta organização** com o aviso; o total da conta (todas as organizações + bucket das cópias) é do `monitor.sh` | O painel corre com a RLS de uma organização e não deve ver as outras |

## Verificação

- `npm run test:db`:
  - `storage-quotas.test.ts` (30): política e CHECK; reserva, conclusão, cancelamento, falha, eliminação lógica e definitiva; quotas de projecto, cliente e organização; tamanho máximo; concorrência (8 × 3 GB em 20 GB → 6); movimentos cruzados sem deadlock; movimentos coerentes e recusados no destino cheio; diferenças vazias; app sem escrita nos contadores; RLS; `TRUNCATE`; 2 testes de mutação;
  - `storage-admin.test.ts` (19): painel, papéis sem acesso, alteração auditada, tradução dos erros, reconciliação contra um S3 descartável com divergências provocadas;
  - `schema.test.ts`: `prisma migrate diff` vazio, 65 tabelas, RLS em 58.
- Detector de migrações: nada destrutivo.

## Reverter

Não há migração para trás. Se a aplicação nova falhar, o rollback do `deploy.sh` volta à imagem
anterior; os triggers continuam a manter o consumo, o que é inofensivo para quem não o lê. Retirar
as quotas exigiria uma migração nova (apagar os triggers), com autorização.
