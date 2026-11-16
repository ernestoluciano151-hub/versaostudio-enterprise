-- Revisão de segurança e integridade da Etapa 5 (ADR-013). Só SQL: o modelo Prisma não muda.
--   1. Row-Level Security por organizationId, com contexto da organização por transacção
--   2. Pelo menos um OWNER activo por organização
--   3. Integridade financeira: faturas, pagamentos, reembolsos e livro-razão
-- Funções SECURITY DEFINER pertencem ao dono do esquema e fixam o search_path. Os privilégios de
-- EXECUTE são definidos em deploy/postgres/app-privileges.sql (também corrido após pg_restore).

-- ============================================================================================
-- 1. Contexto da organização
-- ============================================================================================

-- Organização activa na transacção corrente. NULL quando não há contexto: as políticas fecham.
CREATE FUNCTION "app_current_org"() RETURNS text
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.organization_id', true), '') $$;

-- Única forma prevista de abrir o contexto (src/infra/db/tenant.ts). Valida na base que a
-- organização existe e, havendo utilizador, que ele lá tem acesso activo (membro da equipa ou
-- utilizador do portal). p_user_id NULL = tarefa de sistema (webhook, job), declarada pelo código.
-- set_config(..., true): vale só até ao fim da transacção. Uma ligação devolvida ao pool não leva
-- o contexto para o pedido seguinte.
CREATE FUNCTION "app_set_tenant"(p_organization_id text, p_user_id text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF p_organization_id IS NULL OR NOT EXISTS (SELECT 1 FROM "Organization" WHERE id = p_organization_id) THEN
    RAISE EXCEPTION 'contexto recusado: organização desconhecida' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_user_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "Membership" m JOIN "User" u ON u.id = m."userId"
        WHERE m."organizationId" = p_organization_id AND m."userId" = p_user_id
          AND m."isActive" AND u."deletedAt" IS NULL
       UNION ALL
       SELECT 1 FROM "ClientUser" cu JOIN "User" u ON u.id = cu."userId"
        WHERE cu."organizationId" = p_organization_id AND cu."userId" = p_user_id
          AND u."deletedAt" IS NULL) THEN
    RAISE EXCEPTION 'contexto recusado: o utilizador não tem acesso a esta organização' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('app.organization_id', p_organization_id, true);
  PERFORM set_config('app.user_id', coalesce(p_user_id, ''), true);
END $$;

