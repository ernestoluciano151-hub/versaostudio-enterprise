-- Migração 025, parte 2 (ADR-046, pagamentos por referência pelo EasyPay, Fase A): o pedido de pagamento.
--   1. PaymentRequest: o pedido que o comercial cria no backoffice (cliente, projecto opcional, descrição, montante).
--      A referência expira; o pedido e a dívida não (D11). Só muda de «por pagar» para «pago» ou «cancelado», uma vez.
--   2. Payment ganha o identificador nosso no gateway (merchantRef, 15 letras e algarismos) e a ligação ao pedido.
--      Um só pagamento em curso por pedido; o pagamento tem o cliente, o montante e a moeda do pedido.
--   3. LedgerEntry ganha a ligação ao pedido: o débito ao criar, o crédito ao confirmar, o estorno ao cancelar.
--      Um só débito por pedido e um só crédito por pagamento, impostos por índice: um aviso repetido não duplica.
--   4. A permissão payment:request passa a poder conceder-se (catálogo de Membership).
-- Só acrescenta: 1 enum, 1 tabela, 3 colunas, 4 índices únicos, 2 funções novas, 3 triggers e a nova versão do
-- guarda do livro-razão (as regras anteriores ficam todas). Não escreve em nenhum dado.
-- Rollback: docs/migrations/025-pedido-pagamento.md.

-- ============================================================================================
-- 1. Gerado pelo Prisma (prisma migrate diff --from-schema <anterior> --to-schema), sem os dois ALTER TYPE da parte 1
-- ============================================================================================
CREATE TYPE "PaymentRequestStatus" AS ENUM ('OPEN', 'PAID', 'CANCELLED');

ALTER TABLE "Payment" ADD COLUMN     "merchantRef" TEXT,
ADD COLUMN     "paymentRequestId" TEXT;

ALTER TABLE "LedgerEntry" ADD COLUMN     "paymentRequestId" TEXT;

CREATE TABLE "PaymentRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "projectId" TEXT,
    "description" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "codeHash" TEXT NOT NULL,
    "status" "PaymentRequestStatus" NOT NULL DEFAULT 'OPEN',
    "createdById" TEXT NOT NULL,
    "paidAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PaymentRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentRequest_codeHash_key" ON "PaymentRequest"("codeHash");
CREATE INDEX "PaymentRequest_organizationId_status_createdAt_idx" ON "PaymentRequest"("organizationId", "status", "createdAt");
CREATE INDEX "PaymentRequest_organizationId_clientId_idx" ON "PaymentRequest"("organizationId", "clientId");
CREATE INDEX "PaymentRequest_organizationId_projectId_idx" ON "PaymentRequest"("organizationId", "projectId");
CREATE UNIQUE INDEX "PaymentRequest_organizationId_id_key" ON "PaymentRequest"("organizationId", "id");
CREATE UNIQUE INDEX "Payment_merchantRef_key" ON "Payment"("merchantRef");
CREATE INDEX "Payment_organizationId_paymentRequestId_idx" ON "Payment"("organizationId", "paymentRequestId");
CREATE INDEX "LedgerEntry_organizationId_paymentRequestId_idx" ON "LedgerEntry"("organizationId", "paymentRequestId");

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_organizationId_paymentRequestId_fkey" FOREIGN KEY ("organizationId", "paymentRequestId") REFERENCES "PaymentRequest"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_organizationId_clientId_fkey" FOREIGN KEY ("organizationId", "clientId") REFERENCES "Client"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_organizationId_projectId_fkey" FOREIGN KEY ("organizationId", "projectId") REFERENCES "Project"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_organizationId_paymentRequestId_fkey" FOREIGN KEY ("organizationId", "paymentRequestId") REFERENCES "PaymentRequest"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ============================================================================================
-- 2. Pedido de pagamento: regras de linha, RLS e guarda
-- ============================================================================================
-- Dinheiro e moeda, com os nomes que tests/db/schema.test.ts procura.
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_amountMinor_nonnegative" CHECK ("amountMinor" >= 0);
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_currency_iso4217" CHECK ("currency" ~ '^[A-Z]{3}$');
-- Um pedido cobra alguma coisa, com uma descrição de 3 a 200 caracteres (as do domínio, payment-request.ts).
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_amount_positive" CHECK ("amountMinor" > 0);
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_description_length" CHECK (char_length(btrim("description")) BETWEEN 3 AND 200);
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_code_hash_sha256" CHECK ("codeHash" ~ '^[0-9a-f]{64}$');
-- Pago: com a data. Cancelado: com a data, quem cancelou e o motivo (10 a 500 caracteres). Tudo ou nada.
-- O motivo é pedido com IS NOT NULL à parte: sem isso, um motivo vazio dava NULL na comparação e a regra passava.
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_paid_check" CHECK (("status" = 'PAID') = ("paidAt" IS NOT NULL));
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_cancel_check" CHECK (
  ("status" <> 'CANCELLED' AND "cancelledAt" IS NULL AND "cancelledById" IS NULL AND "cancelReason" IS NULL)
  OR ("status" = 'CANCELLED' AND "cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL
      AND "cancelReason" IS NOT NULL AND char_length(btrim("cancelReason")) BETWEEN 10 AND 500)
);

