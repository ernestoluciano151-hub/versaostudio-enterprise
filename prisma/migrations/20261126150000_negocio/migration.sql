-- Migração 014 (ADR-036, Fase 7 do ADR-034): negócio. Contas a pagar; metas e comissões dos comerciais; a etapa
-- «Negociação» e a data de fecho dos negócios; as etapas Ideia, Copy e Design/Vídeo das publicações e a ligação à
-- peça aprovada; pedidos de peças ao Produtor; o stub do VN INVOICE; as permissões payable:manage, sales:target e
-- content:request. Só acrescenta: 2 enums, valores novos em 5 enums, 2 tabelas, 3 colunas, CHECKs, RLS, guardas.
-- Rollback: docs/migrations/014-negocio.md.

-- ============================================================================================
-- 1. Tabelas (geradas pelo prisma migrate diff)
-- ============================================================================================
-- CreateEnum
CREATE TYPE "PayableKind" AS ENUM ('SUPPLIER', 'FREELANCER', 'SALARY');

-- CreateEnum
CREATE TYPE "PayableStatus" AS ENUM ('OPEN', 'PAID', 'CANCELLED');

-- AlterEnum
ALTER TYPE "LeadStatus" ADD VALUE 'NEGOTIATION' AFTER 'PROPOSAL_SENT';

-- AlterEnum

ALTER TYPE "PostStatus" ADD VALUE 'IDEA' BEFORE 'PENDING_APPROVAL';
ALTER TYPE "PostStatus" ADD VALUE 'COPY' BEFORE 'PENDING_APPROVAL';
ALTER TYPE "PostStatus" ADD VALUE 'DESIGN' BEFORE 'PENDING_APPROVAL';

-- AlterEnum
ALTER TYPE "TaskSource" ADD VALUE 'CONTENT_REQUEST';

-- AlterEnum

ALTER TYPE "TeamActivityKind" ADD VALUE 'LEAD_STAGE';
ALTER TYPE "TeamActivityKind" ADD VALUE 'POST_STATUS';

-- AlterEnum
ALTER TYPE "TeamNotificationKind" ADD VALUE 'SALES_TARGET';

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "vnInvoiceId" TEXT;

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "closedAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "SocialMediaPost" ADD COLUMN     "editJobId" TEXT;

