-- Armazenamento R2, fase 3 (ST-3.1 e ST-3.2; ADR-016; STORAGE-ARCHITECTURE.md §4).
-- Só acrescenta: nenhuma instrução apaga dados. A FK de FileObject → Deliverable é substituída por
-- outra com o projecto (um ficheiro publicado é do projecto do entregável) e deixa de apagar em
-- cascata: apagar um entregável com ficheiros é recusado, em vez de levar os registos e deixar os
-- objectos órfãos no R2.
--
-- projectId e clientId entram como NOT NULL sem valor por omissão: só é possível com a tabela
-- vazia, que é o caso (0 linhas em produção a 2026-11-17). Se não estiver, a migração pára aqui,
-- antes de mudar o que quer que seja.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "FileObject") THEN
    RAISE EXCEPTION 'FileObject tem linhas: esta migração precisa de um backfill de projectId e clientId (ver docs/migrations/003-ficheiros-st3.md)';
  END IF;
END $$;

-- ============================================================================================
-- 1. Gerado pelo Prisma (prisma migrate diff --from-config-datasource --to-schema)
-- ============================================================================================
-- CreateEnum
CREATE TYPE "FileStatus" AS ENUM ('PENDING', 'UPLOADING', 'COMPLETED', 'ABORTED', 'FAILED');

-- CreateEnum
CREATE TYPE "StorageClass" AS ENUM ('STANDARD', 'INFREQUENT_ACCESS');

-- AlterEnum


ALTER TYPE "FileAction" ADD VALUE 'UPLOAD_STARTED';
ALTER TYPE "FileAction" ADD VALUE 'UPLOAD_COMPLETED';
ALTER TYPE "FileAction" ADD VALUE 'UPLOAD_ABORTED';
ALTER TYPE "FileAction" ADD VALUE 'UPLOAD_REJECTED';
ALTER TYPE "FileAction" ADD VALUE 'ACCESS_DENIED';

-- DropForeignKey
ALTER TABLE "FileObject" DROP CONSTRAINT "FileObject_organizationId_deliverableId_fkey";

-- AlterTable
ALTER TABLE "FileAccessLog" ADD COLUMN     "reason" TEXT;

-- AlterTable
ALTER TABLE "FileObject" ADD COLUMN     "categoryId" TEXT,
ADD COLUMN     "clientId" TEXT NOT NULL,
ADD COLUMN     "completedAt" TIMESTAMPTZ(3),
ADD COLUMN     "etag" TEXT,
ADD COLUMN     "multipartUploadId" TEXT,
ADD COLUMN     "partSizeBytes" INTEGER,
ADD COLUMN     "projectId" TEXT NOT NULL,
ADD COLUMN     "purgeAt" TIMESTAMPTZ(3),
ADD COLUMN     "purgedAt" TIMESTAMPTZ(3),
ADD COLUMN     "status" "FileStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "storageClass" "StorageClass" NOT NULL DEFAULT 'STANDARD',
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "FileCategory" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FileCategory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FileCategory_organizationId_slug_key" ON "FileCategory"("organizationId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "FileCategory_organizationId_id_key" ON "FileCategory"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Deliverable_organizationId_id_projectId_key" ON "Deliverable"("organizationId", "id", "projectId");

-- CreateIndex
CREATE INDEX "FileObject_organizationId_projectId_uploadedAt_idx" ON "FileObject"("organizationId", "projectId", "uploadedAt");

-- CreateIndex
CREATE INDEX "FileObject_organizationId_clientId_uploadedAt_idx" ON "FileObject"("organizationId", "clientId", "uploadedAt");

-- CreateIndex
CREATE INDEX "FileObject_organizationId_status_uploadedAt_idx" ON "FileObject"("organizationId", "status", "uploadedAt");

-- CreateIndex
CREATE INDEX "FileObject_organizationId_categoryId_idx" ON "FileObject"("organizationId", "categoryId");

-- CreateIndex
CREATE INDEX "FileObject_purgeAt_idx" ON "FileObject"("purgeAt");

-- CreateIndex
CREATE UNIQUE INDEX "Project_organizationId_id_clientId_key" ON "Project"("organizationId", "id", "clientId");