ALTER TABLE "PaymentRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentRequest" FORCE ROW LEVEL SECURITY;
CREATE POLICY "PaymentRequest_tenant_isolation" ON "PaymentRequest" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

-- Um pedido cancela-se, nunca se apaga. Repetido em deploy/postgres/app-privileges.sql.
REVOKE DELETE, TRUNCATE ON "PaymentRequest" FROM versaostudio_app;

-- Quem cria e quem cancela é o utilizador da sessão, com payment:request (rbac.md: titular e Financeiro e comercial).
-- Depois de criado, o pedido só muda de estado, uma vez: o cliente, o projecto, a descrição, o montante, a moeda e
-- o código ficam como nasceram. «Pago» só com um pagamento confirmado do próprio pedido; a base escreve as datas.
CREATE FUNCTION "payment_request_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text;
  project_client text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_user := business_actor(NEW."organizationId");
    IF NEW."createdById" IS DISTINCT FROM v_user
       OR NOT business_can(NEW."organizationId", v_user, 'payment:request', ARRAY['OWNER', 'FINANCE_MANAGER']) THEN
      RAISE EXCEPTION 'PaymentRequest: criado por quem tem payment:request, em nome do utilizador da sessão'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'payment_request_actor';
    END IF;
    IF NEW."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'PaymentRequest: um pedido nasce por pagar' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_born_open';
    END IF;
    IF NEW."projectId" IS NOT NULL THEN
      SELECT "clientId" INTO project_client FROM "Project" WHERE id = NEW."projectId" AND "organizationId" = NEW."organizationId";
      IF project_client IS DISTINCT FROM NEW."clientId" THEN
        RAISE EXCEPTION 'PaymentRequest: o projecto tem de ser do cliente do pedido' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_project_client';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."organizationId" IS DISTINCT FROM OLD."organizationId" OR NEW."clientId" IS DISTINCT FROM OLD."clientId"
     OR NEW."projectId" IS DISTINCT FROM OLD."projectId" OR NEW."description" IS DISTINCT FROM OLD."description"
     OR NEW."amountMinor" IS DISTINCT FROM OLD."amountMinor" OR NEW."currency" IS DISTINCT FROM OLD."currency"
     OR NEW."codeHash" IS DISTINCT FROM OLD."codeHash" OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'PaymentRequest: depois de criado, um pedido só muda de estado' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_immutable';
  END IF;

  IF NEW."status" = OLD."status" THEN
    -- Sem mudança de estado, o desfecho não se reescreve.
    IF NEW."paidAt" IS DISTINCT FROM OLD."paidAt" OR NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt"
       OR NEW."cancelledById" IS DISTINCT FROM OLD."cancelledById" OR NEW."cancelReason" IS DISTINCT FROM OLD."cancelReason" THEN
      RAISE EXCEPTION 'PaymentRequest: o desfecho de um pedido não se reescreve' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_outcome_final';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'PaymentRequest: um pedido pago ou cancelado não muda de estado' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_outcome_final';
  END IF;

  IF NEW."status" = 'PAID' THEN
    -- Nunca por confiança: só com um pagamento do próprio pedido já confirmado (CLAUDE.md, regra 3).
    IF NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p."organizationId" = NEW."organizationId" AND p."paymentRequestId" = NEW.id AND p."status" = 'CAPTURED') THEN
      RAISE EXCEPTION 'PaymentRequest: só fica pago com um pagamento confirmado' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_paid_needs_payment';
    END IF;
    NEW."paidAt" := clock_timestamp();
  ELSE
    v_user := business_actor(NEW."organizationId");
    IF NEW."cancelledById" IS DISTINCT FROM v_user
       OR NOT business_can(NEW."organizationId", v_user, 'payment:request', ARRAY['OWNER', 'FINANCE_MANAGER']) THEN
      RAISE EXCEPTION 'PaymentRequest: cancelado por quem tem payment:request, em nome do utilizador da sessão'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'payment_request_actor';
    END IF;
    IF EXISTS (SELECT 1 FROM "Payment" p WHERE p."organizationId" = NEW."organizationId" AND p."paymentRequestId" = NEW.id AND p."status" = 'CAPTURED') THEN
      RAISE EXCEPTION 'PaymentRequest: um pedido com pagamento confirmado não se cancela' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_cancel_paid';
    END IF;
    NEW."cancelledAt" := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "PaymentRequest_guard" BEFORE INSERT OR UPDATE ON "PaymentRequest" FOR EACH ROW EXECUTE FUNCTION "payment_request_guard"();
