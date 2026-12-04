-- Migração 027 (ADR-046, Fase A, etapa 9): a comissão do gateway e o comprovativo ao cliente.
--   1. A comissão de cada pagamento confirmado entra no livro-razão (ADR-046 §5) como FEE_CHARGED, ligada ao
--      pagamento e ao pedido, nunca a um projecto: é um custo da empresa, não uma dívida do cliente, e o saldo do
--      projecto decide o download (app_project_balance soma tudo o que tem o projecto). Uma por pagamento, com o
--      valor guardado em Payment.feeMinor.
--   2. Uma consulta sem contexto de organização para a tarefa periódica encontrar os e-mails por enviar da fila
--      NotificationEvent (o comprovativo de pagamento, D6).
-- Só acrescenta: não cria tabelas nem colunas e não muda nenhuma linha. Nenhuma linha FEE_CHARGED existe hoje
-- (nada na aplicação a escrevia), por isso a regra nova valida sem tocar em dados.

-- ============================================================================================
-- 1. Livro-razão: a comissão
-- ============================================================================================
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_fee_shape" CHECK (
  "entryType" <> 'FEE_CHARGED'
  OR ("paymentId" IS NOT NULL AND "projectId" IS NULL AND "invoiceId" IS NULL AND "refundId" IS NULL
      AND "reversalOfId" IS NULL AND "direction" = 'DEBIT')
);
-- Uma comissão por pagamento: repetir o lançamento falha em vez de duplicar.
CREATE UNIQUE INDEX "LedgerEntry_one_fee_per_payment" ON "LedgerEntry"("paymentId") WHERE "entryType" = 'FEE_CHARGED';

-- Regras novas no guarda (o resto é o da migração 025, sem alterações):
--   - a comissão e o estorno de uma comissão nunca herdam o projecto (nem do pedido, nem da factura) e são
--     recusados com projecto;
--   - a comissão tem o valor de Payment.feeMinor.
CREATE OR REPLACE FUNCTION "ledger_entry_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  orig "LedgerEntry"%ROWTYPE;
  req "PaymentRequest"%ROWTYPE;
  doc_currency text;
  doc_status "InvoiceStatus";
  via_invoice text;      -- factura que decide o projecto (directa ou pelo pagamento)
  via_payment text;      -- pagamento que decide o cliente (directo ou pelo reembolso)
  via_request text;      -- pedido de pagamento (directo ou pelo pagamento)
  doc_project text;
  payment_client text;
  project_client text;
  fee_row boolean := NEW."entryType" = 'FEE_CHARGED';  -- a comissão, ou o estorno de uma comissão
  fee_amount bigint;
BEGIN
  IF NEW."reversalOfId" IS NOT NULL THEN
    SELECT "entryType" = 'FEE_CHARGED' INTO fee_row FROM "LedgerEntry"
     WHERE id = NEW."reversalOfId" AND "organizationId" = NEW."organizationId";
    fee_row := coalesce(fee_row, false);
  END IF;

  IF NEW."reversalOfId" IS NOT NULL AND (NEW."projectId" IS NULL OR NEW."paymentRequestId" IS NULL) THEN
    SELECT coalesce(NEW."projectId", "projectId"), coalesce(NEW."paymentRequestId", "paymentRequestId")
      INTO NEW."projectId", NEW."paymentRequestId"
      FROM "LedgerEntry" WHERE id = NEW."reversalOfId" AND "organizationId" = NEW."organizationId";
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

  -- Pedido de pagamento (ADR-046): directo, ou o do pagamento.
  IF via_payment IS NOT NULL THEN
    SELECT "paymentRequestId" INTO via_request FROM "Payment" WHERE id = via_payment AND "organizationId" = NEW."organizationId";
  END IF;
  IF via_request IS NOT NULL THEN
    IF NEW."paymentRequestId" IS NULL THEN
      NEW."paymentRequestId" := via_request;
    ELSIF NEW."paymentRequestId" <> via_request THEN
      RAISE EXCEPTION 'o pedido do movimento tem de ser o do pagamento' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."paymentRequestId" IS NOT NULL THEN
    SELECT * INTO req FROM "PaymentRequest" WHERE id = NEW."paymentRequestId" AND "organizationId" = NEW."organizationId";
    IF FOUND THEN
      IF req."currency" <> NEW."currency" THEN
        RAISE EXCEPTION 'moeda do movimento (%) diferente do pedido (%)', NEW."currency", req."currency" USING ERRCODE = 'check_violation';
      END IF;
      IF fee_row THEN
        NULL;  -- a comissão fica sem projecto: verificado no fim
      ELSIF NEW."projectId" IS NULL THEN
        NEW."projectId" := req."projectId";
      ELSIF NEW."projectId" IS DISTINCT FROM req."projectId" THEN
        RAISE EXCEPTION 'o projecto do movimento tem de ser o do pedido' USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."reversalOfId" IS NULL AND NEW."entryType" IN ('PAYMENT_REQUESTED', 'PAYMENT_RECEIVED') AND NEW."amountMinor" <> req."amountMinor" THEN
        RAISE EXCEPTION 'o movimento de um pedido tem o montante do pedido' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  via_invoice := NEW."invoiceId";
  IF via_invoice IS NULL AND via_payment IS NOT NULL THEN
    SELECT "invoiceId" INTO via_invoice FROM "Payment" WHERE id = via_payment AND "organizationId" = NEW."organizationId";
  END IF;
  IF via_invoice IS NOT NULL AND NOT fee_row THEN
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

  -- Comissão do gateway (migração 027): um custo da empresa, fora do saldo do projecto que decide o download, e
  -- com o valor guardado no pagamento.
  IF fee_row AND NEW."projectId" IS NOT NULL THEN
    RAISE EXCEPTION 'a comissão do gateway não entra no saldo de um projecto' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."entryType" = 'FEE_CHARGED' THEN
    SELECT "feeMinor" INTO fee_amount FROM "Payment" WHERE id = NEW."paymentId" AND "organizationId" = NEW."organizationId";
    IF fee_amount IS DISTINCT FROM NEW."amountMinor" THEN
      RAISE EXCEPTION 'a comissão do movimento tem de ser a do pagamento' USING ERRCODE = 'check_violation';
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
         OR NEW."refundId" IS DISTINCT FROM orig."refundId" OR NEW."projectId" IS DISTINCT FROM orig."projectId"
         OR NEW."paymentRequestId" IS DISTINCT FROM orig."paymentRequestId" THEN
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
-- 2. Fila dos e-mails (NotificationEvent): o que está por enviar
-- ============================================================================================
-- Os e-mails de um tipo ainda por enviar, de todas as organizações, do mais antigo para o mais recente. A tarefa
-- corre sem utilizador e envia cada um dentro da sua organização. «A enviar» volta à lista: é o que ficou a meio
-- quando a tarefa anterior parou (só corre uma de cada vez). Sem o destinatário: lê-se depois, na organização.
CREATE FUNCTION "app_queued_emails"(p_event_type text, p_limit integer)
  RETURNS TABLE ("id" text, "organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT n."id", n."organizationId" FROM "NotificationEvent" n
         WHERE n."channel" = 'EMAIL' AND n."eventType" = p_event_type AND n."status" IN ('QUEUED', 'SENDING')
         ORDER BY n."createdAt", n."id"
         LIMIT least(greatest(coalesce(p_limit, 0), 0), 500) $$;

REVOKE ALL ON FUNCTION "app_queued_emails"(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app_queued_emails"(text, integer) TO versaostudio_app;
