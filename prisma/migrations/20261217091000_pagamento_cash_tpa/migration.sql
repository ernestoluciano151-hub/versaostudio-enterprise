-- Migração 032, parte 2 (ADR-049): pagamento em cash e por TPA num pedido de pagamento.
--   1. Payment.confirmedById: quem deu o pagamento por recebido ao balcão. A base escreve-o com o utilizador da sessão.
--   2. O guarda payment_request_method_guard, só para pagamentos de um pedido (paymentRequestId preenchido):
--      - APPYPAY nasce iniciado, sem quem confirmou: quem o confirma é o verificador, depois de consultar o gateway;
--      - CASH e POS_TERMINAL nascem confirmados, com o identificador, com o método da forma de pagamento, sem
--        comissão, por quem tem payment:override (titular e Financeiro), em nome do utilizador da sessão. O TPA leva
--        o n.º do talão em providerRef; o cash não leva nada. A base escreve capturedAt;
--      - nenhum outro fornecedor paga um pedido;
--      - depois de criado, o fornecedor, o método, quem confirmou e o talão não mudam.
-- Só acrescenta: a coluna nasce vazia e nenhuma linha muda. Os pagamentos de pedidos que já existem são todos APPYPAY
-- e o guarda só olha para linhas novas e para mudanças.

-- ============================================================================================
-- 1. Quem confirmou
-- ============================================================================================
ALTER TABLE "Payment" ADD COLUMN "confirmedById" TEXT;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ============================================================================================
-- 2. A forma de pagamento de um pedido
-- ============================================================================================
CREATE FUNCTION "payment_request_method_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."paymentRequestId" IS NOT NULL AND (NEW."provider" IS DISTINCT FROM OLD."provider" OR NEW."method" IS DISTINCT FROM OLD."method"
       OR NEW."confirmedById" IS DISTINCT FROM OLD."confirmedById"
       OR (OLD."provider" IN ('CASH', 'POS_TERMINAL') AND NEW."providerRef" IS DISTINCT FROM OLD."providerRef")) THEN
      RAISE EXCEPTION 'Payment: a forma de pagamento de um pedido, quem a confirmou e o talão não mudam'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_method_immutable';
    END IF;
    IF OLD."paymentRequestId" IS NULL AND NEW."confirmedById" IS DISTINCT FROM OLD."confirmedById" THEN
      RAISE EXCEPTION 'Payment: só um pagamento manual de um pedido tem quem o confirmou'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_method_immutable';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."paymentRequestId" IS NULL THEN
    IF NEW."confirmedById" IS NOT NULL THEN
      RAISE EXCEPTION 'Payment: só um pagamento manual de um pedido tem quem o confirmou'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_method';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."provider" = 'APPYPAY' THEN
    IF NEW."method" <> 'MULTICAIXA_REFERENCE' OR NEW."status" <> 'INITIATED' OR NEW."confirmedById" IS NOT NULL THEN
      RAISE EXCEPTION 'Payment: uma referência de um pedido nasce iniciada; só o verificador a confirma'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_method';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."provider" NOT IN ('CASH', 'POS_TERMINAL') THEN
    RAISE EXCEPTION 'Payment: um pedido paga-se por referência, em cash ou por TPA'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_method';
  END IF;

  -- Cash ou TPA: dar por recebido sem fornecedor que confirme é payment:override (rbac.md: titular e Financeiro).
  v_user := business_actor(NEW."organizationId");
  IF NEW."confirmedById" IS DISTINCT FROM v_user
     OR NOT business_can(NEW."organizationId", v_user, 'payment:override', ARRAY['OWNER', 'FINANCE_MANAGER']) THEN
    RAISE EXCEPTION 'Payment: cash e TPA confirma quem tem payment:override, em nome do utilizador da sessão'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'payment_request_manual_actor';
  END IF;
  IF NEW."status" <> 'CAPTURED' OR NEW."merchantRef" IS NULL OR NEW."feeMinor" <> 0 OR NEW."netMinor" <> NEW."amountMinor"
     OR NEW."refundedMinor" <> 0 OR NEW."expiresAt" IS NOT NULL
     OR (NEW."provider" = 'CASH' AND (NEW."method" <> 'CASH' OR NEW."providerRef" IS NOT NULL))
     OR (NEW."provider" = 'POS_TERMINAL' AND (NEW."method" <> 'CARD_LOCAL' OR NEW."providerRef" IS NULL OR NEW."providerRef" !~ '^[0-9A-Z/-]{3,30}$')) THEN
    RAISE EXCEPTION 'Payment: cash e TPA entram confirmados, com identificador, sem comissão; o TPA com o n.º do talão'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_manual_shape';
  END IF;
  NEW."capturedAt" := clock_timestamp();
  RETURN NEW;
END $$;

-- Corre depois do Payment_request_link (ordem alfabética dos triggers): o pedido já foi conferido (por pagar, com o
-- cliente, o montante e a moeda certos).
CREATE TRIGGER "Payment_request_method" BEFORE INSERT OR UPDATE ON "Payment" FOR EACH ROW EXECUTE FUNCTION "payment_request_method_guard"();
REVOKE ALL ON FUNCTION "payment_request_method_guard"() FROM PUBLIC;