-- AddForeignKey
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_organizationId_projectId_clientId_fkey" FOREIGN KEY ("organizationId", "projectId", "clientId") REFERENCES "Project"("organizationId", "id", "clientId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_organizationId_deliverableId_projectId_fkey" FOREIGN KEY ("organizationId", "deliverableId", "projectId") REFERENCES "Deliverable"("organizationId", "id", "projectId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_organizationId_categoryId_fkey" FOREIGN KEY ("organizationId", "categoryId") REFERENCES "FileCategory"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FileCategory" ADD CONSTRAINT "FileCategory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ============================================================================================
-- 2. Regras que o Prisma não exprime
-- ============================================================================================

-- Chave opaca e estável, sempre dentro do prefixo da organização (ADR-016 §2.3).
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_storage_key"
  CHECK ("storageKey" = 'org/' || "organizationId" || '/files/' || "id");
-- Concluído = SHA-256 declarado, ETag e data da conclusão. Só um ficheiro concluído tem data de conclusão.
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_completed_fields"
  CHECK ("status" <> 'COMPLETED' OR ("checksumSha256" IS NOT NULL AND "etag" IS NOT NULL AND "completedAt" IS NOT NULL));
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_completed_at_only_when_completed"
  CHECK ("completedAt" IS NULL OR "status" = 'COMPLETED');
-- ETag guardado sem aspas: MD5 em hexadecimal, com «-N» (1 a 10 000 partes) no multipart.
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_etag_format"
  CHECK ("etag" IS NULL OR "etag" ~ '^[0-9a-f]{32}(-[1-9][0-9]{0,4})?$');
-- Parte de 8 a 64 MiB (STORAGE-ARCHITECTURE.md §6.1); um multipart tem sempre o tamanho da parte.
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_part_size"
  CHECK ("partSizeBytes" IS NULL OR "partSizeBytes" BETWEEN 8388608 AND 67108864);
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_multipart_has_part_size"
  CHECK ("multipartUploadId" IS NULL OR "partSizeBytes" IS NOT NULL);
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_version" CHECK ("version" >= 1);

COMMENT ON COLUMN "FileObject"."checksumSha256" IS 'SHA-256 declarado pelo browser; o servidor não o verifica (ADR-016 §2.5)';
COMMENT ON COLUMN "FileObject"."sizeBytes" IS 'Tamanho declarado no início; na conclusão tem de ser igual ao do objecto no R2';

-- Transições e campos imutáveis. COMPLETED, ABORTED e FAILED são finais. Num ficheiro concluído
-- mudam só a organização interna (projecto, entregável, categoria, nome) e o ciclo de vida
-- (eliminação, retenção, classe); os bytes e a sua prova não.
CREATE FUNCTION "file_object_guard"() RETURNS trigger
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
  IF OLD."purgedAt" IS NOT NULL AND NEW."purgedAt" IS DISTINCT FROM OLD."purgedAt" THEN
    RAISE EXCEPTION 'FileObject %: um objecto eliminado do R2 não volta', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "FileObject_guard" BEFORE UPDATE ON "FileObject" FOR EACH ROW EXECUTE FUNCTION "file_object_guard"();
REVOKE ALL ON FUNCTION "file_object_guard"() FROM PUBLIC;

-- Categorias: identificador curto e nome legível.
ALTER TABLE "FileCategory" ADD CONSTRAINT "FileCategory_slug" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("slug") <= 64);
ALTER TABLE "FileCategory" ADD CONSTRAINT "FileCategory_name" CHECK (char_length(btrim("name")) BETWEEN 1 AND 80);

-- Motivo de uma recusa: curto e nunca com uma assinatura (STORAGE-ARCHITECTURE.md §9).
ALTER TABLE "FileAccessLog" ADD CONSTRAINT "FileAccessLog_reason"
  CHECK ("reason" IS NULL OR (char_length("reason") <= 200 AND "reason" !~* 'x-amz-(signature|credential)'));

-- ============================================================================================
-- 3. Row-Level Security na tabela nova (como as restantes: ADR-013, migração rls_owner_financeiro)
-- ============================================================================================
ALTER TABLE "FileCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FileCategory" FORCE ROW LEVEL SECURITY;
CREATE POLICY "FileCategory_tenant_isolation" ON "FileCategory" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());
