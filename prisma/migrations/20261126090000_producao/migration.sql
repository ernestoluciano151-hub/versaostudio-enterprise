-- Migração 013 (ADR-035, Fase 6 do ADR-034): produção. Sessões e captações (a folha de produção) com equipa,
-- equipamento e ficheiros; fila de edição com versões e comentários por timecode; requisições de equipamento;
-- notas de produção; orçamento de produção no projecto; a permissão production:budget. Só acrescenta: 5 enums,
-- valores novos em 2 enums, 8 tabelas, 1 coluna, CHECKs, RLS, guardas. Rollback: docs/migrations/013-producao.md.

-- ============================================================================================
-- 1. Tabelas (geradas pelo prisma migrate diff)
-- ============================================================================================
-- CreateEnum
CREATE TYPE "ShootKind" AS ENUM ('PHOTO', 'VIDEO');

-- CreateEnum
CREATE TYPE "ShootStatus" AS ENUM ('SCHEDULED', 'CAPTURED', 'SELECTED', 'RETOUCHED', 'DELIVERED', 'BACKED_UP', 'SENT_TO_EDIT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EditStatus" AS ENUM ('NOT_STARTED', 'EDITING', 'INTERNAL_REVIEW', 'CLIENT_REVIEW', 'APPROVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EquipmentRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProductionNoteKind" AS ENUM ('NOTE', 'PROBLEM');

-- AlterEnum

ALTER TYPE "TeamActivityKind" ADD VALUE 'SHOOT_CREATED';
ALTER TYPE "TeamActivityKind" ADD VALUE 'SHOOT_STATUS';
ALTER TYPE "TeamActivityKind" ADD VALUE 'EDIT_STATUS';
ALTER TYPE "TeamActivityKind" ADD VALUE 'PRODUCTION_NOTE';

-- AlterEnum

ALTER TYPE "TeamNotificationKind" ADD VALUE 'SHOOT_ASSIGNED';
ALTER TYPE "TeamNotificationKind" ADD VALUE 'EDIT_ASSIGNED';
ALTER TYPE "TeamNotificationKind" ADD VALUE 'PRODUCTION_NOTE';
ALTER TYPE "TeamNotificationKind" ADD VALUE 'EQUIPMENT_REQUEST';
ALTER TYPE "TeamNotificationKind" ADD VALUE 'EQUIPMENT_DECIDED';
ALTER TYPE "TeamNotificationKind" ADD VALUE 'READY_FOR_CONTENT';

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "productionBudgetMinor" BIGINT;

-- CreateTable
CREATE TABLE "Shoot" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" "ShootKind" NOT NULL,
    "title" TEXT NOT NULL,
    "briefing" TEXT,
    "location" TEXT,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "ShootStatus" NOT NULL DEFAULT 'SCHEDULED',
    "shotList" JSONB NOT NULL DEFAULT '[]',
    "checklist" JSONB NOT NULL DEFAULT '[]',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Shoot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShootCrew" (
    "organizationId" TEXT NOT NULL,
    "shootId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assignedById" TEXT NOT NULL,
    "assignedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShootCrew_pkey" PRIMARY KEY ("shootId","userId")
);

-- CreateTable
CREATE TABLE "ShootEquipment" (
    "organizationId" TEXT NOT NULL,
    "shootId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "addedById" TEXT NOT NULL,
    "addedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShootEquipment_pkey" PRIMARY KEY ("shootId","resourceId")
);

-- CreateTable
CREATE TABLE "ShootFile" (
    "organizationId" TEXT NOT NULL,
    "shootId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "favorite" BOOLEAN NOT NULL DEFAULT false,
    "addedById" TEXT NOT NULL,
    "addedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShootFile_pkey" PRIMARY KEY ("shootId","fileId")
);

