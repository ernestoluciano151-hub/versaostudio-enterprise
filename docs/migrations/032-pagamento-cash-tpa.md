# Migração 032: pagamento em cash e por TPA num pedido de pagamento

`prisma/migrations/20261217090000_pagamento_tpa_enum` e `prisma/migrations/20261217091000_pagamento_cash_tpa`
([ADR-049](../adr/ADR-049-pagamento-em-cash-e-tpa.md)).

São duas pastas porque o Postgres não deixa usar um valor de enum na transacção em que é criado. Correm seguidas,
por esta ordem.

## O que faz

**Parte 1 (`pagamento_tpa_enum`)**

- `PaymentProvider` ganha `POS_TERMINAL` (o TPA do estúdio).

**Parte 2 (`pagamento_cash_tpa`)**

- **`Payment.confirmedById`** (chave estrangeira para `User`): quem deu o pagamento por recebido ao balcão.
- **Guarda `payment_request_method_guard`** (trigger `Payment_request_method`), só para pagamentos de um pedido:
  - `APPYPAY` nasce `INITIATED`, com o método `MULTICAIXA_REFERENCE`, sem quem confirmou;
  - `CASH` e `POS_TERMINAL` nascem `CAPTURED`, com identificador, sem comissão, por quem tem `payment:override`
    (titular e Financeiro) em nome do utilizador da sessão; `CASH` com o método `CASH` e sem talão; `POS_TERMINAL`
    com o método `CARD_LOCAL` e o talão em `providerRef` (3 a 30 letras maiúsculas, algarismos, «/» ou «-»);
    a base escreve `capturedAt`;
  - nenhum outro fornecedor paga um pedido;
  - depois de criado, o fornecedor, o método, quem confirmou e o talão não mudam;
  - fora de um pedido, nenhum pagamento tem quem o confirmou.

Só acrescenta. A coluna nasce vazia e nenhuma linha muda. Os pagamentos de pedidos que já existem são todos `APPYPAY`
e já estão conformes.

## Antes de correr fora do ambiente local

Avisar o responsável para fazer a cópia de segurança. A migração não é destrutiva, mas acrescenta um guarda à
tabela `Payment`.

## Depois de aplicar

O `deploy/checks/verify.sh` confere as três guardas dos pedidos de pagamento: `PaymentRequest_guard`,
`Payment_request_link` e `Payment_request_method`.

## Rollback

A versão anterior da aplicação não conhece a coluna nem o valor novo e continua a funcionar com eles presentes: o
rollback normal é só voltar à imagem anterior. Os pedidos pagos em cash ou TPA continuam pagos e no livro-razão.

Para desfazer também a estrutura, com o dono do esquema e **só se não houver pagamentos `CASH` nem `POS_TERMINAL`
em pedidos** (se houver, apagá-los é apagar registo financeiro e não se faz sem autorização):

1. Apagar o trigger `Payment_request_method` e a função `payment_request_method_guard`.
2. Apagar a regra `Payment_confirmedById_fkey` e a coluna `Payment.confirmedById`.
3. Tirar a linha `Payment_request_method` do `deploy/checks/verify.sh`.

O valor `POS_TERMINAL` fica: o Postgres não retira valores de um enum, e um valor por usar não afecta nada.
