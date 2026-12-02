# Migração 020 — NIF e faixa de orçamento no pedido de orçamento

**Data:** 2026-11-26 · **Migração:** `prisma/migrations/20261126120000_lead_nif_orcamento`
**Decisão:** [ADR-042](../adr/ADR-042-portal-do-cliente.md) D5 (aprovada a 26/11)

Só acrescenta: duas colunas do `Lead` que aceitam nulo e duas CHECK. Não apaga nem reescreve dados.
Corre pelo `deploy.sh`, como as anteriores.

**Numeração.** Era a 014 no ramo do portal; passou a 020 a 01/12 ([índice](README.md)). O SQL não muda e cita o
número antigo. O ramo `feature/paineis-equipa` usa as migrações 011 a 013 (25 e 26/11). Esta
tem um carimbo posterior (`20261126120000`) para correr depois delas quando os dois ramos se juntarem.
Se a ordem mudar, renumera-se o documento, não o SQL.

## O que muda

| Onde | O quê |
|---|---|
| `Lead.taxId` | NIF indicado no site, já normalizado (sem espaços, pontos nem hífenes, em maiúsculas) |
| `Lead.budgetRange` | Chave da faixa escolhida (`BUDGET_RANGES` em `src/domain/content/quote.ts`), nunca um montante |
| CHECK `Lead_taxId_format` | 10 dígitos (empresa) ou 9 dígitos, 2 letras e 3 dígitos (bilhete de identidade) |
| CHECK `Lead_budgetRange_known` | Só as cinco chaves: `ate-5m`, `5m-15m`, `15m-35m`, `acima-35m`, `a-definir` |
| Privilégios da app | Nenhuma mudança: os do `Lead` são por tabela e cobrem as colunas novas |

A faixa não é um preço: os montantes continuam a ser calculados no servidor a partir da `PriceList`
(CLAUDE.md regra 2). Por isso é texto com uma CHECK, não `BigInt`. Uma faixa nova exige outra migração
(a CHECK e a lista em `quote.ts` andam juntas; `tests/domain/leads.test.ts` compara-as).

O `AuditLog` do `lead.create` passa a levar a faixa (`after.budget`), que não é um dado pessoal. O NIF
fica só no `Lead`, como o nome e os contactos, para poder ser apagado a pedido.

## Dados existentes

As linhas que existem ficam com as duas colunas a `NULL`, o que as CHECK aceitam.

## Rollback

- **A base** não recua (ADR-011). A versão anterior da aplicação continua a funcionar: não lê nem
  escreve as colunas novas.
- **A aplicação** volta à imagem anterior sem passos extra.

## Testes

- `tests/domain/leads.test.ts`: formato do NIF, faixas, campos opcionais, a CHECK com as mesmas chaves.
- `tests/db/leads.test.ts`: o lead grava o NIF e a faixa; a base recusa um NIF fora do formato e uma
  faixa desconhecida, sem deixar lead nem `AuditLog`; o `AuditLog` não leva o NIF.
