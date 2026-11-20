-- Migração 008 (ADR-024, 20/11): ficheiros «não analisados» conforme quem os enviou, e libertação
-- pelo OWNER. Só acrescenta (colunas novas com valor por omissão, um valor de enum, um trigger novo);
-- a versão anterior da aplicação continua a funcionar (não lê nem escreve as colunas novas, e o
-- trigger calcula a origem sozinho).

-- ============================================================================================
-- 1. Colunas
-- ============================================================================================
ALTER TYPE "FileAction" ADD VALUE 'SCAN_RELEASED';

ALTER TABLE "FileObject"
  ADD COLUMN "uploadedByClient" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "scanReleasedAt" TIMESTAMPTZ(3),
  ADD COLUMN "scanReleasedById" TEXT,
  ADD COLUMN "scanReleaseReason" TEXT;

ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_scanReleasedById_fkey"
  FOREIGN KEY ("scanReleasedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A libertação vai inteira (quem, quando, porquê) e só num ficheiro NOT_SCANNED de um cliente.
ALTER TABLE "FileObject" ADD CONSTRAINT "file_object_scan_release"
  CHECK ((("scanReleasedAt" IS NULL) = ("scanReleasedById" IS NULL))
     AND (("scanReleasedAt" IS NULL) = ("scanReleaseReason" IS NULL))
     AND ("scanReleasedAt" IS NULL OR ("scanStatus" = 'NOT_SCANNED' AND "uploadedByClient"
          AND char_length(btrim("scanReleaseReason")) BETWEEN 10 AND 500)));

-- ============================================================================================
-- 2. Guarda: origem decidida pela base e libertação só pelo OWNER, uma vez
-- ============================================================================================
--   INSERT: uploadedByClient = quem envia não é membro activo da equipa da organização (os clientes
--           entram por ClientUser, nunca por Membership), ou não é conhecido. O valor enviado pela
--           aplicação é ignorado. Nasce sem libertação.
--   UPDATE: uploadedByClient não muda. A libertação passa de nada a tudo uma vez (quando = agora,
--           pela base), num ficheiro activo, por um OWNER activo da organização; depois não muda.
CREATE FUNCTION "file_object_origin_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW."uploadedByClient" := NEW."uploadedById" IS NULL OR NOT EXISTS (
      SELECT 1 FROM "Membership" m
       WHERE m."organizationId" = NEW."organizationId" AND m."userId" = NEW."uploadedById" AND m."isActive");
    IF NEW."scanReleasedAt" IS NOT NULL OR NEW."scanReleasedById" IS NOT NULL OR NEW."scanReleaseReason" IS NOT NULL THEN
      RAISE EXCEPTION 'FileObject %: um ficheiro novo nasce sem libertação', NEW."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_release_insert';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."uploadedByClient" IS DISTINCT FROM OLD."uploadedByClient" THEN
    RAISE EXCEPTION 'FileObject %: quem enviou não muda', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_origin_immutable';
  END IF;
  IF OLD."scanReleasedAt" IS NOT NULL THEN
    IF NEW."scanReleasedAt" IS DISTINCT FROM OLD."scanReleasedAt" OR NEW."scanReleasedById" IS DISTINCT FROM OLD."scanReleasedById"
       OR NEW."scanReleaseReason" IS DISTINCT FROM OLD."scanReleaseReason" THEN
      RAISE EXCEPTION 'FileObject %: a libertação não muda', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_release_immutable';
    END IF;
  ELSIF NEW."scanReleasedAt" IS NOT NULL OR NEW."scanReleasedById" IS NOT NULL OR NEW."scanReleaseReason" IS NOT NULL THEN
    IF OLD."deletedAt" IS NOT NULL OR OLD."purgeRequestedAt" IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM "Membership" m
          WHERE m."organizationId" = OLD."organizationId" AND m."userId" = NEW."scanReleasedById"
            AND m."isActive" AND m."role" = 'OWNER') THEN
      RAISE EXCEPTION 'FileObject %: só um OWNER liberta um ficheiro activo', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_release_owner';
    END IF;
    NEW."scanReleasedAt" := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "file_object_origin_guard"() FROM PUBLIC;
CREATE TRIGGER "FileObject_origin_guard" BEFORE INSERT OR UPDATE ON "FileObject"
  FOR EACH ROW EXECUTE FUNCTION "file_object_origin_guard"();

-- ============================================================================================
-- 3. Privilégios da aplicação (repetidos em deploy/postgres/app-privileges.sql)
-- ============================================================================================
-- Como na migração 007: UPDATE coluna a coluna, agora também sem uploadedByClient. As colunas da
-- libertação ficam (a guarda da secção 2 impõe as regras).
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
