-- Migração 017 (ADR-039): salários definidos e autorizados pelo titular; sem comissões.
--   1. StaffSalary: o salário de cada membro (valor a creditar), definido pelo titular, com histórico só de
--      acrescentar. Cada mudança é uma linha nova com o mês a partir do qual conta.
--   2. Payable: um salário é uma conta a pagar do tipo SALARY ligada ao membro e ao mês. Só existe autorizada pelo
--      titular, com o valor do salário em vigor nesse mês, uma vez por membro e por mês (a não ser cancelada).
--      O gestor financeiro credita e marca como pago, como qualquer conta.
--   3. SalesTarget."commissionBps" fica a 0 por omissão: a app deixa de a escrever e de a ler. A coluna não sai (seria
--      destrutivo e a versão anterior da app ainda a escreve).
--   4. A permissão payroll:manage passa a poder conceder-se (catálogo de Membership).
-- Só acrescenta: 1 tabela, 2 colunas, 1 índice único, 2 funções e 5 triggers. Não escreve em nenhum dado.
-- Rollback: docs/migrations/017-salarios.md.

-- ============================================================================================
-- 1. Salários
-- ============================================================================================
CREATE TABLE "StaffSalary" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "effectiveFrom" DATE NOT NULL,
    "setById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffSalary_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StaffSalary_organizationId_userId_effectiveFrom_idx" ON "StaffSalary"("organizationId", "userId", "effectiveFrom");

ALTER TABLE "StaffSalary" ADD CONSTRAINT "StaffSalary_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffSalary" ADD CONSTRAINT "StaffSalary_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "StaffSalary" ADD CONSTRAINT "StaffSalary_setById_fkey" FOREIGN KEY ("setById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "StaffSalary" ADD CONSTRAINT "staff_salary_values"
  CHECK ("amountMinor" > 0 AND extract(day FROM "effectiveFrom") = 1);
-- Dinheiro e moeda, com os nomes que tests/db/schema.test.ts procura.
ALTER TABLE "StaffSalary" ADD CONSTRAINT "StaffSalary_amountMinor_nonnegative" CHECK ("amountMinor" >= 0);
ALTER TABLE "StaffSalary" ADD CONSTRAINT "StaffSalary_currency_iso4217" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "StaffSalary" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StaffSalary" FORCE ROW LEVEL SECURITY;
CREATE POLICY "StaffSalary_tenant_isolation" ON "StaffSalary" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

-- Só de acrescentar (como o AuditLog): sem UPDATE, DELETE nem TRUNCATE. Repetido em deploy/postgres/app-privileges.sql
-- (o ciclo das tabelas com *_append_only_row).
REVOKE UPDATE, DELETE, TRUNCATE ON "StaffSalary" FROM versaostudio_app;
CREATE TRIGGER "StaffSalary_append_only_row" BEFORE UPDATE OR DELETE ON "StaffSalary" FOR EACH ROW EXECUTE FUNCTION "append_only_guard"();
CREATE TRIGGER "StaffSalary_append_only_truncate" BEFORE TRUNCATE ON "StaffSalary" FOR EACH STATEMENT EXECUTE FUNCTION "append_only_guard"();

-- Quem define é o utilizador da sessão, com payroll:manage (o titular); o salário é de um membro activo da equipa.
-- A base escreve a hora (com o relógio, não o início da transacção: duas mudanças nunca ficam empatadas).
CREATE FUNCTION "staff_salary_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := business_actor(NEW."organizationId");
  v_role text;
BEGIN
  IF NEW."setById" IS DISTINCT FROM v_user
     OR NOT business_can(NEW."organizationId", v_user, 'payroll:manage', ARRAY['OWNER']) THEN
    RAISE EXCEPTION 'StaffSalary: definido pelo titular (ou quem tenha payroll:manage), em nome do utilizador da sessão'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'staff_salary_setter';
  END IF;
  v_role := team_member_role(NEW."organizationId", NEW."userId")::text;
  IF v_role IS NULL OR v_role = 'CLIENT' THEN
    RAISE EXCEPTION 'StaffSalary: o salário é de um membro activo da equipa'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'staff_salary_member';
  END IF;
  NEW."createdAt" := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER "StaffSalary_guard" BEFORE INSERT ON "StaffSalary" FOR EACH ROW EXECUTE FUNCTION "staff_salary_guard"();