-- CreateTable
CREATE TABLE "EditJob" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "shootId" TEXT,
    "title" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "editorId" TEXT,
    "priority" "TaskPriority" NOT NULL DEFAULT 'NORMAL',
    "dueAt" TIMESTAMPTZ(3),
    "status" "EditStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "approvedAt" TIMESTAMPTZ(3),
    "sentToContentAt" TIMESTAMPTZ(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EditJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditVersion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "editJobId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "fileId" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EditVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewComment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "timecodeMs" INTEGER,
    "text" TEXT NOT NULL,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolvedById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "shootId" TEXT,
    "resourceId" TEXT,
    "description" TEXT NOT NULL,
    "neededFrom" TIMESTAMPTZ(3) NOT NULL,
    "neededUntil" TIMESTAMPTZ(3) NOT NULL,
    "status" "EquipmentRequestStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EquipmentRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionNote" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "shootId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "kind" "ProductionNoteKind" NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductionNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Shoot_organizationId_startsAt_idx" ON "Shoot"("organizationId", "startsAt");

-- CreateIndex
CREATE INDEX "Shoot_organizationId_projectId_idx" ON "Shoot"("organizationId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "Shoot_organizationId_id_key" ON "Shoot"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Shoot_organizationId_id_projectId_key" ON "Shoot"("organizationId", "id", "projectId");

-- CreateIndex
CREATE INDEX "ShootCrew_organizationId_userId_idx" ON "ShootCrew"("organizationId", "userId");

-- CreateIndex
CREATE INDEX "ShootEquipment_organizationId_resourceId_idx" ON "ShootEquipment"("organizationId", "resourceId");

-- CreateIndex
CREATE INDEX "ShootFile_organizationId_fileId_idx" ON "ShootFile"("organizationId", "fileId");

-- CreateIndex
CREATE INDEX "EditJob_organizationId_status_dueAt_idx" ON "EditJob"("organizationId", "status", "dueAt");

-- CreateIndex
CREATE INDEX "EditJob_organizationId_editorId_status_idx" ON "EditJob"("organizationId", "editorId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "EditJob_organizationId_id_key" ON "EditJob"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "EditVersion_organizationId_id_key" ON "EditVersion"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "EditVersion_editJobId_number_key" ON "EditVersion"("editJobId", "number");

-- CreateIndex
CREATE INDEX "ReviewComment_organizationId_versionId_createdAt_idx" ON "ReviewComment"("organizationId", "versionId", "createdAt");

-- CreateIndex
CREATE INDEX "EquipmentRequest_organizationId_status_createdAt_idx" ON "EquipmentRequest"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "EquipmentRequest_organizationId_requesterId_createdAt_idx" ON "EquipmentRequest"("organizationId", "requesterId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EquipmentRequest_organizationId_id_key" ON "EquipmentRequest"("organizationId", "id");

-- CreateIndex
CREATE INDEX "ProductionNote_organizationId_shootId_createdAt_idx" ON "ProductionNote"("organizationId", "shootId", "createdAt");

-- AddForeignKey
ALTER TABLE "Shoot" ADD CONSTRAINT "Shoot_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shoot" ADD CONSTRAINT "Shoot_organizationId_projectId_fkey" FOREIGN KEY ("organizationId", "projectId") REFERENCES "Project"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shoot" ADD CONSTRAINT "Shoot_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShootCrew" ADD CONSTRAINT "ShootCrew_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShootCrew" ADD CONSTRAINT "ShootCrew_organizationId_shootId_fkey" FOREIGN KEY ("organizationId", "shootId") REFERENCES "Shoot"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShootCrew" ADD CONSTRAINT "ShootCrew_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShootEquipment" ADD CONSTRAINT "ShootEquipment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShootEquipment" ADD CONSTRAINT "ShootEquipment_organizationId_shootId_fkey" FOREIGN KEY ("organizationId", "shootId") REFERENCES "Shoot"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShootEquipment" ADD CONSTRAINT "ShootEquipment_organizationId_resourceId_fkey" FOREIGN KEY ("organizationId", "resourceId") REFERENCES "Resource"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShootFile" ADD CONSTRAINT "ShootFile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShootFile" ADD CONSTRAINT "ShootFile_organizationId_shootId_fkey" FOREIGN KEY ("organizationId", "shootId") REFERENCES "Shoot"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShootFile" ADD CONSTRAINT "ShootFile_organizationId_fileId_fkey" FOREIGN KEY ("organizationId", "fileId") REFERENCES "FileObject"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditJob" ADD CONSTRAINT "EditJob_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditJob" ADD CONSTRAINT "EditJob_organizationId_projectId_fkey" FOREIGN KEY ("organizationId", "projectId") REFERENCES "Project"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditJob" ADD CONSTRAINT "EditJob_organizationId_shootId_projectId_fkey" FOREIGN KEY ("organizationId", "shootId", "projectId") REFERENCES "Shoot"("organizationId", "id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditJob" ADD CONSTRAINT "EditJob_editorId_fkey" FOREIGN KEY ("editorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "EditJob" ADD CONSTRAINT "EditJob_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "EditVersion" ADD CONSTRAINT "EditVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditVersion" ADD CONSTRAINT "EditVersion_organizationId_editJobId_fkey" FOREIGN KEY ("organizationId", "editJobId") REFERENCES "EditJob"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditVersion" ADD CONSTRAINT "EditVersion_organizationId_fileId_fkey" FOREIGN KEY ("organizationId", "fileId") REFERENCES "FileObject"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditVersion" ADD CONSTRAINT "EditVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReviewComment" ADD CONSTRAINT "ReviewComment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewComment" ADD CONSTRAINT "ReviewComment_organizationId_versionId_fkey" FOREIGN KEY ("organizationId", "versionId") REFERENCES "EditVersion"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewComment" ADD CONSTRAINT "ReviewComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "EquipmentRequest" ADD CONSTRAINT "EquipmentRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentRequest" ADD CONSTRAINT "EquipmentRequest_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "EquipmentRequest" ADD CONSTRAINT "EquipmentRequest_organizationId_shootId_fkey" FOREIGN KEY ("organizationId", "shootId") REFERENCES "Shoot"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentRequest" ADD CONSTRAINT "EquipmentRequest_organizationId_resourceId_fkey" FOREIGN KEY ("organizationId", "resourceId") REFERENCES "Resource"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionNote" ADD CONSTRAINT "ProductionNote_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionNote" ADD CONSTRAINT "ProductionNote_organizationId_shootId_fkey" FOREIGN KEY ("organizationId", "shootId") REFERENCES "Shoot"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionNote" ADD CONSTRAINT "ProductionNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ============================================================================================
-- 2. CHECKs
-- ============================================================================================
-- Uma lista (shot list, checklist): array de até 50 linhas, cada uma {text: 1..200, done: boolean}. A forma de cada
-- linha é validada pela aplicação (Zod) e aqui na guarda.
ALTER TABLE "Shoot" ADD CONSTRAINT "shoot_text"
  CHECK (char_length(btrim("title")) BETWEEN 1 AND 200
     AND ("briefing" IS NULL OR char_length("briefing") BETWEEN 1 AND 4000)
     AND ("location" IS NULL OR char_length("location") BETWEEN 1 AND 200));
ALTER TABLE "Shoot" ADD CONSTRAINT "shoot_period"
  CHECK ("endsAt" > "startsAt" AND "endsAt" - "startsAt" <= interval '14 days');
ALTER TABLE "Shoot" ADD CONSTRAINT "shoot_lists"
  CHECK (jsonb_typeof("shotList") = 'array' AND jsonb_array_length("shotList") <= 50
     AND jsonb_typeof("checklist") = 'array' AND jsonb_array_length("checklist") <= 50);
-- Os estados de cada tipo (fotografia e vídeo).
ALTER TABLE "Shoot" ADD CONSTRAINT "shoot_status_kind"
  CHECK (("kind" = 'PHOTO' AND "status" IN ('SCHEDULED', 'CAPTURED', 'SELECTED', 'RETOUCHED', 'DELIVERED', 'CANCELLED'))
      OR ("kind" = 'VIDEO' AND "status" IN ('SCHEDULED', 'CAPTURED', 'BACKED_UP', 'SENT_TO_EDIT', 'CANCELLED')));

ALTER TABLE "EditJob" ADD CONSTRAINT "edit_job_text"
  CHECK (char_length(btrim("title")) BETWEEN 1 AND 200 AND char_length(btrim("format")) BETWEEN 1 AND 80);
ALTER TABLE "EditJob" ADD CONSTRAINT "edit_job_dates"
  CHECK (("status" = 'APPROVED') = ("approvedAt" IS NOT NULL)
     AND ("sentToContentAt" IS NULL OR "status" = 'APPROVED'));

ALTER TABLE "EditVersion" ADD CONSTRAINT "edit_version_values"
  CHECK ("number" >= 1 AND ("note" IS NULL OR char_length("note") BETWEEN 1 AND 500));

ALTER TABLE "ReviewComment" ADD CONSTRAINT "review_comment_values"
  CHECK (char_length(btrim("text")) BETWEEN 1 AND 1000
     AND ("timecodeMs" IS NULL OR "timecodeMs" BETWEEN 0 AND 86400000)
     AND (("resolvedAt" IS NULL) = ("resolvedById" IS NULL)));

ALTER TABLE "EquipmentRequest" ADD CONSTRAINT "equipment_request_values"
  CHECK (char_length(btrim("description")) BETWEEN 1 AND 500
     AND "neededUntil" > "neededFrom" AND "neededUntil" - "neededFrom" <= interval '30 days'
     AND ("decisionNote" IS NULL OR char_length("decisionNote") BETWEEN 1 AND 300)
     AND (("status" IN ('APPROVED', 'REJECTED')) = ("decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL))
     AND ("status" <> 'REJECTED' OR "decisionNote" IS NOT NULL));

ALTER TABLE "ProductionNote" ADD CONSTRAINT "production_note_text"
  CHECK (char_length(btrim("text")) BETWEEN 1 AND 1000);

-- Dinheiro: bigint com CHECK ≥ 0, com o nome que tests/db/schema.test.ts procura em todas as colunas *Minor.
ALTER TABLE "Project" ADD CONSTRAINT "Project_productionBudgetMinor_nonnegative"
  CHECK ("productionBudgetMinor" >= 0);

-- ============================================================================================
-- 3. RLS e privilégios
-- ============================================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Shoot', 'ShootCrew', 'ShootEquipment', 'ShootFile', 'EditJob', 'EditVersion', 'ReviewComment',
                           'EquipmentRequest', 'ProductionNote'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO versaostudio_app USING ("organizationId" = app_current_org()) '
                   'WITH CHECK ("organizationId" = app_current_org())', t || '_tenant_isolation', t);
  END LOOP;
END $$;
-- Cancela-se, não se apaga; versões, comentários e notas não se apagam nem (as versões e as notas) se mudam. A
-- equipa, o equipamento e os ficheiros de uma sessão tiram-se (DELETE), não se mudam (salvo a favorita).
-- Repetido em deploy/postgres/app-privileges.sql.
REVOKE DELETE, TRUNCATE ON "Shoot", "EditJob", "EditVersion", "ReviewComment", "EquipmentRequest", "ProductionNote" FROM versaostudio_app;
REVOKE UPDATE ON "EditVersion", "ProductionNote", "ShootCrew", "ShootEquipment" FROM versaostudio_app;
REVOKE TRUNCATE ON "ShootCrew", "ShootEquipment", "ShootFile" FROM versaostudio_app;
CREATE TRIGGER "ProductionNote_append_only_row" BEFORE UPDATE OR DELETE ON "ProductionNote" FOR EACH ROW EXECUTE FUNCTION "append_only_guard"();

-- ============================================================================================
-- 4. Guardas
-- ============================================================================================
-- Quem age é sempre o utilizador da sessão, membro activo (team_current_user, team_member_role: migração 011).
CREATE FUNCTION "production_actor"(p_org text) RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
BEGIN
  IF v_user IS NULL OR team_member_role(p_org, v_user) IS NULL THEN
    RAISE EXCEPTION 'Produção: só um membro activo da equipa, com sessão, escreve aqui'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'production_actor';
  END IF;
  RETURN v_user;
END $$;

-- Uma lista de linhas {text, done}.
CREATE FUNCTION "production_list_ok"(p jsonb) RETURNS boolean
  LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp
  AS $$
    SELECT jsonb_typeof(p) = 'array' AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p) e
       WHERE jsonb_typeof(e) <> 'object'
          OR (SELECT count(*) FROM jsonb_object_keys(e)) <> 2
          OR jsonb_typeof(e -> 'text') IS DISTINCT FROM 'string'
          OR char_length(btrim(e ->> 'text')) NOT BETWEEN 1 AND 200
          OR jsonb_typeof(e -> 'done') IS DISTINCT FROM 'boolean')
  $$;

-- O equipamento está ocupado nesse período: noutra sessão não cancelada, ou numa reserva que conta.
CREATE FUNCTION "production_equipment_busy"(p_org text, p_resource text, p_from timestamptz, p_until timestamptz, p_shoot text)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM "ShootEquipment" se JOIN "Shoot" s ON s."organizationId" = se."organizationId" AND s."id" = se."shootId"
       WHERE se."organizationId" = p_org AND se."resourceId" = p_resource AND s."id" <> p_shoot
         AND s."status" <> 'CANCELLED' AND tstzrange(s."startsAt", s."endsAt") && tstzrange(p_from, p_until))
    OR EXISTS (
      SELECT 1 FROM "BookingResource" br JOIN "Booking" b ON b."organizationId" = br."organizationId" AND b."id" = br."bookingId"
       WHERE br."organizationId" = p_org AND br."resourceId" = p_resource
         AND b."status" NOT IN ('CANCELLED', 'EXPIRED', 'REFUNDED')
         AND tstzrange(br."periodStart", br."periodEnd") && tstzrange(p_from, p_until))
  $$;

-- Sessões.
--   INSERT: criada pelo utilizador da sessão, Agendada, listas bem formadas.
--   UPDATE: projecto, tipo e criador não mudam; uma cancelada não muda; o estado avança um passo do seu tipo (ou
--           cancela); Seleccionada exige uma favorita e Backup um ficheiro concluído; mudar as horas volta a
--           verificar o equipamento.
CREATE FUNCTION "shoot_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := production_actor(NEW."organizationId");
  v_next "ShootStatus";
  v_busy text;
BEGIN
  IF NOT production_list_ok(NEW."shotList") OR NOT production_list_ok(NEW."checklist") THEN
    RAISE EXCEPTION 'Shoot: cada linha da lista tem texto (1 a 200) e feito (sim ou não)'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'shoot_list_items';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."createdById" IS DISTINCT FROM v_user OR NEW."status" <> 'SCHEDULED' THEN
      RAISE EXCEPTION 'Shoot: nasce agendada, criada pelo utilizador da sessão'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'shoot_insert';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."projectId" IS DISTINCT FROM OLD."projectId" OR NEW."kind" IS DISTINCT FROM OLD."kind"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'Shoot %: o projecto, o tipo, quem criou e quando não mudam', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'shoot_immutable';
  END IF;
  IF OLD."status" = 'CANCELLED' THEN
    RAISE EXCEPTION 'Shoot %: cancelada, não muda', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'shoot_cancelled';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    v_next := CASE OLD."kind"
      WHEN 'PHOTO' THEN CASE OLD."status" WHEN 'SCHEDULED' THEN 'CAPTURED' WHEN 'CAPTURED' THEN 'SELECTED'
                                         WHEN 'SELECTED' THEN 'RETOUCHED' WHEN 'RETOUCHED' THEN 'DELIVERED' END
      ELSE CASE OLD."status" WHEN 'SCHEDULED' THEN 'CAPTURED' WHEN 'CAPTURED' THEN 'BACKED_UP'
                             WHEN 'BACKED_UP' THEN 'SENT_TO_EDIT' END
    END::"ShootStatus";
    IF NOT (NEW."status" = v_next OR (NEW."status" = 'CANCELLED' AND v_next IS NOT NULL)) THEN
      RAISE EXCEPTION 'Shoot %: de % não se passa a %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'shoot_transition';
    END IF;
    IF NEW."status" = 'SELECTED' AND NOT EXISTS (
         SELECT 1 FROM "ShootFile" f WHERE f."organizationId" = NEW."organizationId" AND f."shootId" = NEW."id" AND f."favorite") THEN
      RAISE EXCEPTION 'Shoot %: para «Seleccionada» é preciso pelo menos uma favorita', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'shoot_selection';
    END IF;
    IF NEW."status" = 'BACKED_UP' AND NOT EXISTS (
         SELECT 1 FROM "ShootFile" sf JOIN "FileObject" fo ON fo."organizationId" = sf."organizationId" AND fo."id" = sf."fileId"
          WHERE sf."organizationId" = NEW."organizationId" AND sf."shootId" = NEW."id"
            AND fo."status" = 'COMPLETED' AND fo."deletedAt" IS NULL) THEN
      RAISE EXCEPTION 'Shoot %: para «Backup» é preciso pelo menos um ficheiro concluído no armazenamento', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'shoot_backup';
    END IF;
  END IF;
  IF NEW."status" <> 'CANCELLED' AND (NEW."startsAt" IS DISTINCT FROM OLD."startsAt" OR NEW."endsAt" IS DISTINCT FROM OLD."endsAt") THEN
    SELECT se."resourceId" INTO v_busy FROM "ShootEquipment" se
     WHERE se."organizationId" = NEW."organizationId" AND se."shootId" = NEW."id"
       AND production_equipment_busy(NEW."organizationId", se."resourceId", NEW."startsAt", NEW."endsAt", NEW."id")
     LIMIT 1;
    IF v_busy IS NOT NULL THEN
      RAISE EXCEPTION 'Shoot %: no novo horário, o equipamento % já está reservado', OLD."id", v_busy
        USING ERRCODE = 'exclusion_violation', CONSTRAINT = 'shoot_equipment_busy';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Shoot_guard" BEFORE INSERT OR UPDATE ON "Shoot" FOR EACH ROW EXECUTE FUNCTION "shoot_guard"();

-- Equipa, equipamento e ficheiros de uma sessão: acrescentados pelo utilizador da sessão, numa sessão não
-- cancelada. A equipa são membros activos; o equipamento é EQUIPMENT activo e livre no período (o bloqueio por
-- equipamento serializa duas reservas ao mesmo tempo); o ficheiro é do projecto da sessão, concluído e não
-- eliminado, e só a favorita muda.
CREATE FUNCTION "shoot_part_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text;
  v_shoot "Shoot"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Sem sessão (remoção de uma organização, pelo dono da base) passa; com sessão, só um membro activo.
    IF team_current_user() IS NOT NULL THEN PERFORM production_actor(OLD."organizationId"); END IF;
    RETURN OLD;
  END IF;
  v_user := production_actor(NEW."organizationId");
  IF TG_OP = 'UPDATE' THEN
    -- Só ShootFile chega aqui (UPDATE revogado nas outras): muda só a favorita.
    IF NEW."organizationId" IS DISTINCT FROM OLD."organizationId" OR NEW."shootId" IS DISTINCT FROM OLD."shootId"
       OR NEW."fileId" IS DISTINCT FROM OLD."fileId" OR NEW."addedById" IS DISTINCT FROM OLD."addedById"
       OR NEW."addedAt" IS DISTINCT FROM OLD."addedAt" THEN
      RAISE EXCEPTION 'ShootFile: só a favorita muda'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'shoot_file_immutable';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO v_shoot FROM "Shoot" s WHERE s."organizationId" = NEW."organizationId" AND s."id" = NEW."shootId";
  IF v_shoot."status" = 'CANCELLED' THEN
    RAISE EXCEPTION '%: a sessão está cancelada', TG_TABLE_NAME
      USING ERRCODE = 'check_violation', CONSTRAINT = 'shoot_part_cancelled';
  END IF;
  IF TG_TABLE_NAME = 'ShootCrew' THEN
    IF NEW."assignedById" IS DISTINCT FROM v_user THEN
      RAISE EXCEPTION 'ShootCrew: quem escala é o utilizador da sessão'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'shoot_crew_actor';
    END IF;
    IF team_member_role(NEW."organizationId", NEW."userId") IS NULL THEN
      RAISE EXCEPTION 'ShootCrew: só membros activos da equipa'
        USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'shoot_crew_member';
    END IF;
    NEW."assignedAt" := now();
  ELSIF TG_TABLE_NAME = 'ShootEquipment' THEN
    IF NEW."addedById" IS DISTINCT FROM v_user THEN
      RAISE EXCEPTION 'ShootEquipment: quem reserva é o utilizador da sessão'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'shoot_equipment_actor';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "Resource" r WHERE r."organizationId" = NEW."organizationId" AND r."id" = NEW."resourceId"
                      AND r."type" = 'EQUIPMENT' AND r."isActive") THEN
      RAISE EXCEPTION 'ShootEquipment: só equipamento activo'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'shoot_equipment_kind';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('equipment:' || NEW."organizationId" || ':' || NEW."resourceId"));
    IF production_equipment_busy(NEW."organizationId", NEW."resourceId", v_shoot."startsAt", v_shoot."endsAt", v_shoot."id") THEN
      RAISE EXCEPTION 'ShootEquipment: o equipamento já está reservado nesse período'
        USING ERRCODE = 'exclusion_violation', CONSTRAINT = 'shoot_equipment_busy';
    END IF;
    NEW."addedAt" := now();
  ELSE
    IF NEW."addedById" IS DISTINCT FROM v_user THEN
      RAISE EXCEPTION 'ShootFile: quem liga o ficheiro é o utilizador da sessão'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'shoot_file_actor';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "FileObject" f WHERE f."organizationId" = NEW."organizationId" AND f."id" = NEW."fileId"
                      AND f."projectId" = v_shoot."projectId" AND f."status" = 'COMPLETED' AND f."deletedAt" IS NULL) THEN
      RAISE EXCEPTION 'ShootFile: o ficheiro tem de ser do projecto da sessão, concluído e não eliminado'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'shoot_file_project';
    END IF;
    NEW."addedAt" := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ShootCrew_guard" BEFORE INSERT OR DELETE ON "ShootCrew" FOR EACH ROW EXECUTE FUNCTION "shoot_part_guard"();
