-- Fase 7 do armazenamento: biblioteca de ficheiros (ST-7.1 a ST-7.3).
-- Proposta aprovada a 20/11 (docs/roadmap/storage-fase-7-proposta.md, decisões D1–D5);
-- detalhe em docs/migrations/006-biblioteca-st7.md e ADR-021.
--
-- Só acrescenta: colunas opcionais, índices, valores do enum, CHECK, triggers e as categorias
-- iniciais. Nenhuma linha existente é apagada nem reescrita.

-- ============================================================================================
-- 1. Modelo (gerado pelo Prisma a partir do schema)
-- ============================================================================================
ALTER TYPE "FileAction" ADD VALUE 'RENAMED';
ALTER TYPE "FileAction" ADD VALUE 'MOVED';
ALTER TYPE "FileAction" ADD VALUE 'CATEGORY_CHANGED';
ALTER TYPE "FileAction" ADD VALUE 'VERSION_ADDED';
ALTER TYPE "FileAction" ADD VALUE 'RESTORED';
ALTER TYPE "FileAction" ADD VALUE 'PURGE_REQUESTED';
ALTER TYPE "FileAction" ADD VALUE 'PURGED';

ALTER TABLE "FileObject" ADD COLUMN "purgeRequestedAt" TIMESTAMPTZ(3),
ADD COLUMN "versionOfId" TEXT;

CREATE INDEX "FileObject_organizationId_kind_uploadedAt_idx" ON "FileObject"("organizationId", "kind", "uploadedAt");
CREATE INDEX "FileObject_fileName_idx" ON "FileObject" USING GIN ("fileName" gin_trgm_ops);
CREATE UNIQUE INDEX "FileObject_organizationId_versionOfId_version_key" ON "FileObject"("organizationId", "versionOfId", "version");

ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_organizationId_versionOfId_fkey" FOREIGN KEY ("organizationId", "versionOfId") REFERENCES "FileObject"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ============================================================================================
-- 2. Regras de linha
-- ============================================================================================
-- Versões: a primeira (versionOfId nulo) é a 1; as outras apontam para a primeira e são > 1.
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_version_chain"
  CHECK (("versionOfId" IS NULL) = ("version" = 1) AND "versionOfId" IS DISTINCT FROM "id");

-- O nome é só metadado (a chave no R2 não muda), mas nunca leva caminhos nem caracteres de
-- controlo. O browser e o renomear passam pelo safeFileName (domain/storage/download-name.ts).
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_file_name"
  CHECK (char_length("fileName") BETWEEN 1 AND 255 AND "fileName" !~ '[/\\[:cntrl:]]');

-- Ciclo de vida: eliminado logicamente (deletedAt + purgeAt) → eliminação definitiva pedida
-- (purgeRequestedAt) → fora do R2 (purgedAt). Cada passo exige o anterior.
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_deletion_steps"
  CHECK (("purgeAt" IS NULL OR "deletedAt" IS NOT NULL)
     AND ("purgeRequestedAt" IS NULL OR "deletedAt" IS NOT NULL)
     AND ("purgedAt" IS NULL OR "purgeRequestedAt" IS NOT NULL));

