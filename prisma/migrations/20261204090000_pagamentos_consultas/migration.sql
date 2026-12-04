-- Migração 026 (ADR-046, Fase A): o que a camada de aplicação dos pagamentos precisa da base.
--   1. Três consultas sem contexto de organização, para o verificador (aviso do gateway e tarefa periódica) e
--      para a página pública /pagar/<código>. Devolvem só o que cada uma precisa: nunca o NIF, o e-mail nem o
--      telefone do cliente.
--   2. Uma guarda no estado do pagamento de um pedido: as transições de payments-strategy.md §2, as mesmas de
--      src/domain/billing/payment-state.ts. Um pagamento falhado, expirado ou cancelado não passa a pago.
-- Só acrescenta: não cria tabelas nem colunas e não muda nenhuma linha.

-- ============================================================================================
-- 1. Consultas antes de haver contexto
-- ============================================================================================
-- Um pagamento de um pedido, pelo identificador do pagamento ou pelo identificador no gateway (um dos dois).
-- É o que o verificador precisa para consultar a cobrança e decidir; a descrição é a do pedido, para pedir a
-- cobrança ao gateway.
CREATE FUNCTION "app_payment_watch"(p_payment_id text, p_merchant_ref text)
  RETURNS TABLE ("paymentId" text, "organizationId" text, "requestId" text, "status" text, "amountMinor" bigint,
                 "currency" text, "merchantRef" text, "initiatedAt" timestamptz, "expiresAt" timestamptz, "description" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT p."id", p."organizationId", p."paymentRequestId", p."status"::text, p."amountMinor", p."currency",
               p."merchantRef", p."initiatedAt", p."expiresAt", r."description"
          FROM "Payment" p JOIN "PaymentRequest" r ON r."organizationId" = p."organizationId" AND r."id" = p."paymentRequestId"
         WHERE p."provider" = 'APPYPAY'
           AND ((p_payment_id IS NOT NULL AND p_merchant_ref IS NULL AND p."id" = p_payment_id)
             OR (p_merchant_ref IS NOT NULL AND p_payment_id IS NULL AND p."merchantRef" = p_merchant_ref)) $$;

-- Os pagamentos de pedidos por confirmar, de todas as organizações, do mais antigo para o mais recente. A tarefa
-- de reconciliação corre sem utilizador. No máximo 1000 de cada vez.
CREATE FUNCTION "app_awaiting_payments"(p_limit integer)
  RETURNS TABLE ("paymentId" text, "organizationId" text, "requestId" text, "status" text, "amountMinor" bigint,
                 "currency" text, "merchantRef" text, "initiatedAt" timestamptz, "expiresAt" timestamptz, "description" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT p."id", p."organizationId", p."paymentRequestId", p."status"::text, p."amountMinor", p."currency",
               p."merchantRef", p."initiatedAt", p."expiresAt", r."description"
          FROM "Payment" p JOIN "PaymentRequest" r ON r."organizationId" = p."organizationId" AND r."id" = p."paymentRequestId"
         WHERE p."provider" = 'APPYPAY' AND p."status" IN ('INITIATED', 'PENDING')
         ORDER BY p."initiatedAt", p."id"
         LIMIT least(greatest(coalesce(p_limit, 0), 0), 1000) $$;

-- O pedido pelo hash do código do link. Quem não tem o código não chega ao hash. Do cliente sai só o primeiro
-- nome (a primeira palavra do nome): a página pública nunca recebe mais do que isso (ADR-046 §3).
CREATE FUNCTION "app_public_payment_request"(p_code_hash text)
  RETURNS TABLE ("organizationId" text, "requestId" text, "clientName" text, "description" text, "amountMinor" bigint,
                 "currency" text, "status" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT r."organizationId", r."id", coalesce((regexp_split_to_array(btrim(c."name"), '\s+'))[1], ''), r."description",
               r."amountMinor", r."currency", r."status"::text
          FROM "PaymentRequest" r JOIN "Client" c ON c."organizationId" = r."organizationId" AND c."id" = r."clientId"
         WHERE r."codeHash" = p_code_hash $$;

REVOKE ALL ON FUNCTION "app_payment_watch"(text, text), "app_awaiting_payments"(integer), "app_public_payment_request"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app_payment_watch"(text, text), "app_awaiting_payments"(integer), "app_public_payment_request"(text) TO versaostudio_app;

-- ============================================================================================
-- 2. Estado do pagamento de um pedido
-- ============================================================================================
-- A tabela de transições de payments-strategy.md §2. Um teste compara-a, par a par, com a do domínio.
CREATE FUNCTION "payment_request_status_guard"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
DECLARE
  allowed boolean;
BEGIN
  IF NEW."paymentRequestId" IS NULL OR NEW."status" = OLD."status" THEN RETURN NEW; END IF;
  allowed := CASE OLD."status"
    WHEN 'INITIATED' THEN NEW."status" IN ('PENDING', 'CAPTURED', 'FAILED', 'EXPIRED', 'CANCELLED')
    WHEN 'PENDING' THEN NEW."status" IN ('CAPTURED', 'FAILED', 'EXPIRED', 'CANCELLED')
    WHEN 'CAPTURED' THEN NEW."status" IN ('PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED')
    WHEN 'PARTIALLY_REFUNDED' THEN NEW."status" IN ('REFUNDED', 'DISPUTED')
    WHEN 'DISPUTED' THEN NEW."status" IN ('REFUNDED')
    ELSE false
  END;
  IF NOT allowed THEN
    RAISE EXCEPTION 'Payment: transição de estado não permitida (% para %)', OLD."status", NEW."status"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_status_transition';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Payment_request_status" BEFORE UPDATE OF "status" ON "Payment" FOR EACH ROW EXECUTE FUNCTION "payment_request_status_guard"();
REVOKE ALL ON FUNCTION "payment_request_status_guard"() FROM PUBLIC;