CREATE TRIGGER "ShootEquipment_guard" BEFORE INSERT OR DELETE ON "ShootEquipment" FOR EACH ROW EXECUTE FUNCTION "shoot_part_guard"();
CREATE TRIGGER "ShootFile_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ShootFile" FOR EACH ROW EXECUTE FUNCTION "shoot_part_guard"();

-- Fila de edição.
--   INSERT: criada pelo utilizador da sessão, «Por iniciar»; o editor, se houver, é membro activo.
--   UPDATE: projecto, sessão e criador não mudam; Por iniciar → Em edição → Revisão interna → Revisão do cliente →
--           Aprovado, das revisões volta a Em edição, e cancela antes de aprovado; aprovado exige uma versão e
--           só muda para «enviado ao conteúdo», uma vez. A base escreve as datas.
CREATE FUNCTION "edit_job_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := production_actor(NEW."organizationId");
BEGIN
  IF NEW."editorId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."editorId" IS DISTINCT FROM OLD."editorId")
     AND team_member_role(NEW."organizationId", NEW."editorId") IS NULL THEN
    RAISE EXCEPTION 'EditJob: o editor tem de ser membro activo da equipa'
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'edit_job_editor';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."createdById" IS DISTINCT FROM v_user OR NEW."status" <> 'NOT_STARTED'
       OR NEW."approvedAt" IS NOT NULL OR NEW."sentToContentAt" IS NOT NULL THEN
      RAISE EXCEPTION 'EditJob: nasce por iniciar, criada pelo utilizador da sessão'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'edit_job_insert';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."projectId" IS DISTINCT FROM OLD."projectId" OR NEW."shootId" IS DISTINCT FROM OLD."shootId"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'EditJob %: o projecto, a sessão, quem criou e quando não mudam', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'edit_job_immutable';
  END IF;
  IF OLD."status" = 'CANCELLED' THEN
    RAISE EXCEPTION 'EditJob %: cancelada, não muda', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'edit_job_closed';
  END IF;
  IF OLD."status" = 'APPROVED' THEN
    IF NEW."status" <> 'APPROVED' OR NEW."title" IS DISTINCT FROM OLD."title" OR NEW."format" IS DISTINCT FROM OLD."format"
       OR NEW."editorId" IS DISTINCT FROM OLD."editorId" OR NEW."priority" IS DISTINCT FROM OLD."priority"
       OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt" OR NEW."approvedAt" IS DISTINCT FROM OLD."approvedAt"
       OR OLD."sentToContentAt" IS NOT NULL OR NEW."sentToContentAt" IS NULL THEN
      RAISE EXCEPTION 'EditJob %: aprovada, só se envia ao conteúdo, uma vez', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'edit_job_closed';
    END IF;
    NEW."sentToContentAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."sentToContentAt" IS NOT NULL THEN
    RAISE EXCEPTION 'EditJob %: só uma edição aprovada se envia ao conteúdo', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'edit_job_send';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'NOT_STARTED' AND NEW."status" = 'EDITING')
    OR (OLD."status" = 'EDITING' AND NEW."status" = 'INTERNAL_REVIEW')
    OR (OLD."status" = 'INTERNAL_REVIEW' AND NEW."status" IN ('CLIENT_REVIEW', 'EDITING'))
    OR (OLD."status" = 'CLIENT_REVIEW' AND NEW."status" IN ('APPROVED', 'EDITING'))
    OR NEW."status" = 'CANCELLED') THEN
    RAISE EXCEPTION 'EditJob %: de % não se passa a %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'edit_job_transition';
  END IF;
  IF NEW."status" = 'APPROVED' THEN
    IF NOT EXISTS (SELECT 1 FROM "EditVersion" v WHERE v."organizationId" = NEW."organizationId" AND v."editJobId" = NEW."id") THEN
      RAISE EXCEPTION 'EditJob %: para aprovar é preciso uma versão', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'edit_job_version';
    END IF;
    NEW."approvedAt" := now();
  ELSE
    NEW."approvedAt" := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "EditJob_guard" BEFORE INSERT OR UPDATE ON "EditJob" FOR EACH ROW EXECUTE FUNCTION "edit_job_guard"();

