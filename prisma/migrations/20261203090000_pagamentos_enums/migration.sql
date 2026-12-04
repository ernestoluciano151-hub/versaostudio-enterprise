-- Migração 025, parte 1 (ADR-046, pagamentos por referência pelo EasyPay): dois valores novos em enums que já
-- existem. Ficam numa migração só deles porque o Postgres não deixa usar um valor de enum na mesma transacção em
-- que é criado, e a parte 2 usa os dois em regras e índices.
-- Só acrescenta. Um valor de enum não se retira: o rollback está em docs/migrations/025-pedido-pagamento.md.

-- O EasyPay do Banco BCS corre sobre o gateway AppyPay.
ALTER TYPE "PaymentProvider" ADD VALUE 'APPYPAY';

-- Débito de um pedido de pagamento no livro-razão.
ALTER TYPE "LedgerEntryType" ADD VALUE 'PAYMENT_REQUESTED';
