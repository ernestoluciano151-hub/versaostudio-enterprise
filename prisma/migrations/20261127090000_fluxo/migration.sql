-- Migração 015 (ADR-037, Fase 8 do ADR-034): fluxo automático entre painéis. Um negócio ganho dá no máximo um
-- projecto (Project.leadId); o histórico das fases de cada projecto (ProjectStageTransition), escrito só pela base;
-- a passagem automática a «Edição» quando uma sessão vai para edição; as notificações NEW_PROJECT e READY_TO_INVOICE.
-- Só acrescenta: 1 enum, 2 valores, 1 tabela, 1 coluna com índice único e FK, RLS, guardas e triggers.
-- Rollback: docs/migrations/015-fluxo.md.

-- ============================================================================================
-- 1. Tabelas (geradas pelo prisma migrate diff)
-- ============================================================================================
-- CreateEnum
CREATE TYPE "ProjectStageCause" AS ENUM ('CREATED', 'LEAD_WON', 'MANUAL', 'EDIT_SENT');

-- AlterEnum


ALTER TYPE "TeamNotificationKind" ADD VALUE 'NEW_PROJECT';
ALTER TYPE "TeamNotificationKind" ADD VALUE 'READY_TO_INVOICE';

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "leadId" TEXT;

-- CreateTable
CREATE TABLE "ProjectStageTransition" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "fromStatus" "ProjectStatus",
    "toStatus" "ProjectStatus" NOT NULL,
    "cause" "ProjectStageCause" NOT NULL,
    "actorId" TEXT,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectStageTransition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectStageTransition_organizationId_projectId_at_idx" ON "ProjectStageTransition"("organizationId", "projectId", "at");

-- CreateIndex
CREATE INDEX "ProjectStageTransition_organizationId_at_idx" ON "ProjectStageTransition"("organizationId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "Project_organizationId_leadId_key" ON "Project"("organizationId", "leadId");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_organizationId_leadId_fkey" FOREIGN KEY ("organizationId", "leadId") REFERENCES "Lead"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectStageTransition" ADD CONSTRAINT "ProjectStageTransition_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectStageTransition" ADD CONSTRAINT "ProjectStageTransition_organizationId_projectId_fkey" FOREIGN KEY ("organizationId", "projectId") REFERENCES "Project"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectStageTransition" ADD CONSTRAINT "ProjectStageTransition_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ============================================================================================
-- 2. RLS e privilégios
-- ============================================================================================
ALTER TABLE "ProjectStageTransition" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProjectStageTransition" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ProjectStageTransition_tenant_isolation" ON "ProjectStageTransition" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());
-- O histórico escreve-o só a base (project_stage_log); a app só lê. Só de acrescentar, como o AuditLog. Repetido em
-- deploy/postgres/app-privileges.sql.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "ProjectStageTransition" FROM versaostudio_app;
CREATE TRIGGER "ProjectStageTransition_append_only_row" BEFORE UPDATE OR DELETE ON "ProjectStageTransition"
  FOR EACH ROW EXECUTE FUNCTION "append_only_guard"();
CREATE TRIGGER "ProjectStageTransition_append_only_truncate" BEFORE TRUNCATE ON "ProjectStageTransition"
  FOR EACH STATEMENT EXECUTE FUNCTION "append_only_guard"();

-- ============================================================================================
-- 3. Guardas e fluxo
-- ============================================================================================
-- As seis fases do pipeline de produção, por ordem (ADR-034, domain/panels/command.ts). Os outros estados (no ar,
-- manutenção, fechado, cancelado) ficam fora: NULL.
CREATE FUNCTION "project_stage_rank"(p text) RETURNS integer
  LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp
  AS $$
    SELECT CASE p WHEN 'BRIEFING' THEN 1 WHEN 'PRE_PRODUCTION' THEN 2 WHEN 'PRODUCTION' THEN 3
                  WHEN 'POST_PRODUCTION' THEN 4 WHEN 'CLIENT_REVIEW' THEN 5 WHEN 'DELIVERED' THEN 6 END
  $$;

