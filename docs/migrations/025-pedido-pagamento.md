# Migração 025: pedido de pagamento (pagamentos por referência pelo EasyPay)

`prisma/migrations/20261203090000_pagamentos_enums` e `prisma/migrations/20261203091000_pedido_pagamento`
([ADR-046](../adr/ADR-046-pagamentos-por-referencia-easypay.md), Fase A).

São duas pastas porque o Postgres não deixa usar um valor de enum na transacção em que é criado. A primeira cria
os dois valores; a segunda usa-os em regras e índices. Correm seguidas, por esta ordem.

## O que faz

**Parte 1 (`pagamentos_enums`)**

- `PaymentProvider` ganha `APPYPAY` (o EasyPay do Banco BCS corre sobre o gateway AppyPay).
- `LedgerEntryType` ganha `PAYMENT_REQUESTED` (o débito de um pedido de pagamento).

**Parte 2 (`pedido_pagamento`)**

- **Tabela `PaymentRequest`**, com RLS por organização: cliente, projecto opcional, descrição, montante, moeda, hash
  do código do link, estado (`OPEN`, `PAID`, `CANCELLED`), quem criou e quem cancelou.
- **Guarda `payment_request_guard`:** cria e cancela quem tem `payment:request`, em nome do utilizador da sessão; o
  pedido nasce por pagar; o projecto tem de ser do cliente; depois de criado só muda de estado, uma vez; «pago» só
  com um pagamento confirmado do próprio pedido; a base escreve as datas.
- **`Payment`** ganha `merchantRef` (único, 15 letras maiúsculas e algarismos, obrigatório no `APPYPAY`) e
  `paymentRequestId`. Um só pagamento em curso por pedido (`Payment_one_open_per_request`). O guarda
  `payment_request_link_guard` exige o cliente, o montante e a moeda do pedido, sem factura, e não deixa mudar o
  identificador nem o pedido.
- **`LedgerEntry`** ganha `paymentRequestId`. O guarda `ledger_entry_guard` mantém as regras anteriores e passa a
  herdar o pedido do pagamento e o projecto do pedido, a exigir a moeda e o montante do pedido e o mesmo pedido no
  estorno. Um só débito por pedido e um só crédito por pagamento de pedido, por índice único.
- **Catálogo das concessões pontuais:** entra `payment:request` (105 permissões, as de `permissions.ts`).
- A aplicação perde `DELETE` e `TRUNCATE` em `PaymentRequest` (também em `deploy/postgres/app-privileges.sql`).

Só acrescenta. Não escreve em nenhum dado e não muda nenhuma linha existente: as colunas novas nascem vazias.

## Antes de correr fora do ambiente local

Avisar o responsável para fazer a cópia de segurança. A migração não é destrutiva, mas mexe no guarda do
livro-razão.

## Depois de aplicar

O `deploy/checks/verify.sh` confere a migração: 86 tabelas com RLS activa e forçada (86/86), 91 políticas de
isolamento, a aplicação sem `DELETE` nem `TRUNCATE` em `PaymentRequest`, as guardas `PaymentRequest_guard` e
`Payment_request_link` activas e os três índices únicos (um pagamento em curso, um débito e um crédito por pedido).
Os testes `tests/db/ops-queries.test.ts` correm estas consultas contra uma base nova.

## Rollback

A versão anterior da aplicação não conhece as colunas nem a tabela e continua a funcionar com elas presentes: o
rollback normal é só voltar à imagem anterior.

Para desfazer também a estrutura, com o dono do esquema e **só se não houver pedidos de pagamento** (se houver,
apagar pedidos é apagar registo financeiro e não se faz sem autorização):

1. Repor `ledger_entry_guard` com o texto da migração `20261119180000_download_st6`.
2. Apagar os índices `LedgerEntry_one_request_debit`, `LedgerEntry_one_request_credit` e
   `Payment_one_open_per_request`, a regra `LedgerEntry_payment_requested_shape`, as regras
   `Payment_merchantRef_format` e `Payment_appypay_has_merchantRef`, o trigger `Payment_request_link` e a função
   `payment_request_link_guard`.
3. Apagar as colunas `LedgerEntry.paymentRequestId`, `Payment.paymentRequestId` e `Payment.merchantRef`, e a tabela
   `PaymentRequest` com a função `payment_request_guard` e o tipo `PaymentRequestStatus`.
4. Repor a regra `Membership_granted_permissions_known` da migração `20261129120000_permissoes_portal`, depois de
   confirmar que nenhuma `Membership` tem `payment:request` concedida.

Os dois valores de enum da parte 1 ficam: o Postgres não retira valores de um enum, e um valor por usar não afecta
nada.