-- Consultas que, por natureza, atravessam organizações (antes de haver contexto): a que
-- organizações pertence este utilizador? Devolvem só o necessário para escolher o contexto.
CREATE FUNCTION "app_user_memberships"(p_user_id text)
  RETURNS TABLE ("organizationId" text, "role" "Role", "isActive" boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT m."organizationId", m."role", m."isActive" FROM "Membership" m WHERE m."userId" = p_user_id $$;

CREATE FUNCTION "app_user_client_links"(p_user_id text)
  RETURNS TABLE ("organizationId" text, "clientId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT cu."organizationId", cu."clientId" FROM "ClientUser" cu WHERE cu."userId" = p_user_id $$;

-- ============================================================================================
-- 2. Row-Level Security
-- ============================================================================================
-- Tabelas com organizationId NOT NULL: o papel da aplicação só vê e só escreve linhas da
-- organização do contexto. Tabelas com organizationId opcional (AuditLog, DomainEvent,
-- IdempotencyRecord, PaymentProviderEvent): dentro de um contexto vê a sua organização; sem
-- contexto (tarefa de sistema) vê só as linhas globais (NULL). FORCE: vale também para o dono da
-- tabela que não seja superutilizador. Outros papéis sem política: nada.
-- As verificações de chaves estrangeiras, unicidade e exclusão não passam pela RLS (Postgres).
DO $$
DECLARE
  t text;
  nullable boolean;
BEGIN
  FOR t, nullable IN
    SELECT c.table_name, c.is_nullable = 'YES'
      FROM information_schema.columns c
      JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
     WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' AND tb.table_type = 'BASE TABLE'
     ORDER BY 1
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF nullable THEN
      EXECUTE format(
        'CREATE POLICY %I ON %I FOR ALL TO versaostudio_app USING ("organizationId" IS NOT DISTINCT FROM app_current_org()) WITH CHECK ("organizationId" IS NOT DISTINCT FROM app_current_org())',
        t || '_tenant_isolation', t);
    ELSE
      EXECUTE format(
        'CREATE POLICY %I ON %I FOR ALL TO versaostudio_app USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org())',
        t || '_tenant_isolation', t);
    END IF;
  END LOOP;
END $$;

-- A própria organização: lê e altera só a do contexto. Criar e apagar não são da aplicação
-- (criação por app_create_organization, que nasce já com o OWNER).
ALTER TABLE "Organization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Organization" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Organization_tenant_read" ON "Organization" FOR SELECT TO versaostudio_app USING (id = app_current_org());
CREATE POLICY "Organization_tenant_update" ON "Organization" FOR UPDATE TO versaostudio_app
  USING (id = app_current_org()) WITH CHECK (id = app_current_org());

-- ============================================================================================
-- 3. Pelo menos um OWNER activo por organização
-- ============================================================================================
-- OWNER activo = Membership com role OWNER, isActive e utilizador sem deletedAt. Verificado no
-- COMMIT (constraint trigger diferido): trocar de OWNER numa só transacção funciona; ficar sem
-- nenhum, não. O bloqueio da linha da organização serializa duas alterações simultâneas (sem ele,
-- dois administradores a despromover dois OWNER diferentes deixariam a organização sem nenhum).

CREATE FUNCTION "assert_org_has_active_owner"(p_organization_id text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  -- NO KEY UPDATE: serializa as verificações sem colidir com o KEY SHARE que as chaves
  -- estrangeiras tomam (com FOR UPDATE, duas transacções a inserir membros bloqueavam-se).
  PERFORM 1 FROM "Organization" WHERE id = p_organization_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN; -- a organização foi apagada nesta transacção
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM "Membership" m JOIN "User" u ON u.id = m."userId"
        WHERE m."organizationId" = p_organization_id AND m."role" = 'OWNER'
          AND m."isActive" AND u."deletedAt" IS NULL) THEN
    RAISE EXCEPTION 'a organização % tem de manter pelo menos um OWNER activo', p_organization_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'organization_active_owner';
  END IF;
END $$;

CREATE FUNCTION "trg_owner_after_organization"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ BEGIN PERFORM assert_org_has_active_owner(NEW.id); RETURN NULL; END $$;

CREATE FUNCTION "trg_owner_after_membership"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ BEGIN PERFORM assert_org_has_active_owner(OLD."organizationId"); RETURN NULL; END $$;

CREATE FUNCTION "trg_owner_after_user"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE o text;
BEGIN
  FOR o IN SELECT DISTINCT m."organizationId" FROM "Membership" m WHERE m."userId" = NEW.id AND m."role" = 'OWNER' LOOP
    PERFORM assert_org_has_active_owner(o);
  END LOOP;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "Organization_requires_owner" AFTER INSERT ON "Organization"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_owner_after_organization();
CREATE CONSTRAINT TRIGGER "Membership_keeps_owner" AFTER UPDATE OR DELETE ON "Membership"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_owner_after_membership();
CREATE CONSTRAINT TRIGGER "User_deactivation_keeps_owner" AFTER UPDATE OF "deletedAt" ON "User"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."deletedAt" IS NOT NULL)
  EXECUTE FUNCTION trg_owner_after_user();

-- Criação de organização: a organização e o primeiro OWNER na mesma transacção.
CREATE FUNCTION "app_create_organization"(p_name text, p_slug text, p_owner_user_id text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE org_id text := gen_random_uuid()::text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = p_owner_user_id AND "deletedAt" IS NULL) THEN
    RAISE EXCEPTION 'o primeiro OWNER tem de ser um utilizador activo' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES (org_id, p_name, p_slug, now());
  INSERT INTO "Membership" (id, "organizationId", "userId", "role", "isActive", "updatedAt")
    VALUES (gen_random_uuid()::text, org_id, p_owner_user_id, 'OWNER', true, now());
  RETURN org_id;
END $$;

-- ============================================================================================
-- 4. Integridade financeira
-- ============================================================================================
-- Regras de linha (CHECK)
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_total_formula" CHECK ("totalMinor" = "subtotalMinor" - "discountMinor" + "taxMinor");
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_discount_le_subtotal" CHECK ("discountMinor" <= "subtotalMinor");
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_paid_le_total" CHECK ("paidMinor" <= "totalMinor");
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_due_le_total" CHECK ("dueMinor" <= "totalMinor");
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_issued_date" CHECK ("status" = 'DRAFT' OR "issuedAt" IS NOT NULL);
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_paid_status" CHECK ("status" <> 'PAID' OR "dueMinor" = 0);
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_partially_paid_status" CHECK ("status" <> 'PARTIALLY_PAID' OR ("paidMinor" > 0 AND "dueMinor" > 0));
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_void_status" CHECK ("status" <> 'VOID' OR ("dueMinor" = 0 AND "voidedAt" IS NOT NULL AND length(btrim(coalesce("voidReason", ''))) > 0));
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_credit_note_target" CHECK (("type" = 'CREDIT_NOTE') = ("creditNoteOfId" IS NOT NULL));
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_credit_note_no_balance" CHECK ("type" <> 'CREDIT_NOTE' OR ("dueMinor" = 0 AND "paidMinor" = 0));
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_total_formula" CHECK ("totalMinor" = "quantity"::bigint * "unitAmountMinor");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_fee_le_amount" CHECK ("feeMinor" <= "amountMinor");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_net_when_captured" CHECK ("status" NOT IN ('CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED') OR "netMinor" = "amountMinor" - "feeMinor");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_refund_status" CHECK (CASE "status"
  WHEN 'REFUNDED' THEN "refundedMinor" = "amountMinor"
  WHEN 'PARTIALLY_REFUNDED' THEN "refundedMinor" > 0 AND "refundedMinor" < "amountMinor"
  WHEN 'DISPUTED' THEN true
  ELSE "refundedMinor" = 0 END);

-- Arredondamento do IVA: metade para cima, em inteiros (valores nunca negativos — CHECK ≥ 0).
-- O mesmo cálculo está em src/domain/billing/invoice-totals.ts; os testes comparam os dois.
CREATE FUNCTION "tax_round"(p_base bigint, p_rate_bps integer) RETURNS bigint
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT floor((p_base::numeric * p_rate_bps + 5000) / 10000)::bigint $$;

-- Fatura emitida não se altera: só o estado de cobrança (pago, em dívida, anulada) e o documento.
-- Correcções fazem-se com nota de crédito ou anulação, nunca reescrevendo valores.
CREATE FUNCTION "invoice_guard"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'fatura % emitida não se apaga; anule-a ou emita nota de crédito', coalesce(OLD."number", OLD.id)
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" = 'DRAFT' THEN
    RETURN NEW;
  END IF;
  IF NEW."status" = 'DRAFT' THEN
    RAISE EXCEPTION 'fatura emitida não volta a rascunho' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."status" = 'VOID' AND NEW."status" <> 'VOID' THEN
    RAISE EXCEPTION 'fatura anulada não volta a ficar activa' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (NEW."organizationId", NEW."clientId", NEW."bookingId", NEW."projectId", NEW."type", NEW."number", NEW."series",
      NEW."currency", NEW."subtotalMinor", NEW."discountMinor", NEW."taxRate", NEW."taxMinor", NEW."totalMinor",
      NEW."issuedAt", NEW."creditNoteOfId")
     IS DISTINCT FROM
     (OLD."organizationId", OLD."clientId", OLD."bookingId", OLD."projectId", OLD."type", OLD."number", OLD."series",
      OLD."currency", OLD."subtotalMinor", OLD."discountMinor", OLD."taxRate", OLD."taxMinor", OLD."totalMinor",
      OLD."issuedAt", OLD."creditNoteOfId") THEN
    RAISE EXCEPTION 'fatura % emitida não se altera; corrija com nota de crédito', coalesce(OLD."number", OLD.id)
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Invoice_issued_immutable" BEFORE UPDATE OR DELETE ON "Invoice"
  FOR EACH ROW EXECUTE FUNCTION invoice_guard();

-- As linhas só mudam enquanto a fatura é rascunho.
CREATE FUNCTION "invoice_line_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE st "InvoiceStatus";
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT "status" INTO st FROM "Invoice" WHERE id = OLD."invoiceId" AND "organizationId" = OLD."organizationId";
    IF FOUND AND st <> 'DRAFT' THEN
      RAISE EXCEPTION 'linhas de uma fatura emitida não se alteram' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT "status" INTO st FROM "Invoice" WHERE id = NEW."invoiceId" AND "organizationId" = NEW."organizationId";
    IF FOUND AND st <> 'DRAFT' THEN
      RAISE EXCEPTION 'linhas de uma fatura emitida não se alteram' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;

CREATE TRIGGER "InvoiceLine_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON "InvoiceLine"
  FOR EACH ROW EXECUTE FUNCTION invoice_line_guard();

-- Todas as procuras destas funções ficam dentro da organização da linha: são SECURITY DEFINER
-- (vêem tudo) e uma mensagem de erro não pode dizer nada sobre outra organização.
-- Movimento do livro-razão: moeda igual à do documento; estorno = mesmo valor, sentido oposto,
-- mesmas ligações, uma só vez, nunca estorno de estorno; nunca contra uma fatura em rascunho.
CREATE FUNCTION "ledger_entry_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  orig "LedgerEntry"%ROWTYPE;
  doc_currency text;
  doc_status "InvoiceStatus";
BEGIN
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
         OR NEW."refundId" IS DISTINCT FROM orig."refundId" THEN
        RAISE EXCEPTION 'o estorno tem de ter o mesmo valor, moeda e ligações do original, em sentido oposto' USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM "LedgerEntry" WHERE "reversalOfId" = orig.id AND "organizationId" = orig."organizationId") THEN
        RAISE EXCEPTION 'o movimento % já foi estornado', orig.id USING ERRCODE = 'unique_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "LedgerEntry_guard" BEFORE INSERT ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION ledger_entry_guard();