-- ============================================================================================
-- 2. Salários nas contas a pagar
-- ============================================================================================
ALTER TABLE "Payable" ADD COLUMN "payeeUserId" TEXT;
ALTER TABLE "Payable" ADD COLUMN "salaryMonth" DATE;
ALTER TABLE "Payable" ADD CONSTRAINT "Payable_payeeUserId_fkey" FOREIGN KEY ("payeeUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- Um salário diz de quem e de que mês; as outras contas não.
ALTER TABLE "Payable" ADD CONSTRAINT "payable_salary_fields"
  CHECK ((("kind" = 'SALARY') = ("payeeUserId" IS NOT NULL))
     AND (("kind" = 'SALARY') = ("salaryMonth" IS NOT NULL))
     AND ("salaryMonth" IS NULL OR extract(day FROM "salaryMonth") = 1));
-- Uma vez por membro e por mês; cancelado, pode autorizar-se de novo.
CREATE UNIQUE INDEX "Payable_salary_once" ON "Payable"("organizationId", "payeeUserId", "salaryMonth")
  WHERE "kind" = 'SALARY' AND "status" <> 'CANCELLED';

-- Corre depois de Payable_guard (ordem alfabética), que já confirmou o utilizador da sessão e payable:manage.
--   INSERT de um salário: payroll:manage (o titular), membro activo, valor e moeda iguais ao salário em vigor no mês.
--   UPDATE: o membro e o mês não mudam (o resto, Payable_guard).
CREATE FUNCTION "payable_salary_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
  v_role text;
  v_amount bigint;
  v_currency text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."payeeUserId" IS DISTINCT FROM OLD."payeeUserId" OR NEW."salaryMonth" IS DISTINCT FROM OLD."salaryMonth" THEN
      RAISE EXCEPTION 'Payable %: o membro e o mês de um salário não mudam', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payable_salary_immutable';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."kind" <> 'SALARY' THEN
    RETURN NEW;
  END IF;
  IF v_user IS NULL OR NOT business_can(NEW."organizationId", v_user, 'payroll:manage', ARRAY['OWNER']) THEN
    RAISE EXCEPTION 'Payable: um salário só existe autorizado pelo titular (ou quem tenha payroll:manage)'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'payable_salary_authorizer';
  END IF;
  v_role := team_member_role(NEW."organizationId", NEW."payeeUserId")::text;
  IF v_role IS NULL OR v_role = 'CLIENT' THEN
    RAISE EXCEPTION 'Payable: o salário é de um membro activo da equipa'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payable_salary_member';
  END IF;
  SELECT s."amountMinor", s."currency" INTO v_amount, v_currency
    FROM "StaffSalary" s
   WHERE s."organizationId" = NEW."organizationId" AND s."userId" = NEW."payeeUserId" AND s."effectiveFrom" <= NEW."salaryMonth"
   ORDER BY s."effectiveFrom" DESC, s."createdAt" DESC
   LIMIT 1;
  IF v_amount IS NULL OR v_amount <> NEW."amountMinor" OR v_currency <> NEW."currency" THEN
    RAISE EXCEPTION 'Payable: o valor de um salário é o definido pelo titular para esse mês'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payable_salary_amount';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Payable_salary_guard" BEFORE INSERT OR UPDATE ON "Payable" FOR EACH ROW EXECUTE FUNCTION "payable_salary_guard"();

-- ============================================================================================
-- 3. Sem comissões
-- ============================================================================================
ALTER TABLE "SalesTarget" ALTER COLUMN "commissionBps" SET DEFAULT 0;

-- ============================================================================================
-- 4. Actualização automática (ADR-038) e concessões pontuais
-- ============================================================================================
CREATE TRIGGER "StaffSalary_panel_change" AFTER INSERT OR UPDATE OR DELETE ON "StaffSalary" FOR EACH ROW EXECUTE FUNCTION "panel_change_notify"();

ALTER TABLE "Membership" DROP CONSTRAINT "Membership_granted_permissions_known";
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_granted_permissions_known" CHECK (
  "grantedPermissions" <@ ARRAY[
    'org:read', 'org:update', 'org:delete', 'user:read', 'user:invite', 'user:update',
    'user:change_role', 'user:deactivate', 'user:reset_mfa', 'session:revoke_any', 'lead:read', 'lead:create',
    'lead:update', 'lead:assign', 'lead:delete', 'client:read', 'client:create', 'client:update',
    'client:delete', 'proposal:read', 'proposal:create', 'proposal:send', 'proposal:delete', 'booking:read',
    'booking:create', 'booking:update', 'booking:confirm', 'booking:cancel', 'booking:reschedule', 'production:read',
    'production:update', 'production:assign', 'resource:read', 'resource:manage', 'availability:manage', 'invoice:read',
    'invoice:create', 'invoice:issue', 'invoice:void', 'payment:read', 'payment:refund', 'payment:override',
    'ledger:read', 'reconciliation:run', 'price:read', 'price:manage', 'deliverable:read', 'deliverable:create',
    'deliverable:publish', 'deliverable:delete', 'deliverable:release', 'file:upload', 'file:download', 'file:delete',
    'file:read', 'file:update', 'file:purge', 'file:release_unscanned', 'file_category:manage', 'content:read',
    'content:create', 'content:publish', 'content:delete', 'campaign:read', 'campaign:create', 'campaign:update',
    'campaign:launch', 'post:read', 'post:create', 'post:approve', 'post:publish', 'project:read',
    'project:create', 'project:update', 'project:deploy', 'domain:manage', 'audit:read', 'analytics:read',
    'analytics:financial', 'deletion:approve', 'finance:amounts', 'panel:supervise', 'task:read', 'task:assign',
    'task:update', 'activity:log', 'activity:read_team', 'report:create', 'report:read', 'approval:decide',
    'expense:create', 'expense:read', 'expense:approve', 'time:log', 'time:read', 'production:budget',
    'payable:manage', 'sales:target', 'content:request', 'payroll:manage'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);

-- Nenhuma destas funções é da aplicação (os triggers chamam-nas); deploy/postgres/app-privileges.sql repete.
REVOKE ALL ON FUNCTION "staff_salary_guard"(), "payable_salary_guard"() FROM PUBLIC;