-- Versões: o número é o seguinte (dado pela base, sob bloqueio por edição); o ficheiro é do projecto da edição,
-- concluído e não eliminado; uma edição aprovada ou cancelada não recebe versões.
CREATE FUNCTION "edit_version_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := production_actor(NEW."organizationId");
  v_job "EditJob"%ROWTYPE;
BEGIN
  IF NEW."createdById" IS DISTINCT FROM v_user THEN
    RAISE EXCEPTION 'EditVersion: quem envia é o utilizador da sessão'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'edit_version_actor';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('edit:' || NEW."organizationId" || ':' || NEW."editJobId"));
  SELECT * INTO v_job FROM "EditJob" j WHERE j."organizationId" = NEW."organizationId" AND j."id" = NEW."editJobId";
  IF v_job."status" IN ('APPROVED', 'CANCELLED') THEN
    RAISE EXCEPTION 'EditVersion: a edição está fechada'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'edit_version_closed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "FileObject" f WHERE f."organizationId" = NEW."organizationId" AND f."id" = NEW."fileId"
                    AND f."projectId" = v_job."projectId" AND f."status" = 'COMPLETED' AND f."deletedAt" IS NULL) THEN
    RAISE EXCEPTION 'EditVersion: o ficheiro tem de ser do projecto da edição, concluído e não eliminado'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'edit_version_file';
  END IF;
  SELECT coalesce(max(v."number"), 0) + 1 INTO NEW."number" FROM "EditVersion" v
   WHERE v."organizationId" = NEW."organizationId" AND v."editJobId" = NEW."editJobId";
  NEW."createdAt" := now();
  RETURN NEW;
