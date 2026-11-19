-- Armazenamento R2, fase 6 (ST-6.1 a ST-6.3; ADR-016 §2.8; ADR-019; STORAGE-ARCHITECTURE.md §5.5;
-- docs/migrations/005-download-st6.md). Só acrescenta: nenhuma instrução apaga dados.
--
-- O saldo de um projecto passa a ser calculado do livro-razão (ST-0.3): cada movimento sabe o seu
-- projecto (herdado da factura pelo trigger) e app_project_balance soma débitos − créditos por
-- moeda. Project.balanceMinor e Project.financialStatus deixam de ser fonte: ficam na tabela, mas a
-- aplicação perde o direito de os escrever (deploy/postgres/app-privileges.sql, por coluna).
-- Libertação administrativa de um entregável (ST-6.3): três colunas e uma CHECK.

-- ============================================================================================
-- 1. Gerado pelo Prisma (prisma migrate diff --from-schema <anterior> --to-schema)
-- ============================================================================================
ALTER TABLE "LedgerEntry" ADD COLUMN     "projectId" TEXT;

ALTER TABLE "Deliverable" ADD COLUMN     "releaseReason" TEXT,
ADD COLUMN     "releasedAt" TIMESTAMPTZ(3),
ADD COLUMN     "releasedById" TEXT;

CREATE INDEX "LedgerEntry_organizationId_projectId_idx" ON "LedgerEntry"("organizationId", "projectId");

ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_organizationId_projectId_fkey" FOREIGN KEY ("organizationId", "projectId") REFERENCES "Project"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_releasedById_fkey" FOREIGN KEY ("releasedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ============================================================================================
-- 2. Libertação administrativa: tudo ou nada, com justificação de 10 a 500 caracteres
-- ============================================================================================
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_release_check" CHECK (
  ("releasedAt" IS NULL AND "releasedById" IS NULL AND "releaseReason" IS NULL)
  OR ("releasedAt" IS NOT NULL AND "releasedById" IS NOT NULL AND char_length(btrim("releaseReason")) BETWEEN 10 AND 500)
);

-- ============================================================================================
-- 3. Projecto do movimento, imposto no INSERT (o livro-razão é só de acrescentar)
-- ============================================================================================
-- Regras novas (o resto do guarda é o da migração 20261116150000, sem alterações):
--   - com factura (directa, ou a do pagamento, ou a do pagamento do reembolso): o projecto é o da
--     factura. Vazio → preenchido; diferente → recusado;
--   - sem factura e com projecto explícito: o cliente do projecto tem de ser o do pagamento (um
--     pagamento sem cliente não se liga a projecto nenhum);
--   - estorno: o mesmo projecto do original (preenchido se vier vazio).
CREATE OR REPLACE FUNCTION "ledger_entry_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  orig "LedgerEntry"%ROWTYPE;
  doc_currency text;
  doc_status "InvoiceStatus";
  via_invoice text;      -- factura que decide o projecto (directa ou pelo pagamento)
  via_payment text;      -- pagamento que decide o cliente (directo ou pelo reembolso)
  doc_project text;
  payment_client text;
  project_client text;
