-- Migração 009 (ADR-025, 20/11): um ficheiro «não analisado» enviado pela equipa só chega a um cliente
-- depois de quem o partilha o confirmar. Só acrescenta (colunas que aceitam nulo, um valor de enum,
-- um trigger novo) e substitui duas funções de verificação dos entregáveis por versões mais estritas.
-- A versão anterior da aplicação continua a funcionar (não lê nem escreve as colunas novas).

-- ============================================================================================
-- 1. Colunas
-- ============================================================================================
ALTER TYPE "FileAction" ADD VALUE 'SCAN_SHARE_CONFIRMED';

ALTER TABLE "FileObject"
  ADD COLUMN "clientShareConfirmedAt" TIMESTAMPTZ(3),
  ADD COLUMN "clientShareConfirmedById" TEXT;

ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_clientShareConfirmedById_fkey"
  FOREIGN KEY ("clientShareConfirmedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A confirmação vai inteira (quem e quando) e só num NOT_SCANNED enviado pela equipa.
ALTER TABLE "FileObject" ADD CONSTRAINT "file_object_share_confirm"
  CHECK ((("clientShareConfirmedAt" IS NULL) = ("clientShareConfirmedById" IS NULL))
     AND ("clientShareConfirmedAt" IS NULL OR ("scanStatus" = 'NOT_SCANNED' AND NOT "uploadedByClient")));

-- ============================================================================================
-- 2. Guarda da confirmação
-- ============================================================================================
--   INSERT: nasce por confirmar.
--   UPDATE: passa de nada a tudo uma vez, num ficheiro activo, por um membro activo da equipa da
--           organização (a permissão deliverable:publish é verificada pela aplicação), com o
--           «quando» da base; depois não muda nem se retira.
CREATE FUNCTION "file_object_share_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."clientShareConfirmedAt" IS NOT NULL OR NEW."clientShareConfirmedById" IS NOT NULL THEN
      RAISE EXCEPTION 'FileObject %: um ficheiro novo nasce por confirmar', NEW."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_share_insert';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."clientShareConfirmedAt" IS NOT NULL THEN
    IF NEW."clientShareConfirmedAt" IS DISTINCT FROM OLD."clientShareConfirmedAt"
       OR NEW."clientShareConfirmedById" IS DISTINCT FROM OLD."clientShareConfirmedById" THEN
      RAISE EXCEPTION 'FileObject %: a confirmação da partilha não muda', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_share_immutable';
    END IF;
  ELSIF NEW."clientShareConfirmedAt" IS NOT NULL OR NEW."clientShareConfirmedById" IS NOT NULL THEN
    IF OLD."deletedAt" IS NOT NULL OR OLD."purgeRequestedAt" IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM "Membership" m
          WHERE m."organizationId" = OLD."organizationId" AND m."userId" = NEW."clientShareConfirmedById" AND m."isActive") THEN
      RAISE EXCEPTION 'FileObject %: só um membro activo da equipa confirma a partilha de um ficheiro activo', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_share_member';
    END IF;
    NEW."clientShareConfirmedAt" := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "file_object_share_guard"() FROM PUBLIC;
CREATE TRIGGER "FileObject_share_guard" BEFORE INSERT OR UPDATE ON "FileObject"
  FOR EACH ROW EXECUTE FUNCTION "file_object_share_guard"();

-- ============================================================================================
-- 3. Entregáveis: também sem «não analisados» da equipa por confirmar (substitui as da 007)
-- ============================================================================================
CREATE OR REPLACE FUNCTION "deliverable_publish_scan_check"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."status" IN ('PUBLISHED', 'CLIENT_REVIEW', 'REVISION_REQUESTED', 'APPROVED') AND NEW."publishedAt" IS NOT NULL
     AND NOT (OLD."status" IN ('PUBLISHED', 'CLIENT_REVIEW', 'REVISION_REQUESTED', 'APPROVED') AND OLD."publishedAt" IS NOT NULL) THEN
    IF EXISTS (SELECT 1 FROM "FileObject" f
                WHERE f."organizationId" = NEW."organizationId" AND f."deliverableId" = NEW."id"
                  AND f."status" = 'COMPLETED' AND f."deletedAt" IS NULL AND f."purgedAt" IS NULL
                  AND f."scanStatus" NOT IN ('CLEAN', 'NOT_SCANNED')) THEN
      RAISE EXCEPTION 'Deliverable %: há ficheiros por verificar ou bloqueados', NEW."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_not_verified';
    END IF;
    IF EXISTS (SELECT 1 FROM "FileObject" f
                WHERE f."organizationId" = NEW."organizationId" AND f."deliverableId" = NEW."id"
                  AND f."status" = 'COMPLETED' AND f."deletedAt" IS NULL AND f."purgedAt" IS NULL
                  AND f."scanStatus" = 'NOT_SCANNED' AND NOT f."uploadedByClient" AND f."clientShareConfirmedAt" IS NULL) THEN
      RAISE EXCEPTION 'Deliverable %: há ficheiros não analisados por confirmar para o cliente', NEW."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_share_not_confirmed';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "file_object_deliverable_scan_check"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."deliverableId" IS NOT NULL AND NEW."deliverableId" IS DISTINCT FROM OLD."deliverableId"
     AND EXISTS (SELECT 1 FROM "Deliverable" d
                  WHERE d."organizationId" = NEW."organizationId" AND d."id" = NEW."deliverableId" AND d."publishedAt" IS NOT NULL
                    AND d."status" IN ('PUBLISHED', 'CLIENT_REVIEW', 'REVISION_REQUESTED', 'APPROVED')) THEN
    IF NEW."scanStatus" NOT IN ('CLEAN', 'NOT_SCANNED') THEN
      RAISE EXCEPTION 'FileObject %: só um ficheiro verificado entra num entregável publicado', NEW."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_not_verified';
    END IF;
    IF NEW."scanStatus" = 'NOT_SCANNED' AND NOT NEW."uploadedByClient" AND NEW."clientShareConfirmedAt" IS NULL THEN
      RAISE EXCEPTION 'FileObject %: um ficheiro não analisado só entra num entregável publicado depois de confirmada a partilha', NEW."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_share_not_confirmed';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- ============================================================================================
-- 4. Privilégios da aplicação (repetidos em deploy/postgres/app-privileges.sql)
-- ============================================================================================
-- As colunas novas entram no UPDATE coluna a coluna (a guarda da secção 2 impõe as regras).
DO $$
DECLARE cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'FileObject'
     AND column_name NOT IN ('scanStatus', 'scanAttempts', 'scanStartedAt', 'scannedAt', 'scanResult', 'sha256VerifiedAt', 'uploadedByClient');
  REVOKE UPDATE ON public."FileObject" FROM versaostudio_app;
  EXECUTE format('GRANT UPDATE (%s) ON public."FileObject" TO versaostudio_app', cols);
  REVOKE UPDATE ("uploadedByClient") ON public."FileObject" FROM versaostudio_app;
END $$;