END $$;
CREATE TRIGGER "EditVersion_guard" BEFORE INSERT ON "EditVersion" FOR EACH ROW EXECUTE FUNCTION "edit_version_guard"();

-- Comentários: em nome do utilizador da sessão; só se marcam como resolvidos, uma vez (a base escreve quem e quando).
CREATE FUNCTION "review_comment_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := production_actor(NEW."organizationId");
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."authorId" IS DISTINCT FROM v_user OR NEW."resolvedAt" IS NOT NULL OR NEW."resolvedById" IS NOT NULL THEN
      RAISE EXCEPTION 'ReviewComment: em nome do utilizador da sessão, por resolver'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'review_comment_insert';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."versionId" IS DISTINCT FROM OLD."versionId" OR NEW."authorId" IS DISTINCT FROM OLD."authorId"
     OR NEW."timecodeMs" IS DISTINCT FROM OLD."timecodeMs" OR NEW."text" IS DISTINCT FROM OLD."text"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" OR OLD."resolvedAt" IS NOT NULL OR NEW."resolvedAt" IS NULL THEN
    RAISE EXCEPTION 'ReviewComment %: não muda; marca-se como resolvido uma vez', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'review_comment_immutable';
  END IF;
  NEW."resolvedAt" := now();
  NEW."resolvedById" := v_user;
  RETURN NEW;