BEGIN
  IF NEW."reversalOfId" IS NOT NULL AND NEW."projectId" IS NULL THEN
    SELECT "projectId" INTO NEW."projectId" FROM "LedgerEntry" WHERE id = NEW."reversalOfId" AND "organizationId" = NEW."organizationId";
  END IF;

  IF NEW."invoiceId" IS NOT NULL THEN
    SELECT "currency", "status" INTO doc_currency, doc_status FROM "Invoice"
     WHERE id = NEW."invoiceId" AND "organizationId" = NEW."organizationId";
    IF doc_status = 'DRAFT' THEN
      RAISE EXCEPTION 'não há movimentos contra uma fatura em rascunho' USING ERRCODE = 'check_violation';
    END IF;
    IF doc_currency <> NEW."currency" THEN
      RAISE EXCEPTION 'moeda do movimento (%) diferente da fatura (%)', NEW."currency", doc_currency USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."paymentId" IS NOT NULL THEN
    SELECT "currency" INTO doc_currency FROM "Payment" WHERE id = NEW."paymentId" AND "organizationId" = NEW."organizationId";
    IF doc_currency <> NEW."currency" THEN
      RAISE EXCEPTION 'moeda do movimento (%) diferente do pagamento (%)', NEW."currency", doc_currency USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."refundId" IS NOT NULL THEN
    SELECT "currency" INTO doc_currency FROM "Refund" WHERE id = NEW."refundId" AND "organizationId" = NEW."organizationId";
    IF doc_currency <> NEW."currency" THEN
      RAISE EXCEPTION 'moeda do movimento (%) diferente do reembolso (%)', NEW."currency", doc_currency USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Projecto (ST-6.1). Só dentro da organização da linha, como o resto do guarda.
  via_payment := NEW."paymentId";
  IF via_payment IS NULL AND NEW."refundId" IS NOT NULL THEN
    SELECT "paymentId" INTO via_payment FROM "Refund" WHERE id = NEW."refundId" AND "organizationId" = NEW."organizationId";
  END IF;
  via_invoice := NEW."invoiceId";
  IF via_invoice IS NULL AND via_payment IS NOT NULL THEN
    SELECT "invoiceId" INTO via_invoice FROM "Payment" WHERE id = via_payment AND "organizationId" = NEW."organizationId";
  END IF;
  IF via_invoice IS NOT NULL THEN
    SELECT "projectId" INTO doc_project FROM "Invoice" WHERE id = via_invoice AND "organizationId" = NEW."organizationId";
    IF NEW."projectId" IS NULL THEN
      NEW."projectId" := doc_project;
    ELSIF NEW."projectId" IS DISTINCT FROM doc_project THEN
      RAISE EXCEPTION 'o projecto do movimento tem de ser o da fatura' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."projectId" IS NOT NULL AND via_payment IS NOT NULL THEN
    SELECT "clientId" INTO payment_client FROM "Payment" WHERE id = via_payment AND "organizationId" = NEW."organizationId";
    SELECT "clientId" INTO project_client FROM "Project" WHERE id = NEW."projectId" AND "organizationId" = NEW."organizationId";
    IF payment_client IS NULL OR payment_client IS DISTINCT FROM project_client THEN
      RAISE EXCEPTION 'o projecto do movimento tem de ser do cliente do pagamento' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."reversalOfId" IS NOT NULL THEN
    -- Bloqueia o original: dois estornos simultâneos do mesmo movimento não passam os dois.
    -- Só dentro da mesma organização: um id de outra organização cai na chave estrangeira, sem
    -- revelar se esse movimento existe ou se já foi estornado.
    SELECT * INTO orig FROM "LedgerEntry" WHERE id = NEW."reversalOfId" AND "organizationId" = NEW."organizationId" FOR NO KEY UPDATE;
    IF FOUND THEN
      IF orig."reversalOfId" IS NOT NULL THEN
        RAISE EXCEPTION 'um estorno não se estorna; registe um movimento novo' USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."direction" = orig."direction" OR NEW."amountMinor" <> orig."amountMinor" OR NEW."currency" <> orig."currency"
         OR NEW."invoiceId" IS DISTINCT FROM orig."invoiceId" OR NEW."paymentId" IS DISTINCT FROM orig."paymentId"
         OR NEW."refundId" IS DISTINCT FROM orig."refundId" OR NEW."projectId" IS DISTINCT FROM orig."projectId" THEN
        RAISE EXCEPTION 'o estorno tem de ter o mesmo valor, moeda e ligações do original, em sentido oposto' USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM "LedgerEntry" WHERE "reversalOfId" = orig.id AND "organizationId" = orig."organizationId") THEN
        RAISE EXCEPTION 'o movimento % já foi estornado', orig.id USING ERRCODE = 'unique_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- ============================================================================================
-- 4. Backfill: o projecto dos movimentos já existentes, a partir das facturas
-- ============================================================================================
-- Em produção não há movimentos (0 a 19/11). Para uma base restaurada que os tenha: o trigger
-- append_only recusa UPDATE a todos, por isso é desligado só durante este UPDATE, dentro do mesmo
-- bloco (um só comando: se algo falhar, o trigger nunca fica desligado). Só preenche vazios
-- deriváveis; nada é reescrito. O verify.sh confirma que não ficou nenhum por preencher.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "LedgerEntry" le
      LEFT JOIN "Refund" r ON r.id = le."refundId" AND r."organizationId" = le."organizationId"
      LEFT JOIN "Payment" p ON p.id = COALESCE(le."paymentId", r."paymentId") AND p."organizationId" = le."organizationId"
      JOIN "Invoice" i ON i.id = COALESCE(le."invoiceId", p."invoiceId") AND i."organizationId" = le."organizationId"
     WHERE le."projectId" IS NULL AND i."projectId" IS NOT NULL
  ) THEN
    ALTER TABLE "LedgerEntry" DISABLE TRIGGER "LedgerEntry_append_only_row";
    UPDATE "LedgerEntry" le SET "projectId" = i."projectId"
      FROM "LedgerEntry" src
      LEFT JOIN "Refund" r ON r.id = src."refundId" AND r."organizationId" = src."organizationId"
      LEFT JOIN "Payment" p ON p.id = COALESCE(src."paymentId", r."paymentId") AND p."organizationId" = src."organizationId"
      JOIN "Invoice" i ON i.id = COALESCE(src."invoiceId", p."invoiceId") AND i."organizationId" = src."organizationId"
     WHERE src.id = le.id AND le."projectId" IS NULL AND i."projectId" IS NOT NULL;
    ALTER TABLE "LedgerEntry" ENABLE TRIGGER "LedgerEntry_append_only_row";
  END IF;
END $$;

-- ============================================================================================
-- 5. Saldo do projecto, por moeda: Σ débitos − Σ créditos (ADR-013 §4.2)
-- ============================================================================================
-- SECURITY INVOKER: corre com os direitos e o RLS de quem chama, por isso só vê a organização do
-- contexto (e, sem contexto, nada). Uma moeda sem movimentos não aparece: saldo 0.
CREATE FUNCTION "app_project_balance"(p_project_id text)
  RETURNS TABLE ("currency" text, "balanceMinor" bigint)
  LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
  AS $$
    SELECT le."currency",
           SUM(CASE WHEN le."direction" = 'DEBIT' THEN le."amountMinor" ELSE -le."amountMinor" END)::bigint
      FROM "LedgerEntry" le
     WHERE le."organizationId" = app_current_org() AND le."projectId" = p_project_id
     GROUP BY le."currency"
     ORDER BY le."currency"
  $$;

REVOKE ALL ON FUNCTION "app_project_balance"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app_project_balance"(text) TO versaostudio_app;
