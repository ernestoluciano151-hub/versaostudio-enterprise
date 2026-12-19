-- Migração 032, parte 1 (ADR-049, pagamento em cash e por TPA): um valor novo num enum que já existe. Fica numa
-- migração só dele porque o Postgres não deixa usar um valor de enum na mesma transacção em que é criado, e a parte 2
-- usa-o no guarda.
-- Só acrescenta. Um valor de enum não se retira: o rollback está em docs/migrations/032-pagamento-cash-tpa.md.

-- O TPA do estúdio (terminal de pagamento automático, cartão Multicaixa).
ALTER TYPE "PaymentProvider" ADD VALUE 'POS_TERMINAL';