-- Coerência da fatura no COMMIT: linhas, IVA, saldo = livro-razão, notas de crédito.
-- Diferida: a fatura, as linhas e o movimento entram na mesma transacção, por qualquer ordem
-- permitida; o que não pode é confirmar-se uma fatura emitida sem o movimento correspondente.
CREATE FUNCTION "assert_invoice_consistent"(p_invoice_id text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  inv "Invoice"%ROWTYPE;
  orig "Invoice"%ROWTYPE;
  n_lines integer;
  n_rates integer;
  line_rate integer;
  lines_net bigint;
  tax_expected bigint;
  balance bigint;
  credited bigint;
BEGIN
  -- Bloqueio: dois pagamentos simultâneos da mesma fatura são verificados um depois do outro.
  SELECT * INTO inv FROM "Invoice" WHERE id = p_invoice_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT coalesce(sum(CASE "direction" WHEN 'DEBIT' THEN "amountMinor" ELSE -"amountMinor" END), 0)
    INTO balance FROM "LedgerEntry" WHERE "invoiceId" = inv.id AND "organizationId" = inv."organizationId";
  IF inv."status" = 'DRAFT' THEN
    IF EXISTS (SELECT 1 FROM "LedgerEntry" WHERE "invoiceId" = inv.id AND "organizationId" = inv."organizationId") THEN
      RAISE EXCEPTION 'fatura em rascunho não tem movimentos' USING ERRCODE = 'check_violation', CONSTRAINT = 'invoice_consistency';
    END IF;
    RETURN;
  END IF;

  SELECT count(*), count(DISTINCT "taxRate"), min("taxRate"), coalesce(sum("totalMinor"), 0)
    INTO n_lines, n_rates, line_rate, lines_net
    FROM "InvoiceLine" WHERE "invoiceId" = inv.id AND "organizationId" = inv."organizationId";
  IF n_lines = 0 THEN
    RAISE EXCEPTION 'fatura % emitida sem linhas', inv."number" USING ERRCODE = 'check_violation', CONSTRAINT = 'invoice_consistency';
  END IF;
  IF inv."subtotalMinor" <> lines_net THEN
    RAISE EXCEPTION 'fatura %: subtotal % diferente da soma das linhas %', inv."number", inv."subtotalMinor", lines_net
      USING ERRCODE = 'check_violation', CONSTRAINT = 'invoice_consistency';
  END IF;
  IF inv."discountMinor" > 0 THEN
    IF n_rates > 1 OR line_rate <> inv."taxRate" THEN
      RAISE EXCEPTION 'fatura %: desconto global só com uma taxa de IVA, igual à da fatura', inv."number"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'invoice_consistency';
    END IF;
    tax_expected := tax_round(inv."subtotalMinor" - inv."discountMinor", inv."taxRate");
  ELSE
    SELECT coalesce(sum(tax_round(g.net, g.rate)), 0) INTO tax_expected
      FROM (SELECT "taxRate" AS rate, sum("totalMinor")::bigint AS net
              FROM "InvoiceLine" WHERE "invoiceId" = inv.id AND "organizationId" = inv."organizationId"
             GROUP BY "taxRate") g;
  END IF;
  IF inv."taxMinor" <> tax_expected THEN
    RAISE EXCEPTION 'fatura %: IVA % diferente do calculado %', inv."number", inv."taxMinor", tax_expected
      USING ERRCODE = 'check_violation', CONSTRAINT = 'invoice_consistency';
  END IF;
  IF inv."dueMinor" <> balance THEN
    RAISE EXCEPTION 'fatura %: em dívida % mas o livro-razão dá %', inv."number", inv."dueMinor", balance
      USING ERRCODE = 'check_violation', CONSTRAINT = 'invoice_consistency';
  END IF;

  IF inv."type" = 'CREDIT_NOTE' THEN
    SELECT * INTO orig FROM "Invoice" WHERE id = inv."creditNoteOfId" AND "organizationId" = inv."organizationId" FOR NO KEY UPDATE;
    IF orig."type" <> 'INVOICE' OR orig."status" = 'DRAFT' OR orig."currency" <> inv."currency" OR orig."clientId" <> inv."clientId" THEN
      RAISE EXCEPTION 'nota de crédito %: só sobre uma fatura emitida, do mesmo cliente e moeda', inv."number"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'invoice_consistency';
    END IF;
    SELECT coalesce(sum("totalMinor"), 0) INTO credited FROM "Invoice"
     WHERE "creditNoteOfId" = orig.id AND "organizationId" = orig."organizationId" AND "status" NOT IN ('DRAFT', 'VOID');
    IF credited > orig."totalMinor" THEN
      RAISE EXCEPTION 'notas de crédito (%) acima do total da fatura % (%)', credited, orig."number", orig."totalMinor"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'invoice_consistency';
    END IF;
  END IF;
END $$;

CREATE FUNCTION "trg_invoice_consistency"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_TABLE_NAME = 'Invoice' THEN
    PERFORM assert_invoice_consistent(NEW.id);
  ELSIF TG_TABLE_NAME = 'InvoiceLine' THEN
    IF TG_OP <> 'DELETE' THEN PERFORM assert_invoice_consistent(NEW."invoiceId"); END IF;
    IF TG_OP <> 'INSERT' THEN PERFORM assert_invoice_consistent(OLD."invoiceId"); END IF;
  ELSIF NEW."invoiceId" IS NOT NULL THEN -- LedgerEntry
    PERFORM assert_invoice_consistent(NEW."invoiceId");
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "Invoice_consistent" AFTER INSERT OR UPDATE ON "Invoice"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_invoice_consistency();
CREATE CONSTRAINT TRIGGER "InvoiceLine_consistent" AFTER INSERT OR UPDATE OR DELETE ON "InvoiceLine"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_invoice_consistency();
CREATE CONSTRAINT TRIGGER "LedgerEntry_invoice_consistent" AFTER INSERT ON "LedgerEntry"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_invoice_consistency();

-- Pagamento no COMMIT: reembolsado = soma dos reembolsos concluídos; moedas iguais às da fatura
-- e dos reembolsos.
CREATE FUNCTION "assert_payment_consistent"(p_payment_id text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  pay "Payment"%ROWTYPE;
  refunded bigint;
BEGIN
  SELECT * INTO pay FROM "Payment" WHERE id = p_payment_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF pay."invoiceId" IS NOT NULL AND EXISTS (SELECT 1 FROM "Invoice" WHERE id = pay."invoiceId" AND "organizationId" = pay."organizationId" AND "currency" <> pay."currency") THEN
    RAISE EXCEPTION 'pagamento %: moeda diferente da fatura', pay.id USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_consistency';
  END IF;
  IF EXISTS (SELECT 1 FROM "Refund" WHERE "paymentId" = pay.id AND "organizationId" = pay."organizationId" AND "currency" <> pay."currency") THEN
    RAISE EXCEPTION 'pagamento %: reembolso noutra moeda', pay.id USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_consistency';
  END IF;
  SELECT coalesce(sum("amountMinor"), 0) INTO refunded FROM "Refund"
   WHERE "paymentId" = pay.id AND "organizationId" = pay."organizationId" AND "status" = 'COMPLETED';
  IF refunded <> pay."refundedMinor" THEN
    RAISE EXCEPTION 'pagamento %: reembolsado % mas os reembolsos concluídos somam %', pay.id, pay."refundedMinor", refunded
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_consistency';
  END IF;
END $$;

CREATE FUNCTION "trg_payment_consistency"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_TABLE_NAME = 'Payment' THEN
    PERFORM assert_payment_consistent(NEW.id);
  ELSE
    IF TG_OP <> 'DELETE' THEN PERFORM assert_payment_consistent(NEW."paymentId"); END IF;
    IF TG_OP <> 'INSERT' THEN PERFORM assert_payment_consistent(OLD."paymentId"); END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "Payment_consistent" AFTER INSERT OR UPDATE ON "Payment"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_payment_consistency();
CREATE CONSTRAINT TRIGGER "Refund_payment_consistent" AFTER INSERT OR UPDATE OR DELETE ON "Refund"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trg_payment_consistency();

-- ============================================================================================
-- 5. Quem executa as funções
-- ============================================================================================
-- Por omissão o Postgres dá EXECUTE a PUBLIC. Retira-se em todas as funções do projecto (as das
-- extensões ficam como estão) e a aplicação recebe só as que usa. As funções dos triggers não
-- precisam de EXECUTE de quem escreve na tabela. Repetido em deploy/postgres/app-privileges.sql.
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION app_current_org(), app_set_tenant(text, text), app_user_memberships(text),
  app_user_client_links(text), app_create_organization(text, text, text) TO versaostudio_app;
