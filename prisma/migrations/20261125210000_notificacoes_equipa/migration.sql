-- Migração 012 (ADR-034, Fase 4): notificações dentro da aplicação, por membro, e o anexo do «Reportar ao Titular»
-- só com um ficheiro do próprio autor. Só acrescenta: um enum, uma tabela, CHECKs, RLS (uma política restritiva:
-- cada pessoa lê só as suas), uma função SECURITY DEFINER e dois triggers. Rollback: docs/migrations/012-notificacoes-equipa.md.

-- ============================================================================================
-- 1. Tabela (gerada pelo prisma migrate diff)
-- ============================================================================================
-- CreateEnum
CREATE TYPE "TeamNotificationKind" AS ENUM ('TASK_ASSIGNED', 'TASK_STATUS', 'REPORT_RECEIVED', 'APPROVAL_REQUESTED', 'APPROVAL_DECIDED', 'EXPENSE_DECIDED', 'COMMENT', 'SYSTEM');

-- CreateTable
CREATE TABLE "TeamNotification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "actorId" TEXT,
    "kind" "TeamNotificationKind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeamNotification_organizationId_recipientId_readAt_createdA_idx" ON "TeamNotification"("organizationId", "recipientId", "readAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TeamNotification_organizationId_id_key" ON "TeamNotification"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "TeamNotification" ADD CONSTRAINT "TeamNotification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamNotification" ADD CONSTRAINT "TeamNotification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TeamNotification" ADD CONSTRAINT "TeamNotification_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ============================================================================================
-- 2. CHECKs
-- ============================================================================================
ALTER TABLE "TeamNotification" ADD CONSTRAINT "team_notification_text"
  CHECK (char_length(btrim("title")) BETWEEN 1 AND 200
     AND ("body" IS NULL OR char_length("body") BETWEEN 1 AND 1000)
     AND (("entityType" IS NULL) = ("entityId" IS NULL))
     AND ("entityType" IS NULL OR char_length("entityType") BETWEEN 1 AND 40)
     AND ("entityId" IS NULL OR char_length("entityId") BETWEEN 1 AND 64)
     AND ("actorId" IS NULL OR "actorId" <> "recipientId"));

-- ============================================================================================
-- 3. RLS e privilégios
-- ============================================================================================
ALTER TABLE "TeamNotification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TeamNotification" FORCE ROW LEVEL SECURITY;
CREATE POLICY "TeamNotification_tenant_isolation" ON "TeamNotification" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());
-- Restritiva (soma-se à de cima): ler e marcar como lida só o destinatário. Sem utilizador na transacção, nada se
-- lê. A expressão usa current_setting e não team_current_user(), que a aplicação não pode executar.
CREATE POLICY "TeamNotification_recipient_read" ON "TeamNotification" AS RESTRICTIVE FOR SELECT TO versaostudio_app
  USING ("recipientId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY "TeamNotification_recipient_update" ON "TeamNotification" AS RESTRICTIVE FOR UPDATE TO versaostudio_app
  USING ("recipientId" = NULLIF(current_setting('app.user_id', true), ''));
-- Não se apagam (ficam lidas). Repetido em deploy/postgres/app-privileges.sql.
REVOKE DELETE, TRUNCATE ON "TeamNotification" FROM versaostudio_app;

-- ============================================================================================
-- 4. Guardas
-- ============================================================================================
-- Notificações.
--   INSERT: em nome do utilizador da sessão, membro activo (ou do sistema, sem utilizador e sem autor); o
--           destinatário é membro activo; nasce por ler; a base escreve a data.
--   UPDATE: só a leitura, uma vez, pelo destinatário.
CREATE FUNCTION "team_notification_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (v_user IS NULL AND NEW."actorId" IS NOT NULL)
       OR (v_user IS NOT NULL AND (NEW."actorId" IS DISTINCT FROM v_user OR team_member_role(NEW."organizationId", v_user) IS NULL)) THEN
      RAISE EXCEPTION 'TeamNotification: o autor é o utilizador da sessão, membro activo (ou NULL numa tarefa de sistema)'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'team_notification_actor';
    END IF;
    IF team_member_role(NEW."organizationId", NEW."recipientId") IS NULL THEN
      RAISE EXCEPTION 'TeamNotification: o destinatário tem de ser membro activo da equipa'
        USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'team_notification_recipient';
    END IF;
    IF NEW."readAt" IS NOT NULL THEN
      RAISE EXCEPTION 'TeamNotification: nasce por ler'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'team_notification_insert';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."recipientId" IS DISTINCT FROM OLD."recipientId" OR NEW."actorId" IS DISTINCT FROM OLD."actorId"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."title" IS DISTINCT FROM OLD."title" OR NEW."body" IS DISTINCT FROM OLD."body"
     OR NEW."entityType" IS DISTINCT FROM OLD."entityType" OR NEW."entityId" IS DISTINCT FROM OLD."entityId"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'TeamNotification %: não muda, só se marca como lida', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'team_notification_immutable';
  END IF;
  IF OLD."readAt" IS NOT NULL OR NEW."readAt" IS NULL THEN
    RAISE EXCEPTION 'TeamNotification %: marca-se como lida uma vez', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'team_notification_read';
  END IF;
  IF v_user IS NULL OR v_user <> OLD."recipientId" THEN
    RAISE EXCEPTION 'TeamNotification %: só o destinatário a marca como lida', OLD."id"
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'team_notification_recipient_only';
  END IF;
  NEW."readAt" := now();
  RETURN NEW;
END $$;
CREATE TRIGGER "TeamNotification_guard" BEFORE INSERT OR UPDATE ON "TeamNotification" FOR EACH ROW EXECUTE FUNCTION "team_notification_guard"();

-- Anexo do «Reportar ao Titular»: um ficheiro que o próprio autor enviou, concluído, analisado sem problemas e
-- não eliminado. A guarda da 011 (TeamReport_guard) não muda; esta soma-se no INSERT.
CREATE FUNCTION "team_report_attachment_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."attachmentFileId" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "FileObject" f
        WHERE f."organizationId" = NEW."organizationId" AND f."id" = NEW."attachmentFileId"
          AND f."uploadedById" = NEW."authorId" AND f."deletedAt" IS NULL
          AND f."status" = 'COMPLETED' AND f."scanStatus" = 'CLEAN') THEN
    RAISE EXCEPTION 'TeamReport: o anexo tem de ser um ficheiro do autor, concluído, limpo e não eliminado'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'team_report_attachment';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "TeamReport_attachment_guard" BEFORE INSERT ON "TeamReport" FOR EACH ROW EXECUTE FUNCTION "team_report_attachment_guard"();

REVOKE ALL ON FUNCTION "team_notification_guard"(), "team_report_attachment_guard"() FROM PUBLIC;