-- CreateTable
CREATE TABLE "Payable" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" "PayableKind" NOT NULL,
    "payee" TEXT NOT NULL,
    "description" TEXT,
    "amountMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "dueOn" DATE NOT NULL,
    "projectId" TEXT,
    "status" "PayableStatus" NOT NULL DEFAULT 'OPEN',
    "paidAt" TIMESTAMPTZ(3),
    "paidById" TEXT,
    "cancelledAt" TIMESTAMPTZ(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Payable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesTarget" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "targetMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "commissionBps" INTEGER NOT NULL,
    "setById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SalesTarget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Payable_organizationId_status_dueOn_idx" ON "Payable"("organizationId", "status", "dueOn");

-- CreateIndex
CREATE INDEX "Payable_organizationId_projectId_idx" ON "Payable"("organizationId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "Payable_organizationId_id_key" ON "Payable"("organizationId", "id");

-- CreateIndex
CREATE INDEX "SalesTarget_organizationId_month_idx" ON "SalesTarget"("organizationId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "SalesTarget_organizationId_userId_month_key" ON "SalesTarget"("organizationId", "userId", "month");

-- CreateIndex
CREATE INDEX "Lead_organizationId_ownerId_status_idx" ON "Lead"("organizationId", "ownerId", "status");

-- CreateIndex
CREATE INDEX "SocialMediaPost_organizationId_editJobId_idx" ON "SocialMediaPost"("organizationId", "editJobId");

-- AddForeignKey
ALTER TABLE "SocialMediaPost" ADD CONSTRAINT "SocialMediaPost_organizationId_editJobId_fkey" FOREIGN KEY ("organizationId", "editJobId") REFERENCES "EditJob"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payable" ADD CONSTRAINT "Payable_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payable" ADD CONSTRAINT "Payable_organizationId_projectId_fkey" FOREIGN KEY ("organizationId", "projectId") REFERENCES "Project"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payable" ADD CONSTRAINT "Payable_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Payable" ADD CONSTRAINT "Payable_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SalesTarget" ADD CONSTRAINT "SalesTarget_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesTarget" ADD CONSTRAINT "SalesTarget_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SalesTarget" ADD CONSTRAINT "SalesTarget_setById_fkey" FOREIGN KEY ("setById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ============================================================================================
-- 2. Dados existentes e CHECKs
-- ============================================================================================
-- Os negócios já fechados ficam com a data de fecho que se conhece (a da conversão, ou a última alteração).
UPDATE "Lead" SET "closedAt" = COALESCE("convertedAt", "updatedAt") WHERE "status"::text IN ('WON', 'LOST');
ALTER TABLE "Lead" ADD CONSTRAINT "lead_closed_at"
  CHECK (("status"::text IN ('WON', 'LOST')) = ("closedAt" IS NOT NULL));

-- Os estados comparam-se como texto: um valor acrescentado nesta migração não se usa na mesma transacção.
ALTER TABLE "SocialMediaPost" ADD CONSTRAINT "post_values"
  CHECK (char_length(btrim("caption")) BETWEEN 1 AND 2200
     AND cardinality("hashtags") <= 30
     AND "impressions" >= 0 AND "reach" >= 0 AND "engagements" >= 0 AND "clicks" >= 0 AND "saves" >= 0 AND "shares" >= 0
     AND ("externalUrl" IS NULL OR (char_length("externalUrl") <= 500 AND "externalUrl" ~ '^https://'))
     AND ("status"::text <> 'SCHEDULED' OR "scheduledFor" IS NOT NULL)
     AND ("status"::text <> 'PUBLISHED' OR "publishedAt" IS NOT NULL));

ALTER TABLE "Activity" ADD CONSTRAINT "activity_text"
  CHECK (char_length(btrim("subject")) BETWEEN 1 AND 200
     AND ("notes" IS NULL OR char_length("notes") BETWEEN 1 AND 2000));

ALTER TABLE "Payable" ADD CONSTRAINT "payable_values"
  CHECK (char_length(btrim("payee")) BETWEEN 1 AND 200
     AND ("description" IS NULL OR char_length(btrim("description")) BETWEEN 1 AND 500)
     AND "amountMinor" > 0
     AND (("status" = 'PAID') = ("paidAt" IS NOT NULL AND "paidById" IS NOT NULL))
     AND (("status" = 'CANCELLED') = ("cancelledAt" IS NOT NULL)));
-- Dinheiro e moeda, com os nomes que tests/db/schema.test.ts procura.
ALTER TABLE "Payable" ADD CONSTRAINT "Payable_amountMinor_nonnegative" CHECK ("amountMinor" >= 0);
ALTER TABLE "Payable" ADD CONSTRAINT "Payable_currency_iso4217" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "SalesTarget" ADD CONSTRAINT "sales_target_values"
  CHECK (extract(day FROM "month") = 1 AND "commissionBps" BETWEEN 0 AND 10000);
ALTER TABLE "SalesTarget" ADD CONSTRAINT "SalesTarget_targetMinor_nonnegative" CHECK ("targetMinor" >= 0);
ALTER TABLE "SalesTarget" ADD CONSTRAINT "SalesTarget_currency_iso4217" CHECK ("currency" ~ '^[A-Z]{3}$');

-- ============================================================================================
-- 3. RLS e privilégios
-- ============================================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Payable', 'SalesTarget'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO versaostudio_app USING ("organizationId" = app_current_org()) '
                   'WITH CHECK ("organizationId" = app_current_org())', t || '_tenant_isolation', t);
  END LOOP;
END $$;
-- Contas a pagar e metas cancelam-se ou mudam, não se apagam; os follow-ups são histórico (fecham-se). Repetido em
-- deploy/postgres/app-privileges.sql.
REVOKE DELETE, TRUNCATE ON "Payable", "SalesTarget", "Activity" FROM versaostudio_app;

-- ============================================================================================
-- 4. Guardas
-- ============================================================================================
-- Quem age é o utilizador da sessão, membro activo (team_current_user, team_member_role: migração 011).
CREATE FUNCTION "business_actor"(p_org text) RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
BEGIN
  IF v_user IS NULL OR team_member_role(p_org, v_user) IS NULL THEN
    RAISE EXCEPTION 'Negócio: só um membro activo da equipa, com sessão, escreve aqui'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'business_actor';
  END IF;
  RETURN v_user;
END $$;

-- Defesa em profundidade (como as despesas na 011): além de ser da equipa, quem escreve tem o papel que traz a
-- permissão (rbac.md) ou recebeu-a como concessão pontual. A aplicação já o verifica; a base recusa quem lhe passe à frente.
CREATE FUNCTION "business_can"(p_org text, p_user text, p_perm text, p_roles text[]) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM "Membership" m JOIN "User" u ON u.id = m."userId"
       WHERE m."organizationId" = p_org AND m."userId" = p_user AND m."isActive" AND u."deletedAt" IS NULL
         AND (m."role"::text = ANY (p_roles) OR p_perm = ANY (m."grantedPermissions")))
  $$;

-- Negócios: a base escreve a data de fecho ao passar a ganho ou perdido e limpa-a ao reabrir.
CREATE FUNCTION "lead_closed_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."status"::text IN ('WON', 'LOST') THEN
    IF TG_OP = 'INSERT' OR NEW."status" IS DISTINCT FROM OLD."status" THEN
      NEW."closedAt" := now();
    ELSE
      NEW."closedAt" := OLD."closedAt";
    END IF;
  ELSE
    NEW."closedAt" := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Lead_closed_guard" BEFORE INSERT OR UPDATE ON "Lead" FOR EACH ROW EXECUTE FUNCTION "lead_closed_guard"();

-- Follow-ups: cada um marca os seus e fecha-os em seu nome; fecham-se uma vez (a base escreve a data) e não mudam.
CREATE FUNCTION "activity_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := business_actor(NEW."organizationId");
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."userId" IS DISTINCT FROM v_user OR NEW."doneAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Activity: marcada pelo utilizador da sessão, por fazer'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'activity_insert';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."type" IS DISTINCT FROM OLD."type" OR NEW."subject" IS DISTINCT FROM OLD."subject"
     OR NEW."notes" IS DISTINCT FROM OLD."notes" OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt"
     OR NEW."leadId" IS DISTINCT FROM OLD."leadId" OR NEW."clientId" IS DISTINCT FROM OLD."clientId"
     OR NEW."userId" IS DISTINCT FROM OLD."userId" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR OLD."doneAt" IS NOT NULL OR NEW."doneAt" IS NULL THEN
    RAISE EXCEPTION 'Activity %: não muda; fecha-se uma vez', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'activity_immutable';
  END IF;
  IF v_user <> OLD."userId" THEN
    RAISE EXCEPTION 'Activity %: só quem a marcou a fecha', OLD."id"
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'activity_owner';
  END IF;
  NEW."doneAt" := now();
  RETURN NEW;
END $$;
CREATE TRIGGER "Activity_guard" BEFORE INSERT OR UPDATE ON "Activity" FOR EACH ROW EXECUTE FUNCTION "activity_guard"();

-- Etapa de uma publicação: Ideia (e DRAFT) 1, Copy 2, Design 3, Aprovação 4, Aprovada 5, Agendada 6, Publicada 7.
CREATE FUNCTION "post_stage_rank"(p text) RETURNS integer
  LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp
  AS $$
    SELECT CASE p WHEN 'DRAFT' THEN 1 WHEN 'IDEA' THEN 1 WHEN 'COPY' THEN 2 WHEN 'DESIGN' THEN 3
                  WHEN 'PENDING_APPROVAL' THEN 4 WHEN 'APPROVED' THEN 5 WHEN 'SCHEDULED' THEN 6 WHEN 'PUBLISHED' THEN 7 END
  $$;

-- Publicações.
--   INSERT: criada pelo utilizador da sessão, como ideia, sem métricas; ou já agendada (data futura) a partir de uma
--           peça aprovada e enviada ao conteúdo (Fase 6), e então quem agenda fica como quem aprovou.
--   UPDATE: quem criou, quando e a peça não mudam; arquivada não muda. O estado avança um passo, recua enquanto não
--           foi aprovada, sai de agendada para aprovada, ou arquiva. A base escreve quem aprovou. O texto muda só
--           antes da aprovação; a data só em aprovada ou agendada (futura); as métricas e o endereço só publicada.
CREATE FUNCTION "post_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := business_actor(NEW."organizationId");
  v_old integer;
  v_new integer := post_stage_rank(NEW."status"::text);
  v_perm text;
BEGIN
  -- Criar e rever: post:create; aprovar (ou desagendar): post:approve; agendar, publicar e métricas: post:publish.
  v_perm := CASE
    WHEN TG_OP = 'INSERT' AND NEW."status"::text = 'SCHEDULED' THEN 'post:publish'
    WHEN TG_OP = 'INSERT' THEN 'post:create'
    WHEN NEW."status" IS DISTINCT FROM OLD."status" AND NEW."status"::text = 'APPROVED' THEN 'post:approve'
    WHEN NEW."status"::text IN ('SCHEDULED', 'PUBLISHED') THEN 'post:publish'
    ELSE 'post:create' END;
  IF NOT business_can(NEW."organizationId", v_user, v_perm, ARRAY['OWNER', 'ADMIN', 'CONTENT_MANAGER']) THEN
    RAISE EXCEPTION 'SocialMediaPost: o seu papel não tem %', v_perm
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'post_permission';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."createdById" IS DISTINCT FROM v_user OR NEW."publishedAt" IS NOT NULL OR NEW."externalUrl" IS NOT NULL
       OR NEW."impressions" <> 0 OR NEW."reach" <> 0 OR NEW."engagements" <> 0 OR NEW."clicks" <> 0
       OR NEW."saves" <> 0 OR NEW."shares" <> 0 THEN
      RAISE EXCEPTION 'SocialMediaPost: criada pelo utilizador da sessão, sem métricas'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'post_insert';
    END IF;
    IF NEW."status"::text IN ('IDEA', 'DRAFT') AND NEW."editJobId" IS NULL AND NEW."scheduledFor" IS NULL THEN
      NEW."approvedById" := NULL;
    ELSIF NEW."status"::text = 'SCHEDULED' AND NEW."editJobId" IS NOT NULL AND NEW."scheduledFor" > now() AND EXISTS (
            SELECT 1 FROM "EditJob" j WHERE j."organizationId" = NEW."organizationId" AND j."id" = NEW."editJobId"
               AND j."status" = 'APPROVED' AND j."sentToContentAt" IS NOT NULL) THEN
      NEW."approvedById" := v_user;
    ELSE
      RAISE EXCEPTION 'SocialMediaPost: nasce como ideia, ou agendada (data futura) a partir de uma peça aprovada e enviada ao conteúdo'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'post_insert_stage';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;

  v_old := post_stage_rank(OLD."status"::text);
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR NEW."editJobId" IS DISTINCT FROM OLD."editJobId" THEN
    RAISE EXCEPTION 'SocialMediaPost %: quem criou, quando e a peça não mudam', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'post_immutable';
  END IF;
  IF OLD."status"::text = 'ARCHIVED' THEN
    RAISE EXCEPTION 'SocialMediaPost %: arquivada, não muda', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'post_archived';
  END IF;

  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NOT (NEW."status"::text = 'ARCHIVED'
            OR (v_old IS NOT NULL AND v_new = v_old + 1)
            OR (OLD."status"::text = 'DRAFT' AND NEW."status"::text = 'IDEA')
            OR (v_old IS NOT NULL AND v_new IS NOT NULL AND v_new < v_old AND v_old <= 4)
            OR (OLD."status"::text = 'SCHEDULED' AND NEW."status"::text = 'APPROVED')) THEN
      RAISE EXCEPTION 'SocialMediaPost %: de % não se passa a %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'post_transition';
    END IF;
    IF NEW."status"::text = 'SCHEDULED' AND (NEW."scheduledFor" IS NULL OR NEW."scheduledFor" <= now()) THEN
      RAISE EXCEPTION 'SocialMediaPost %: agenda-se para uma data futura', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'post_schedule';
    END IF;
    IF NEW."status"::text = 'PUBLISHED' THEN
      -- A coluna tem milissegundos e arredonda; compara-se com now() arredondado da mesma maneira (senão, metade
      -- das vezes, now() guardado ficava «no futuro» por menos de um milissegundo).
      NEW."publishedAt" := COALESCE(NEW."publishedAt", now()::timestamptz(3));
      IF NEW."publishedAt" > now()::timestamptz(3) THEN
        RAISE EXCEPTION 'SocialMediaPost %: a data de publicação não é futura', OLD."id"
          USING ERRCODE = 'check_violation', CONSTRAINT = 'post_published_at';
      END IF;
    END IF;
  END IF;

  -- Quem aprovou: escreve-o a base, ao aprovar; recuar para antes da aprovação limpa-o.
  IF NEW."status"::text = 'APPROVED' AND OLD."status"::text = 'PENDING_APPROVAL' THEN
    NEW."approvedById" := v_user;
  ELSIF v_new IS NOT NULL AND v_new <= 4 THEN
    NEW."approvedById" := NULL;
  ELSE
    NEW."approvedById" := OLD."approvedById";
  END IF;

  IF (NEW."caption" IS DISTINCT FROM OLD."caption" OR NEW."hashtags" IS DISTINCT FROM OLD."hashtags"
      OR NEW."platform" IS DISTINCT FROM OLD."platform" OR NEW."format" IS DISTINCT FROM OLD."format"
      OR NEW."clientId" IS DISTINCT FROM OLD."clientId" OR NEW."campaignId" IS DISTINCT FROM OLD."campaignId"
      OR NEW."contentPlanId" IS DISTINCT FROM OLD."contentPlanId" OR NEW."mediaKeys" IS DISTINCT FROM OLD."mediaKeys")
     AND (v_old IS NULL OR v_old > 4) THEN
    RAISE EXCEPTION 'SocialMediaPost %: o texto e a rede mudam só antes da aprovação', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'post_content_locked';
  END IF;
  IF NEW."scheduledFor" IS DISTINCT FROM OLD."scheduledFor"
     AND (NEW."status"::text NOT IN ('APPROVED', 'SCHEDULED') OR (NEW."scheduledFor" IS NOT NULL AND NEW."scheduledFor" <= now())) THEN
    RAISE EXCEPTION 'SocialMediaPost %: a data muda só aprovada ou agendada, e para o futuro', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'post_schedule';
  END IF;
  IF OLD."status"::text = 'PUBLISHED' AND NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt" THEN
    RAISE EXCEPTION 'SocialMediaPost %: a data de publicação não muda', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'post_published_at';
  END IF;
  IF (NEW."impressions" IS DISTINCT FROM OLD."impressions" OR NEW."reach" IS DISTINCT FROM OLD."reach"
      OR NEW."engagements" IS DISTINCT FROM OLD."engagements" OR NEW."clicks" IS DISTINCT FROM OLD."clicks"
      OR NEW."saves" IS DISTINCT FROM OLD."saves" OR NEW."shares" IS DISTINCT FROM OLD."shares"
      OR NEW."externalUrl" IS DISTINCT FROM OLD."externalUrl")
     AND NOT (OLD."status"::text = 'PUBLISHED' AND NEW."status"::text = 'PUBLISHED')
     AND NOT (NEW."status"::text = 'PUBLISHED' AND OLD."status"::text = 'SCHEDULED'
              AND NEW."impressions" = 0 AND NEW."reach" = 0 AND NEW."engagements" = 0 AND NEW."clicks" = 0
              AND NEW."saves" = 0 AND NEW."shares" = 0) THEN
    RAISE EXCEPTION 'SocialMediaPost %: as métricas e o endereço público só numa publicação publicada', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'post_metrics';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SocialMediaPost_guard" BEFORE INSERT OR UPDATE ON "SocialMediaPost" FOR EACH ROW EXECUTE FUNCTION "post_guard"();

-- Pedido de peça (content:request): uma tarefa para um Produtor activo, a partir de uma publicação ainda em curso.
-- Depois, o Produtor reatribui-a (task_guard da 011).
CREATE FUNCTION "task_content_request_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."source"::text = 'CONTENT_REQUEST' THEN
    IF NOT business_can(NEW."organizationId", team_current_user(), 'content:request', ARRAY['OWNER', 'CONTENT_MANAGER']) THEN
      RAISE EXCEPTION 'Task: pedir peças exige content:request'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'task_content_request_permission';
    END IF;
    IF NEW."assigneeId" IS NULL OR team_member_role(NEW."organizationId", NEW."assigneeId")::text IS DISTINCT FROM 'PRODUCER' THEN
      RAISE EXCEPTION 'Task: um pedido de peça vai a um Produtor activo'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'task_content_request_producer';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "SocialMediaPost" p WHERE p."organizationId" = NEW."organizationId" AND p."id" = NEW."sourceId"
                      AND p."status"::text NOT IN ('PUBLISHED', 'ARCHIVED', 'FAILED')) THEN
      RAISE EXCEPTION 'Task: um pedido de peça parte de uma publicação em curso desta organização'
        USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'task_content_request_post';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Task_content_request_guard" BEFORE INSERT ON "Task" FOR EACH ROW EXECUTE FUNCTION "task_content_request_guard"();

-- Contas a pagar: registadas e pagas pelo utilizador da sessão; o valor, o beneficiário e o vencimento não mudam;
-- uma conta aberta paga-se ou cancela-se, uma vez (a base escreve as datas).
CREATE FUNCTION "payable_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := business_actor(NEW."organizationId");
BEGIN
  IF NOT business_can(NEW."organizationId", v_user, 'payable:manage', ARRAY['OWNER', 'FINANCE_MANAGER']) THEN
    RAISE EXCEPTION 'Payable: só o titular e o gestor financeiro (ou quem tenha payable:manage)'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'payable_manager';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."createdById" IS DISTINCT FROM v_user OR NEW."status" <> 'OPEN' OR NEW."paidAt" IS NOT NULL
       OR NEW."paidById" IS NOT NULL OR NEW."cancelledAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Payable: registada pelo utilizador da sessão, em aberto'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'payable_insert';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."payee" IS DISTINCT FROM OLD."payee"
     OR NEW."description" IS DISTINCT FROM OLD."description" OR NEW."amountMinor" IS DISTINCT FROM OLD."amountMinor"
     OR NEW."currency" IS DISTINCT FROM OLD."currency" OR NEW."dueOn" IS DISTINCT FROM OLD."dueOn"
     OR NEW."projectId" IS DISTINCT FROM OLD."projectId" OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" OR OLD."status" <> 'OPEN' OR NEW."status" = 'OPEN' THEN
    RAISE EXCEPTION 'Payable %: não muda; uma conta aberta paga-se ou cancela-se, uma vez', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payable_immutable';
  END IF;
  IF NEW."status" = 'PAID' THEN
    IF NEW."paidById" IS DISTINCT FROM v_user THEN
      RAISE EXCEPTION 'Payable %: paga em nome do utilizador da sessão', OLD."id"
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'payable_payer';
    END IF;
    NEW."paidAt" := now();
    NEW."cancelledAt" := NULL;
  ELSE
    NEW."cancelledAt" := now();
    NEW."paidAt" := NULL;
    NEW."paidById" := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Payable_guard" BEFORE INSERT OR UPDATE ON "Payable" FOR EACH ROW EXECUTE FUNCTION "payable_guard"();

-- Metas: definidas pelo utilizador da sessão para um comercial activo; o comercial e o mês não mudam.
CREATE FUNCTION "sales_target_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := business_actor(NEW."organizationId");
BEGIN
  IF NEW."setById" IS DISTINCT FROM v_user
     OR NOT business_can(NEW."organizationId", v_user, 'sales:target', ARRAY['OWNER']) THEN
    RAISE EXCEPTION 'SalesTarget: definida pelo titular (ou quem tenha sales:target), em nome do utilizador da sessão'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'sales_target_setter';
  END IF;
  IF team_member_role(NEW."organizationId", NEW."userId")::text IS DISTINCT FROM 'SALES' THEN
    RAISE EXCEPTION 'SalesTarget: a meta é de um comercial activo'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_target_seller';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW."createdAt" := now();
  ELSIF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."userId" IS DISTINCT FROM OLD."userId" OR NEW."month" IS DISTINCT FROM OLD."month"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'SalesTarget %: o comercial e o mês não mudam', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_target_immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SalesTarget_guard" BEFORE INSERT OR UPDATE ON "SalesTarget" FOR EACH ROW EXECUTE FUNCTION "sales_target_guard"();

-- Nenhuma destas funções é da aplicação (os triggers chamam-nas); deploy/postgres/app-privileges.sql repete.
REVOKE ALL ON FUNCTION "business_actor"(text), "business_can"(text, text, text, text[]), "lead_closed_guard"(), "activity_guard"(), "post_stage_rank"(text),
  "post_guard"(), "task_content_request_guard"(), "payable_guard"(), "sales_target_guard"() FROM PUBLIC;

-- ============================================================================================
-- 5. Concessões pontuais: payable:manage, sales:target e content:request (ADR-036 N7) passam a poder conceder-se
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
    'payable:manage', 'sales:target', 'content:request'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);
