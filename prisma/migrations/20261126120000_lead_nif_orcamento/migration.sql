-- Migração 014 (ADR-036 D5, 26/11): o pedido de orçamento da Página Inicial passa a pedir o NIF e uma faixa de
-- orçamento em Kz, os dois opcionais.
--   1. Duas colunas no Lead, sem valor por omissão (as linhas que já existem ficam a NULL)
--   2. Regras (CHECK): o NIF no formato angolano, já normalizado; a faixa só com as chaves de BUDGET_RANGES
-- Só acrescenta. A versão anterior da aplicação continua a ler e a escrever (não conhece as colunas).
-- Numeração provisória: o ramo feature/paineis-equipa usa 011 a 013; renumerar na fusão se for preciso.
-- Os privilégios do papel da aplicação no Lead são por tabela, por isso cobrem as colunas novas.

-- ============================================================================================
-- 1. Colunas
-- ============================================================================================
ALTER TABLE "Lead" ADD COLUMN "taxId" TEXT;
ALTER TABLE "Lead" ADD COLUMN "budgetRange" TEXT;

-- ============================================================================================
-- 2. Regras
-- ============================================================================================
-- 10 dígitos (empresa) ou 9 dígitos, 2 letras e 3 dígitos (bilhete de identidade). Sem espaços nem pontos:
-- a aplicação normaliza antes de gravar (normalizeTaxId).
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_taxId_format"
  CHECK ("taxId" IS NULL OR "taxId" ~ '^([0-9]{10}|[0-9]{9}[A-Z]{2}[0-9]{3})$');

-- As mesmas chaves de BUDGET_RANGES (src/domain/content/quote.ts). Uma faixa nova exige outra migração.
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_budgetRange_known"
  CHECK ("budgetRange" IS NULL OR "budgetRange" IN ('ate-5m', '5m-15m', '15m-35m', 'acima-35m', 'a-definir'));