-- ============================================================================================
-- 3. Guarda das alterações (substitui a da migração 20261118090000_ficheiros_st3)
-- ============================================================================================
-- O que já existia mantém-se. Acrescenta: a versão e o grupo não mudam; a eliminação definitiva,
-- depois de pedida, não se desfaz (nem a data muda), e um ficheiro com ela pedida já não se restaura.
CREATE OR REPLACE FUNCTION "file_object_guard"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."storageKey" IS DISTINCT FROM OLD."storageKey" OR NEW."bucket" IS DISTINCT FROM OLD."bucket"
     OR NEW."sizeBytes" IS DISTINCT FROM OLD."sizeBytes" OR NEW."partSizeBytes" IS DISTINCT FROM OLD."partSizeBytes"
     OR NEW."uploadedById" IS DISTINCT FROM OLD."uploadedById" OR NEW."uploadedAt" IS DISTINCT FROM OLD."uploadedAt" THEN
    RAISE EXCEPTION 'FileObject %: chave, bucket, tamanho, parte e autor não mudam', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_immutable';
  END IF;
  IF NEW."version" IS DISTINCT FROM OLD."version" OR NEW."versionOfId" IS DISTINCT FROM OLD."versionOfId" THEN
    RAISE EXCEPTION 'FileObject %: a versão e o grupo de versões não mudam', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_immutable';
  END IF;
  IF OLD."multipartUploadId" IS NOT NULL AND NEW."multipartUploadId" IS DISTINCT FROM OLD."multipartUploadId" THEN
    RAISE EXCEPTION 'FileObject %: o id do multipart não muda depois de definido', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_immutable';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'PENDING' AND NEW."status" IN ('UPLOADING', 'COMPLETED', 'ABORTED', 'FAILED'))
    OR (OLD."status" = 'UPLOADING' AND NEW."status" IN ('COMPLETED', 'ABORTED', 'FAILED'))) THEN
    RAISE EXCEPTION 'FileObject %: transição % → % recusada', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_status_transition';
  END IF;
  IF OLD."status" = 'COMPLETED' AND (NEW."etag" IS DISTINCT FROM OLD."etag"
     OR NEW."checksumSha256" IS DISTINCT FROM OLD."checksumSha256" OR NEW."completedAt" IS DISTINCT FROM OLD."completedAt") THEN
    RAISE EXCEPTION 'FileObject %: ETag, SHA-256 e data de conclusão não mudam depois de concluído', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_immutable';
  END IF;
  IF OLD."purgeRequestedAt" IS NOT NULL AND (NEW."purgeRequestedAt" IS DISTINCT FROM OLD."purgeRequestedAt"
     OR NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt" OR NEW."purgeAt" IS DISTINCT FROM OLD."purgeAt") THEN
    RAISE EXCEPTION 'FileObject %: a eliminação definitiva já foi pedida; o ficheiro não se restaura', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_purge_requested';
  END IF;
  IF OLD."purgedAt" IS NOT NULL AND NEW."purgedAt" IS DISTINCT FROM OLD."purgedAt" THEN
    RAISE EXCEPTION 'FileObject %: um objecto eliminado do R2 não volta', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_immutable';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "file_object_guard"() FROM PUBLIC;

-- ============================================================================================
-- 4. Versões: a nova aponta para a primeira do grupo, no mesmo projecto
-- ============================================================================================
CREATE FUNCTION "file_object_version_check"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
DECLARE root record;
BEGIN
  IF NEW."versionOfId" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "versionOfId", "projectId", "clientId" INTO root
    FROM "FileObject" WHERE "organizationId" = NEW."organizationId" AND "id" = NEW."versionOfId";
  IF NOT FOUND OR root."versionOfId" IS NOT NULL THEN
    RAISE EXCEPTION 'FileObject %: uma versão aponta para a primeira versão do ficheiro', NEW."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_version_root';
  END IF;
  IF root."projectId" IS DISTINCT FROM NEW."projectId" OR root."clientId" IS DISTINCT FROM NEW."clientId" THEN
    RAISE EXCEPTION 'FileObject %: uma versão fica no projecto do ficheiro', NEW."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_version_project';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "file_object_version_check"() FROM PUBLIC;
CREATE TRIGGER "FileObject_version_check" BEFORE INSERT ON "FileObject"
  FOR EACH ROW EXECUTE FUNCTION "file_object_version_check"();

-- Todas as versões de um ficheiro estão no mesmo projecto. Verificado no fim da transacção: mover
-- muda as linhas uma a uma, e só o resultado final tem de bater (DEFERRABLE INITIALLY DEFERRED).
CREATE FUNCTION "file_object_group_project"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
DECLARE root_id text := coalesce(NEW."versionOfId", NEW."id");
BEGIN
  IF (SELECT count(DISTINCT "projectId") FROM "FileObject"
       WHERE "organizationId" = NEW."organizationId" AND (id = root_id OR "versionOfId" = root_id)) > 1 THEN
    RAISE EXCEPTION 'FileObject %: as versões de um ficheiro ficam todas no mesmo projecto', NEW."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_version_project';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION "file_object_group_project"() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER "FileObject_group_project" AFTER INSERT OR UPDATE OF "projectId" ON "FileObject"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "file_object_group_project"();

-- ============================================================================================
-- 5. Categorias iniciais (ST-7.2, decisão D5): em cada organização, existente ou nova
-- ============================================================================================
CREATE FUNCTION "file_categories_defaults"(p_org text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  INSERT INTO "FileCategory" ("id", "organizationId", "slug", "name", "updatedAt")
  SELECT gen_random_uuid()::text, p_org, d.slug, d.name, now()
    FROM (VALUES ('4k', '4K'), ('6k', '6K'), ('8k', '8K'), ('prores', 'ProRes'), ('raw', 'RAW'), ('mp4', 'MP4'),
                 ('verticais', 'Verticais'), ('wav', 'WAV'), ('podcasts', 'Podcasts'), ('documentos', 'Documentos'),
                 ('arquivo', 'Arquivo')) AS d(slug, name)
  ON CONFLICT ("organizationId", "slug") DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION "file_categories_defaults"(text) FROM PUBLIC;

CREATE FUNCTION "file_categories_for_new_organization"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  PERFORM "file_categories_defaults"(NEW."id");
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION "file_categories_for_new_organization"() FROM PUBLIC;
CREATE TRIGGER "Organization_file_categories" AFTER INSERT ON "Organization"
  FOR EACH ROW EXECUTE FUNCTION "file_categories_for_new_organization"();

SELECT "file_categories_defaults"("id") FROM "Organization";

-- O nome já tem regra desde a migração 20261118090000 (FileCategory_name, 1 a 80 caracteres).

-- ============================================================================================
-- 6. Privilégios (repetidos em deploy/postgres/app-privileges.sql)
-- ============================================================================================
-- A aplicação nunca apaga linhas de ficheiros nem de categorias: a eliminação é lógica e a
-- definitiva só tira o objecto do R2 (a linha fica para o histórico).
REVOKE DELETE, TRUNCATE ON "FileObject" FROM versaostudio_app;
REVOKE DELETE, TRUNCATE ON "FileCategory" FROM versaostudio_app;
