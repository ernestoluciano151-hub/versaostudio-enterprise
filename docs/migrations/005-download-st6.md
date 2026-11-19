# Migração 005 — saldo do livro-razão e libertação administrativa (ST-6.1 a ST-6.3)

**Data:** 2026-11-19 · **Migração:** `prisma/migrations/20261119180000_download_st6`
**Decisões:** [ADR-019](../adr/ADR-019-download-livro-razao-e-csp.md) · [ADR-016](../adr/ADR-016-armazenamento-r2.md) §2.8 ·
[STORAGE-ARCHITECTURE.md §5.8](../STORAGE-ARCHITECTURE.md) · **Plano:** [storage-r2-tasks.md](../roadmap/storage-r2-tasks.md), fase 6

Só acrescenta: o detector de migrações destrutivas (`deploy/lib/migration-guard.sh`) não encontra
nenhuma instrução que apague dados. Corre pelo `deploy.sh`, como as anteriores.

**Pré-condições:** nenhuma. Em produção, a 19/11, havia 0 movimentos, 0 facturas, 0 projectos e 0
entregáveis. O backfill (§4 da migração) só corre se houver movimentos por preencher.

## O que muda

| Onde | O quê |
|---|---|
| `LedgerEntry` | Coluna `projectId` (opcional), FK composta (`organizationId`, `projectId`) → `Project`, `ON DELETE/UPDATE RESTRICT`, índice |
| `ledger_entry_guard()` | Substituída (`CREATE OR REPLACE`). O resto do guarda é o da migração `20261116150000`; acrescenta as regras do projecto (abaixo) |
| `Deliverable` | `releasedAt`, `releasedById` (→ `User`), `releaseReason`; CHECK `Deliverable_release_check` |
| `app_project_balance(text)` | Nova. `RETURNS TABLE(currency, "balanceMinor")`, `STABLE`, `SECURITY INVOKER`, filtrada por `app_current_org()`. `EXECUTE` só para `versaostudio_app` |
| `app-privileges.sql` | `EXECUTE` da função; `Project`: `INSERT`/`UPDATE` por coluna, todas excepto `balanceMinor` e `financialStatus` |

## Regras na base

- **Projecto de um movimento:**
  - com factura (directa, a do pagamento, ou a do pagamento do reembolso): vazio → preenchido com o
    da factura; diferente → `check_violation` «o projecto do movimento tem de ser o da fatura»;
  - sem factura, com projecto explícito e um pagamento: o cliente do projecto tem de ser o do
    pagamento («o projecto do movimento tem de ser do cliente do pagamento»);
  - estorno: herda o do original e tem de ser igual a ele.
- **Saldo:** Σ `DEBIT` − Σ `CREDIT` por moeda (ADR-013 §4.2). Um saldo negativo é crédito a favor do
  cliente e conta como pago.
- **Libertação:** as três colunas preenchidas ou nenhuma; justificação, depois de `btrim`, entre 10 e
  500 caracteres.
- **`Project.balanceMinor`/`financialStatus`:** continuam na tabela, com as CHECK existentes. Só o
  dono do esquema as escreve. A aplicação recebe `42501` (sem privilégio).

## Backfill e o trigger de só acrescentar

O `LedgerEntry_append_only_row` recusa `UPDATE` a todos os papéis. Para preencher `projectId` em
movimentos antigos (só numa base restaurada que os tenha), a migração desliga o trigger, faz um
`UPDATE` que só preenche vazios deriváveis e volta a ligá-lo, **dentro do mesmo bloco `DO`**: se
algo falhar, a transacção reverte e o trigger nunca fica desligado. Nenhum valor existente é
reescrito. O `verify.sh` confirma que nenhum movimento ligado a uma factura de projecto ficou com
outro projecto ou sem ele.

## Testes

- `tests/db/downloads.test.ts`, 24 testes: herança e recusa do projecto, saldo = soma do
  livro-razão, RLS, a app sem escrita nas colunas antigas (`42501`), download da equipa e do
  cliente, multimoeda, proforma não conta, limite com corrida, libertação e revogação.
- Mutação: 10 alterações às regras, 10 apanhadas.
- `tests/db/schema.test.ts`: a migração aplica-se do zero; a app executa só as 8 funções previstas.
- `tests/db/invariants.test.ts`: o teste «projecto PAGO só com saldo zero» insere agora como dono do
  esquema, porque a app já não escreve `financialStatus`. A CHECK continua testada.

## Reverter

Não há reversão automática. Se for preciso, uma migração nova (aditiva quando possível):
`GRANT UPDATE ("balanceMinor", "financialStatus")` devolve a escrita; a coluna `projectId` e a
função podem ficar sem efeito nos dados. Apagar colunas é destrutivo e exige autorização.