REVOKE ALL ON FUNCTION "payment_request_guard"() FROM PUBLIC;

-- ============================================================================================
-- 3. Pagamento de um pedido
-- ============================================================================================
-- O identificador no gateway tem 15 letras maiúsculas e algarismos (domínio: merchant-ref.ts). Um pagamento pelo
-- EasyPay tem sempre identificador.
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_merchantRef_format" CHECK ("merchantRef" IS NULL OR "merchantRef" ~ '^[0-9A-Z]{15}$');
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_appypay_has_merchantRef" CHECK ("provider" <> 'APPYPAY' OR "merchantRef" IS NOT NULL);

-- Um só pagamento em curso por pedido (D11): dois pedidos de «nova referência» em paralelo não deixam dois.
CREATE UNIQUE INDEX "Payment_one_open_per_request" ON "Payment"("paymentRequestId")
  WHERE "paymentRequestId" IS NOT NULL AND "status" IN ('INITIATED', 'PENDING');

-- O pagamento de um pedido tem o cliente, o montante e a moeda do pedido, não tem factura e nasce num pedido por
-- pagar. O identificador e o pedido não mudam depois.
CREATE FUNCTION "payment_request_link_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  req "PaymentRequest"%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."merchantRef" IS DISTINCT FROM OLD."merchantRef" OR NEW."paymentRequestId" IS DISTINCT FROM OLD."paymentRequestId" THEN
      RAISE EXCEPTION 'Payment: o identificador no gateway e o pedido não mudam' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_link_immutable';
    END IF;
    IF NEW."paymentRequestId" IS NOT NULL AND (NEW."amountMinor" IS DISTINCT FROM OLD."amountMinor"
       OR NEW."currency" IS DISTINCT FROM OLD."currency" OR NEW."clientId" IS DISTINCT FROM OLD."clientId"
       OR NEW."invoiceId" IS DISTINCT FROM OLD."invoiceId") THEN
      RAISE EXCEPTION 'Payment: o montante, a moeda e o cliente do pagamento de um pedido não mudam' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_link_immutable';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."paymentRequestId" IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO req FROM "PaymentRequest" WHERE id = NEW."paymentRequestId" AND "organizationId" = NEW."organizationId" FOR SHARE;
  IF NOT FOUND THEN RETURN NEW; END IF; -- outra organização ou inexistente: cai na chave estrangeira
  IF req."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'Payment: só um pedido por pagar recebe pagamentos novos' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_link_open';
  END IF;
  IF NEW."amountMinor" <> req."amountMinor" OR NEW."currency" <> req."currency" OR NEW."clientId" IS DISTINCT FROM req."clientId" OR NEW."invoiceId" IS NOT NULL THEN
    RAISE EXCEPTION 'Payment: o pagamento de um pedido tem o cliente, o montante e a moeda do pedido, sem factura' USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_link_match';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Payment_request_link" BEFORE INSERT OR UPDATE ON "Payment" FOR EACH ROW EXECUTE FUNCTION "payment_request_link_guard"();
