# Migração 007 — verificação de cada ficheiro: SHA-256 no servidor e antivírus (ST-8.5, ST-8.6)

**Data:** 2026-11-20 · **Migração:** `prisma/migrations/20261121090000_seguranca_st8`
**Decisões:** [ADR-022](../adr/ADR-022-verificacao-de-ficheiros-clamav.md) · **Proposta aprovada:**
[storage-fase-8-proposta.md](../roadmap/storage-fase-8-proposta.md) (D1–D6) ·
**Plano:** [storage-r2-tasks.md](../roadmap/storage-r2-tasks.md), fase 8

Só acrescenta. O detector de migrações destrutivas (`deploy/lib/migration-guard.sh`) não encontra
nenhuma instrução que apague dados (verificado a 20/11). Corre pelo `deploy.sh`, como as anteriores.

**Pré-condições, verificadas em produção a 20/11 (só leitura):** 0 ficheiros, 0 entregáveis, 1
organização, sem o papel `versaostudio_scanner`; última migração aplicada
`20261120090000_biblioteca_st7`.

**Antes do deploy, no servidor (o responsável):** `sudo deploy/setup-secrets.sh install` cria
`pg_scanner_password` e `database_url_scanner` (root:deploy 440), sem tocar nos existentes. Sem eles
o `deploy.sh` pára antes de construir.

## O que muda

| Onde | O quê |
|---|---|
| Enum novo | `FileScanStatus`: `PENDING`, `CLEAN`, `BLOCKED`, `CHECKSUM_MISMATCH`, `NOT_SCANNED`, `ERROR` |
| `FileAction` | `SCAN_CLEAN`, `SCAN_BLOCKED`, `SCAN_CHECKSUM_MISMATCH`, `SCAN_SKIPPED`, `SCAN_ERROR`, `SCAN_REQUESTED` (só acrescentar) |
| `FileObject` | `scanStatus` (`PENDING` por omissão), `scanAttempts` (0), `scanStartedAt`, `scannedAt`, `scanResult`, `sha256VerifiedAt`; índice `(scanStatus, completedAt)` |
| CHECK | `FileObject_scan_result` (até 200 caracteres; sem `http(s)://` nem `x-amz-`), `FileObject_scan_attempts` (0–10), `FileObject_scan_state` (fora de `PENDING` exige `scannedAt` e `COMPLETED`; `CLEAN`/`NOT_SCANNED` exigem `sha256VerifiedAt`; `BLOCKED` exige `deletedAt`) |
| Trigger `file_object_scan_guard` | BEFORE INSERT OR UPDATE: um `INSERT` nasce `PENDING` e sem resultado; `PENDING` sai uma vez; `ERROR` → `PENDING` só limpo; fora de `PENDING` as colunas da verificação não mudam; `deletedAt` não volta a nulo com `BLOCKED` ou `CHECKSUM_MISMATCH` |
| Triggers dos entregáveis | `deliverable_publish_scan_check` (publicar) e `file_object_deliverable_scan_check` (associar): `file_not_verified` se o ficheiro não for `CLEAN` nem `NOT_SCANNED` |
| Papel novo | `versaostudio_scanner` `NOLOGIN` (o login é dado pelo `deploy/postgres/scanner-login.sh`), `CONNECT` e `USAGE` no esquema, nenhum privilégio em tabelas |
| Funções novas | `scanner_claim()`, `scanner_record(...)`, `scanner_fail(...)` (`EXECUTE` só para o verificador), `scan_log(...)` (interna), `app_request_rescan(text)` (`EXECUTE` para a app) — todas `SECURITY DEFINER`, `search_path` fixo |
| Privilégios | `versaostudio_app` perde o `UPDATE` de tabela em `FileObject` e recebe `UPDATE` por coluna em todas menos as seis da verificação (repetido em `deploy/postgres/app-privileges.sql`) |

## Dados existentes

As linhas existentes recebem `scanStatus = PENDING` (o valor por omissão): depois do deploy, o
verificador trata-as. Em produção há 0 ficheiros.

## Ordem no deploy

1. `deploy.sh` confirma os segredos novos (pára antes de construir se faltarem).
2. Cópia de segurança → migração → `app-privileges.sql` → `scanner-login.sh` (login do papel).
3. App nova saudável → `clamav` (o primeiro arranque descarrega ~230 MB de assinaturas) →
   `file-scanner`.
4. **O deploy que traz este `deploy.sh` corre ainda o anterior** (aviso no fim do próprio
   `deploy.sh`): o segundo deploy da mesma versão faz os passos 2 e 3 novos. Entre os dois, os
   ficheiros novos ficam `PENDING` e ninguém os descarrega (D3).

## Rollback

- **A aplicação** volta à versão anterior pelo `deploy.sh <tag anterior>`. A versão anterior não lê
  as colunas novas; o `INSERT` dela continua a funcionar (os valores por omissão satisfazem o
  trigger). Os contentores `clamav` e `file-scanner` ficam a correr como estavam (o `deploy.sh` não
  os toca quando a versão instalada não os define), sem efeito na app anterior.
- **Os privilégios e o login do verificador** (ADR-023 §2.1, 20/11): o `deploy.sh` usa os scripts
  da base da última migração aplicada (cópia em `shared/db-scripts`), não os da versão anterior; a
  app continua sem `UPDATE` nas colunas da verificação. Teste: `tests/db/rollback-privileges.test.ts`.
  **Atenção:** a versão anterior não verifica o estado no download (D3 não vale durante um rollback
  para antes da fase 8).
- **A migração não se reverte** (só avança, ADR-011). Desfazê-la à mão exigiria apagar colunas e
  um papel: só com autorização expressa, nunca automático.

## Testes

`tests/db/scan-model.test.ts` (modelo, privilégios, transições, fila), `tests/db/scanner.test.ts`
(clamd real no CI), `tests/db/downloads.test.ts` (fase 8), `tests/db/abuse.test.ts`,
`tests/db/no-secrets.test.ts`, `tests/db/file-scanner-process.test.ts`,
`tests/db/ops-queries.test.ts` e `tests/db/schema.test.ts`. Resultados em
[QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md).
