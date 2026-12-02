-- Migração 018 (ADR-040): três papéis unificados, à medida da equipa actual.
--   1. Cada membro com um papel retirado passa ao papel unificado:
--        PHOTOGRAPHER e STAFF  -> CONTENT_MANAGER (Fotografia e conteúdo)
--        VIDEOGRAPHER e EDITOR -> PRODUCER        (Produção e vídeo)
--        SALES                 -> FINANCE_MANAGER (Financeiro e comercial)
--      Cada mudança fica no AuditLog (membership.role_unified, actor SYSTEM, papel de antes e de depois).
--   2. Os convites ainda abertos mudam da mesma forma. Os aceites e os revogados guardam o papel com que foram feitos.
--   3. Dois CHECK impedem os papéis retirados: em todos os membros e nos convites abertos.
--   4. project_guard: passar um negócio à produção exige project:create a OWNER, ADMIN ou FINANCE_MANAGER (era SALES).
--   5. sales_target_guard: a meta mensal é de um membro FINANCE_MANAGER activo (era SALES).
-- Os valores continuam no tipo "Role": tirá-los obrigava a recriar o tipo, usado por várias funções.
-- Escreve dados (o papel dos membros e dos convites), mas não apaga nenhum. Corre numa só transacção.
-- Rollback: docs/migrations/018-papeis-unificados.md.

-- ============================================================================================
-- 1. Membros
-- ============================================================================================
-- "Membership_keeps_owner" é diferido: verificado no fim da transacção, deixaria eventos pendentes e o ALTER TABLE
-- da secção 3 falharia («pending trigger events») se o ficheiro correr numa só transacção. Verifica-se já, linha a
-- linha (nenhum OWNER muda de papel). Fora de uma transacção, o Postgres só avisa e não muda nada.
SET CONSTRAINTS "Membership_keeps_owner" IMMEDIATE;
WITH changed AS (
  UPDATE "Membership" m
     SET "role" = CASE m."role"::text
                    WHEN 'PHOTOGRAPHER' THEN 'CONTENT_MANAGER'
                    WHEN 'STAFF'        THEN 'CONTENT_MANAGER'
                    WHEN 'VIDEOGRAPHER' THEN 'PRODUCER'
                    WHEN 'EDITOR'       THEN 'PRODUCER'
                    WHEN 'SALES'        THEN 'FINANCE_MANAGER'
                  END::"Role",
         "updatedAt" = CURRENT_TIMESTAMP
    FROM (SELECT "id", "role"::text AS old_role FROM "Membership"
           WHERE "role"::text IN ('PHOTOGRAPHER', 'STAFF', 'VIDEOGRAPHER', 'EDITOR', 'SALES')) o
   WHERE m."id" = o."id"
  RETURNING m."id", m."organizationId", o.old_role, m."role"::text AS new_role
)
INSERT INTO "AuditLog" ("id", "organizationId", "actorId", "actorType", "action", "entityType", "entityId", "before", "after", "reason", "severity")
SELECT gen_random_uuid()::text, c."organizationId", NULL, 'SYSTEM', 'membership.role_unified', 'Membership', c."id",
       jsonb_build_object('role', c.old_role), jsonb_build_object('role', c.new_role),
       'ADR-040: papéis unificados', 'WARNING'
  FROM changed c;

-- ============================================================================================
-- 2. Convites abertos
-- ============================================================================================
UPDATE "Invitation"
   SET "role" = CASE "role"::text
                  WHEN 'PHOTOGRAPHER' THEN 'CONTENT_MANAGER'
                  WHEN 'STAFF'        THEN 'CONTENT_MANAGER'
                  WHEN 'VIDEOGRAPHER' THEN 'PRODUCER'
                  WHEN 'EDITOR'       THEN 'PRODUCER'
                  WHEN 'SALES'        THEN 'FINANCE_MANAGER'
                END::"Role"
 WHERE "role"::text IN ('PHOTOGRAPHER', 'STAFF', 'VIDEOGRAPHER', 'EDITOR', 'SALES')
   AND "acceptedAt" IS NULL AND "revokedAt" IS NULL;

-- ============================================================================================
-- 3. Restrições
-- ============================================================================================
-- Se a RLS tivesse escondido linhas ao UPDATE, o CHECK falha aqui e nada se aplica.
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_role_active"
  CHECK ("role"::text NOT IN ('PHOTOGRAPHER', 'STAFF', 'VIDEOGRAPHER', 'EDITOR', 'SALES'));
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_role_active"
  CHECK ("acceptedAt" IS NOT NULL OR "revokedAt" IS NOT NULL
         OR "role"::text NOT IN ('PHOTOGRAPHER', 'STAFF', 'VIDEOGRAPHER', 'EDITOR', 'SALES'));

-- ============================================================================================
-- 4. Projecto a partir de um negócio: project:create do Financeiro e comercial
-- ============================================================================================
-- CREATE OR REPLACE mantém o dono, os privilégios (REVOKE ... FROM PUBLIC da 015) e o trigger.
CREATE OR REPLACE FUNCTION "project_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
  v_old integer;
  v_new integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."leadId" IS NOT NULL THEN
      IF v_user IS NULL OR NOT business_can(NEW."organizationId", v_user, 'project:create', ARRAY['OWNER', 'ADMIN', 'FINANCE_MANAGER']) THEN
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

-- ============================================================================================
-- 5. Meta mensal: de um membro do Financeiro e comercial
-- ============================================================================================
CREATE OR REPLACE FUNCTION "sales_target_guard"() RETURNS trigger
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
  IF team_member_role(NEW."organizationId", NEW."userId")::text IS DISTINCT FROM 'FINANCE_MANAGER' THEN
    RAISE EXCEPTION 'SalesTarget: a meta é de um membro activo do financeiro e comercial'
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