REVOKE ALL ON FUNCTION "payment_request_link_guard"() FROM PUBLIC;

-- ============================================================================================
-- 4. Livro-razão: os movimentos de um pedido
-- ============================================================================================
-- O débito de um pedido não tem factura, pagamento nem reembolso.
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_payment_requested_shape" CHECK (
  "entryType" <> 'PAYMENT_REQUESTED'
  OR ("paymentRequestId" IS NOT NULL AND "direction" = 'DEBIT' AND "invoiceId" IS NULL AND "paymentId" IS NULL AND "refundId" IS NULL AND "reversalOfId" IS NULL)
);
-- Um débito por pedido e um crédito por pagamento de pedido: repetir o lançamento falha em vez de duplicar.
CREATE UNIQUE INDEX "LedgerEntry_one_request_debit" ON "LedgerEntry"("paymentRequestId") WHERE "entryType" = 'PAYMENT_REQUESTED';
CREATE UNIQUE INDEX "LedgerEntry_one_request_credit" ON "LedgerEntry"("paymentId")
  WHERE "entryType" = 'PAYMENT_RECEIVED' AND "paymentRequestId" IS NOT NULL AND "reversalOfId" IS NULL;

-- Regras novas (o resto do guarda é o da migração 20261119180000, sem alterações):
--   - o pedido do movimento é o do pagamento: vazio → preenchido; diferente → recusado;
--   - com pedido: a moeda é a do pedido e o projecto é o do pedido (vazio → preenchido; diferente → recusado);
--   - o débito do pedido e o crédito do seu pagamento têm o montante do pedido;
--   - estorno: o mesmo pedido do original (preenchido se vier vazio).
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
BEGIN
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
      IF NEW."projectId" IS NULL THEN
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
-- 5. Catálogo das concessões pontuais: entra payment:request (igual a src/domain/identity/permissions.ts)
-- ============================================================================================
ALTER TABLE "Membership" DROP CONSTRAINT "Membership_granted_permissions_known";
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_granted_permissions_known" CHECK (
  "grantedPermissions" <@ ARRAY[
    'org:read', 'org:update', 'org:delete', 'user:read', 'user:invite', 'user:update',
    'user:change_role', 'user:deactivate', 'user:reset_mfa', 'session:revoke_any', 'lead:read', 'lead:create',
    'lead:update', 'lead:assign', 'lead:delete', 'client:read', 'client:create', 'client:update',
    'client:delete', 'proposal:read', 'proposal:create', 'proposal:send', 'proposal:delete', 'booking:read',
    'booking:create', 'booking:update', 'booking:confirm', 'booking:cancel', 'booking:reschedule', 'production:read',
    'production:update', 'production:assign', 'resource:read', 'resource:manage', 'availability:manage', 'invoice:read',
    'invoice:create', 'invoice:issue', 'invoice:void', 'payment:read', 'payment:request', 'payment:refund',
    'payment:override', 'ledger:read', 'reconciliation:run', 'price:read', 'price:manage', 'deliverable:read',
    'deliverable:create', 'deliverable:publish', 'deliverable:delete', 'deliverable:release', 'file:upload', 'file:download',
    'file:delete', 'file:read', 'file:update', 'file:purge', 'file:release_unscanned', 'file_category:manage',
    'content:read', 'content:create', 'content:publish', 'content:delete', 'campaign:read', 'campaign:create',
    'campaign:update', 'campaign:launch', 'post:read', 'post:create', 'post:approve', 'post:publish',
    'project:read', 'project:create', 'project:update', 'project:deploy', 'domain:manage', 'audit:read',
    'analytics:read', 'analytics:financial', 'deletion:approve', 'finance:amounts', 'panel:supervise', 'task:read',
    'task:assign', 'task:update', 'activity:log', 'activity:read_team', 'report:create', 'report:read',
    'approval:decide', 'expense:create', 'expense:read', 'expense:approve', 'time:log', 'time:read',
    'production:budget', 'payable:manage', 'sales:target', 'content:request', 'payroll:manage', 'proposal:respond',
    'review:respond', 'service_request:create', 'project_message:send'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);