END $$;
CREATE TRIGGER "ReviewComment_guard" BEFORE INSERT OR UPDATE ON "ReviewComment" FOR EACH ROW EXECUTE FUNCTION "review_comment_guard"();

-- Requisições de equipamento: pedidas pelo utilizador da sessão; o equipamento, se indicado, é EQUIPMENT; decide-as
-- outra pessoa (nunca quem pediu), uma vez; cancela-a só quem pediu, enquanto pendente.
CREATE FUNCTION "equipment_request_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := production_actor(NEW."organizationId");
BEGIN
  IF NEW."resourceId" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "Resource" r WHERE r."organizationId" = NEW."organizationId" AND r."id" = NEW."resourceId" AND r."type" = 'EQUIPMENT') THEN
    RAISE EXCEPTION 'EquipmentRequest: só se pede equipamento'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'equipment_request_kind';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."requesterId" IS DISTINCT FROM v_user OR NEW."status" <> 'PENDING' OR NEW."decidedById" IS NOT NULL
       OR NEW."decidedAt" IS NOT NULL OR NEW."decisionNote" IS NOT NULL THEN
      RAISE EXCEPTION 'EquipmentRequest: pedida pelo utilizador da sessão, pendente'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'equipment_request_insert';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."requesterId" IS DISTINCT FROM OLD."requesterId" OR NEW."shootId" IS DISTINCT FROM OLD."shootId"
     OR NEW."resourceId" IS DISTINCT FROM OLD."resourceId" OR NEW."description" IS DISTINCT FROM OLD."description"
     OR NEW."neededFrom" IS DISTINCT FROM OLD."neededFrom" OR NEW."neededUntil" IS DISTINCT FROM OLD."neededUntil"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" OR OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'EquipmentRequest %: o pedido não muda; decide-se uma vez', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'equipment_request_immutable';
  END IF;
  IF NEW."status" = 'CANCELLED' THEN
    IF v_user <> OLD."requesterId" OR NEW."decidedById" IS NOT NULL OR NEW."decisionNote" IS NOT NULL THEN
      RAISE EXCEPTION 'EquipmentRequest %: só quem pediu o cancela', OLD."id"
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'equipment_request_cancel';
    END IF;
    NEW."decidedAt" := NULL;
    RETURN NEW;
  END IF;
  IF NEW."status" NOT IN ('APPROVED', 'REJECTED') OR NEW."decidedById" IS DISTINCT FROM v_user OR v_user = OLD."requesterId" THEN
    RAISE EXCEPTION 'EquipmentRequest %: decide o utilizador da sessão, que não é quem pediu', OLD."id"
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'equipment_request_decider';
  END IF;
  NEW."decidedAt" := now();
  RETURN NEW;