CREATE FUNCTION "project_stage_label"(p text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp
  AS $$
    SELECT CASE p WHEN 'BRIEFING' THEN 'Briefing' WHEN 'PRE_PRODUCTION' THEN 'Pré-produção' WHEN 'PRODUCTION' THEN 'Captação'
                  WHEN 'POST_PRODUCTION' THEN 'Edição' WHEN 'CLIENT_REVIEW' THEN 'Revisão' WHEN 'DELIVERED' THEN 'Entrega'
                  WHEN 'LIVE' THEN 'No ar' WHEN 'MAINTENANCE' THEN 'Manutenção' WHEN 'CLOSED' THEN 'Fechado'
                  WHEN 'CANCELLED' THEN 'Cancelado' ELSE p END
  $$;

-- Projectos.
--   INSERT com negócio: quem está na sessão tem project:create (OWNER, ADMIN, SALES, ou concessão); o negócio é
--           desta organização, ganho, não eliminado, já convertido no cliente do projecto; nasce em Briefing.
--   UPDATE: o negócio não muda. A fase muda com project:update (OWNER, ADMIN, PRODUCER, ou concessão), um passo nas
--           seis fases; ou, sem essa permissão, a passagem automática a Edição (edit_job_stage_flow), que só vale
--           de Briefing, Pré-produção ou Captação e com uma edição viva de uma sessão deste projecto.
CREATE FUNCTION "project_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
  v_old integer;
  v_new integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."leadId" IS NOT NULL THEN
      IF v_user IS NULL OR NOT business_can(NEW."organizationId", v_user, 'project:create', ARRAY['OWNER', 'ADMIN', 'SALES']) THEN
        RAISE EXCEPTION 'Project: passar um negócio à produção exige project:create'
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'project_from_lead_permission';
      END IF;
      IF NEW."status"::text <> 'BRIEFING' OR NOT EXISTS (
           SELECT 1 FROM "Lead" l WHERE l."organizationId" = NEW."organizationId" AND l."id" = NEW."leadId"
              AND l."status"::text = 'WON' AND l."deletedAt" IS NULL AND l."convertedClientId" = NEW."clientId") THEN
        RAISE EXCEPTION 'Project: nasce em Briefing de um negócio ganho desta organização, convertido no cliente do projecto'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'project_from_lead';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."leadId" IS DISTINCT FROM OLD."leadId" THEN
    RAISE EXCEPTION 'Project %: o negócio de origem não muda', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_lead_immutable';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    v_old := project_stage_rank(OLD."status"::text);
    v_new := project_stage_rank(NEW."status"::text);
    IF current_setting('app.stage_cause', true) = 'EDIT_SENT' THEN
      IF NEW."status"::text <> 'POST_PRODUCTION' OR v_old IS NULL OR v_old > 3 OR NOT EXISTS (
           SELECT 1 FROM "EditJob" j WHERE j."organizationId" = NEW."organizationId" AND j."projectId" = NEW."id"
              AND j."shootId" IS NOT NULL AND j."status"::text <> 'CANCELLED') THEN
        RAISE EXCEPTION 'Project %: a passagem automática é só a Edição, depois de uma sessão ir para edição', OLD."id"
          USING ERRCODE = 'check_violation', CONSTRAINT = 'project_stage_auto';
      END IF;
    ELSE
      IF v_user IS NULL OR NOT business_can(NEW."organizationId", v_user, 'project:update', ARRAY['OWNER', 'ADMIN', 'PRODUCER']) THEN
        RAISE EXCEPTION 'Project %: mudar a fase exige project:update', OLD."id"
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'project_stage_permission';
      END IF;
      IF v_old IS NOT NULL AND v_new IS NOT NULL AND abs(v_new - v_old) <> 1 THEN
        RAISE EXCEPTION 'Project %: a fase muda um passo de cada vez (de % para %)', OLD."id", OLD."status", NEW."status"
          USING ERRCODE = 'check_violation', CONSTRAINT = 'project_stage_step';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Project_guard" BEFORE INSERT OR UPDATE ON "Project" FOR EACH ROW EXECUTE FUNCTION "project_guard"();

-- Histórico e feed: depois de criar o projecto e de cada mudança de fase. Quem: o utilizador da sessão (NULL =
-- sistema). A causa: o negócio ganho, a passagem automática a Edição, ou a mão.
CREATE FUNCTION "project_stage_log"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
  v_cause text;
  v_summary text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."status" IS NOT DISTINCT FROM OLD."status" THEN
    RETURN NULL;
  END IF;
  v_cause := CASE
    WHEN TG_OP = 'INSERT' AND NEW."leadId" IS NOT NULL THEN 'LEAD_WON'
    WHEN TG_OP = 'INSERT' THEN 'CREATED'
    WHEN current_setting('app.stage_cause', true) = 'EDIT_SENT' THEN 'EDIT_SENT'
    ELSE 'MANUAL' END;
  INSERT INTO "ProjectStageTransition" ("id", "organizationId", "projectId", "fromStatus", "toStatus", "cause", "actorId")
    VALUES (gen_random_uuid()::text, NEW."organizationId", NEW."id", CASE WHEN TG_OP = 'UPDATE' THEN OLD."status" END,
            NEW."status", v_cause::"ProjectStageCause", v_user);
  v_summary := CASE
    WHEN TG_OP = 'INSERT' THEN 'Novo projecto ' || NEW."code" || ' · ' || NEW."name" || ' (' || project_stage_label(NEW."status"::text) || ')'
    ELSE NEW."code" || ' · ' || NEW."name" || ': ' || project_stage_label(OLD."status"::text) || ' → '
         || project_stage_label(NEW."status"::text) || CASE WHEN v_cause = 'EDIT_SENT' THEN ' (sessão enviada para edição)' ELSE '' END
    END;
  INSERT INTO "TeamActivity" ("id", "organizationId", "actorId", "kind", "summary", "entityType", "entityId")
    VALUES (gen_random_uuid()::text, NEW."organizationId", v_user, 'PROJECT_STAGE', left(v_summary, 500), 'Project', NEW."id");
  RETURN NULL;
END $$;
CREATE TRIGGER "Project_stage_log" AFTER INSERT OR UPDATE OF "status" ON "Project" FOR EACH ROW EXECUTE FUNCTION "project_stage_log"();

-- Fluxo automático (ADR-037 F3): uma edição que nasce de uma sessão passa o projecto a Edição, se ainda estava antes.
-- A marca app.stage_cause vale só nesta transacção e só para esta escrita; project_guard confirma os factos.
CREATE FUNCTION "edit_job_stage_flow"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  PERFORM set_config('app.stage_cause', 'EDIT_SENT', true);
  UPDATE "Project" SET "status" = 'POST_PRODUCTION', "updatedAt" = now()
   WHERE "organizationId" = NEW."organizationId" AND "id" = NEW."projectId"
     AND "status"::text IN ('BRIEFING', 'PRE_PRODUCTION', 'PRODUCTION');
  PERFORM set_config('app.stage_cause', '', true);
  RETURN NULL;
END $$;
CREATE TRIGGER "EditJob_stage_flow" AFTER INSERT ON "EditJob" FOR EACH ROW WHEN (NEW."shootId" IS NOT NULL)
  EXECUTE FUNCTION "edit_job_stage_flow"();

-- Nenhuma destas funções é da aplicação (os triggers chamam-nas); deploy/postgres/app-privileges.sql repete.
REVOKE ALL ON FUNCTION "project_stage_rank"(text), "project_stage_label"(text), "project_guard"(), "project_stage_log"(),
  "edit_job_stage_flow"() FROM PUBLIC;