END $$;
CREATE TRIGGER "EquipmentRequest_guard" BEFORE INSERT OR UPDATE ON "EquipmentRequest" FOR EACH ROW EXECUTE FUNCTION "equipment_request_guard"();

-- Notas de produção: em nome do utilizador da sessão (só de acrescentar: trigger acima).
CREATE FUNCTION "production_note_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."authorId" IS DISTINCT FROM production_actor(NEW."organizationId") THEN
    RAISE EXCEPTION 'ProductionNote: em nome do utilizador da sessão'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'production_note_author';
  END IF;
  NEW."createdAt" := now();
  RETURN NEW;
END $$;
CREATE TRIGGER "ProductionNote_guard" BEFORE INSERT ON "ProductionNote" FOR EACH ROW EXECUTE FUNCTION "production_note_guard"();

-- Nenhuma destas funções é da aplicação (os triggers chamam-nas); deploy/postgres/app-privileges.sql repete.
REVOKE ALL ON FUNCTION "production_actor"(text), "production_list_ok"(jsonb),
  "production_equipment_busy"(text, text, timestamptz, timestamptz, text), "shoot_guard"(), "shoot_part_guard"(),
  "edit_job_guard"(), "edit_version_guard"(), "review_comment_guard"(), "equipment_request_guard"(),
  "production_note_guard"() FROM PUBLIC;

-- ============================================================================================
-- 5. Concessões pontuais: production:budget (ADR-035 P5) passa a poder conceder-se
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
    'expense:create', 'expense:read', 'expense:approve', 'time:log', 'time:read', 'production:budget'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);
