-- Fase 8 do armazenamento: SHA-256 no servidor e antivírus (ST-8.5, ST-8.6). Proposta aprovada a
-- 20/11 (docs/roadmap/storage-fase-8-proposta.md, decisões D1–D6); detalhe em
-- docs/migrations/007-seguranca-st8.md e ADR-022.
--
-- Só acrescenta: um enum, colunas com valor por omissão, valores de enum, CHECK, triggers, funções
-- e um papel sem login. Nenhuma linha existente é apagada; os ficheiros concluídos ficam PENDING
-- e o verificador trata-os depois do deploy.

-- ============================================================================================
-- 1. Modelo (gerado pelo Prisma a partir do schema)
-- ============================================================================================
CREATE TYPE "FileScanStatus" AS ENUM ('PENDING', 'CLEAN', 'BLOCKED', 'CHECKSUM_MISMATCH', 'NOT_SCANNED', 'ERROR');

ALTER TYPE "FileAction" ADD VALUE 'SCAN_CLEAN';
ALTER TYPE "FileAction" ADD VALUE 'SCAN_BLOCKED';
ALTER TYPE "FileAction" ADD VALUE 'SCAN_CHECKSUM_MISMATCH';
ALTER TYPE "FileAction" ADD VALUE 'SCAN_SKIPPED';
ALTER TYPE "FileAction" ADD VALUE 'SCAN_ERROR';
ALTER TYPE "FileAction" ADD VALUE 'SCAN_REQUESTED';

ALTER TABLE "FileObject" ADD COLUMN     "scanAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "scanResult" TEXT,
ADD COLUMN     "scanStartedAt" TIMESTAMPTZ(3),
ADD COLUMN     "scanStatus" "FileScanStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "scannedAt" TIMESTAMPTZ(3),
ADD COLUMN     "sha256VerifiedAt" TIMESTAMPTZ(3);

CREATE INDEX "FileObject_scanStatus_completedAt_idx" ON "FileObject"("scanStatus", "completedAt");

-- ============================================================================================
-- 2. Regras de linha
-- ============================================================================================
-- O resultado é o nome de uma assinatura ou um motivo curto: nunca um URL nem uma credencial.
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_scan_result"
  CHECK ("scanResult" IS NULL OR (char_length("scanResult") <= 200 AND "scanResult" !~* '(https?://|x-amz-)'));
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_scan_attempts" CHECK ("scanAttempts" BETWEEN 0 AND 10);
-- Um resultado tem data; CLEAN e NOT_SCANNED têm o SHA-256 verificado; BLOCKED está eliminado
-- logicamente (D4); só um ficheiro concluído sai de PENDING.
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_scan_state"
  CHECK (("scanStatus" = 'PENDING' OR ("scannedAt" IS NOT NULL AND "status" = 'COMPLETED'))
     AND ("scanStatus" NOT IN ('CLEAN', 'NOT_SCANNED') OR "sha256VerifiedAt" IS NOT NULL)
     AND ("scanStatus" <> 'BLOCKED' OR "deletedAt" IS NOT NULL));

-- ============================================================================================
-- 3. Guarda das transições (ADR-022 §2.3)
-- ============================================================================================
--   INSERT: nasce PENDING, sem resultado.
--   PENDING → qualquer outro, uma vez. ERROR → PENDING só limpo (pedido de repetição).
--   Fora de PENDING, as colunas da verificação não mudam.
--   Um ficheiro BLOCKED ou CHECKSUM_MISMATCH eliminado não se restaura.
CREATE FUNCTION "file_object_scan_guard"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."scanStatus" <> 'PENDING' OR NEW."scanAttempts" <> 0 OR NEW."scanStartedAt" IS NOT NULL
       OR NEW."scannedAt" IS NOT NULL OR NEW."scanResult" IS NOT NULL OR NEW."sha256VerifiedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'FileObject %: um ficheiro novo nasce por verificar', NEW."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_scan_insert';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."scanStatus" IS DISTINCT FROM OLD."scanStatus" THEN
    IF NOT ((OLD."scanStatus" = 'PENDING')
         OR (OLD."scanStatus" = 'ERROR' AND NEW."scanStatus" = 'PENDING' AND NEW."scanAttempts" = 0
             AND NEW."scanStartedAt" IS NULL AND NEW."scannedAt" IS NULL AND NEW."scanResult" IS NULL
             AND NEW."sha256VerifiedAt" IS NULL)) THEN
      RAISE EXCEPTION 'FileObject %: verificação % → % recusada', OLD."id", OLD."scanStatus", NEW."scanStatus"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_scan_transition';
    END IF;
  ELSIF OLD."scanStatus" <> 'PENDING' AND (NEW."scanAttempts" IS DISTINCT FROM OLD."scanAttempts"
     OR NEW."scanStartedAt" IS DISTINCT FROM OLD."scanStartedAt" OR NEW."scannedAt" IS DISTINCT FROM OLD."scannedAt"
     OR NEW."scanResult" IS DISTINCT FROM OLD."scanResult" OR NEW."sha256VerifiedAt" IS DISTINCT FROM OLD."sha256VerifiedAt") THEN
    RAISE EXCEPTION 'FileObject %: o resultado da verificação não muda', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_scan_immutable';
  END IF;
  IF NEW."scanStatus" IN ('BLOCKED', 'CHECKSUM_MISMATCH') AND OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS NULL THEN
    RAISE EXCEPTION 'FileObject %: um ficheiro bloqueado não se restaura', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_object_scan_blocked';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "file_object_scan_guard"() FROM PUBLIC;
CREATE TRIGGER "FileObject_scan_guard" BEFORE INSERT OR UPDATE ON "FileObject"
  FOR EACH ROW EXECUTE FUNCTION "file_object_scan_guard"();

-- ============================================================================================
-- 4. Entregáveis: só ficheiros verificados (D3; ADR-022 §2.5)
-- ============================================================================================
-- Publicar um entregável com um ficheiro activo por verificar ou bloqueado é recusado. Associar a
-- um entregável já publicado um ficheiro que não esteja verificado também. Um envio novo para um
-- entregável publicado continua possível: o ficheiro nasce PENDING e o download fica fechado até
-- ao resultado (passo 5 do download).
CREATE FUNCTION "deliverable_publish_scan_check"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."status" IN ('PUBLISHED', 'CLIENT_REVIEW', 'REVISION_REQUESTED', 'APPROVED') AND NEW."publishedAt" IS NOT NULL
     AND NOT (OLD."status" IN ('PUBLISHED', 'CLIENT_REVIEW', 'REVISION_REQUESTED', 'APPROVED') AND OLD."publishedAt" IS NOT NULL)
     AND EXISTS (SELECT 1 FROM "FileObject" f
                  WHERE f."organizationId" = NEW."organizationId" AND f."deliverableId" = NEW."id"
                    AND f."status" = 'COMPLETED' AND f."deletedAt" IS NULL AND f."purgedAt" IS NULL
                    AND f."scanStatus" NOT IN ('CLEAN', 'NOT_SCANNED')) THEN
    RAISE EXCEPTION 'Deliverable %: há ficheiros por verificar ou bloqueados', NEW."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_not_verified';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "deliverable_publish_scan_check"() FROM PUBLIC;
CREATE TRIGGER "Deliverable_publish_scan_check" BEFORE UPDATE OF "status", "publishedAt" ON "Deliverable"
  FOR EACH ROW EXECUTE FUNCTION "deliverable_publish_scan_check"();

CREATE FUNCTION "file_object_deliverable_scan_check"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."deliverableId" IS NOT NULL AND NEW."deliverableId" IS DISTINCT FROM OLD."deliverableId"
     AND NEW."scanStatus" NOT IN ('CLEAN', 'NOT_SCANNED')
     AND EXISTS (SELECT 1 FROM "Deliverable" d
                  WHERE d."organizationId" = NEW."organizationId" AND d."id" = NEW."deliverableId" AND d."publishedAt" IS NOT NULL
                    AND d."status" IN ('PUBLISHED', 'CLIENT_REVIEW', 'REVISION_REQUESTED', 'APPROVED')) THEN
    RAISE EXCEPTION 'FileObject %: só um ficheiro verificado entra num entregável publicado', NEW."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'file_not_verified';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "file_object_deliverable_scan_check"() FROM PUBLIC;
CREATE TRIGGER "FileObject_deliverable_scan_check" BEFORE UPDATE OF "deliverableId" ON "FileObject"
  FOR EACH ROW EXECUTE FUNCTION "file_object_deliverable_scan_check"();

-- ============================================================================================
-- 5. Papel do verificador (D5): só executa as funções da secção 6, sem privilégios nas tabelas
-- ============================================================================================
-- Sem login aqui: a palavra-passe é um segredo do servidor (deploy/setup-secrets.sh) e o
-- deploy/postgres/scanner-login.sh activa o login com ela depois das migrações. As migrações não
-- conhecem segredos.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'versaostudio_scanner') THEN
    CREATE ROLE versaostudio_scanner WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;
  END IF;
END $$;
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO versaostudio_scanner', current_database());
END $$;
GRANT USAGE ON SCHEMA public TO versaostudio_scanner;

-- ============================================================================================
-- 6. Funções do verificador (SECURITY DEFINER, só versaostudio_scanner as executa)
-- ============================================================================================
-- Registo de uma decisão do verificador: FileAccessLog (histórico do ficheiro) e AuditLog (sistema).
CREATE FUNCTION "scan_log"(p_org text, p_file text, p_action "FileAction", p_status text, p_reason text, p_severity "AuditSeverity")
  RETURNS void
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
DECLARE d text;
BEGIN
  SELECT "deliverableId" INTO d FROM "FileObject" WHERE "organizationId" = p_org AND "id" = p_file;
  INSERT INTO "FileAccessLog" ("id", "organizationId", "fileId", "deliverableId", "userId", "action", "reason")
    VALUES (gen_random_uuid()::text, p_org, p_file, d, NULL, p_action, left(p_reason, 200));
  INSERT INTO "AuditLog" ("id", "organizationId", "actorId", "actorType", "action", "entityType", "entityId", "after", "severity")
    VALUES (gen_random_uuid()::text, p_org, NULL, 'SYSTEM', 'file.scan.' || lower(p_status), 'FileObject', p_file,
            jsonb_build_object('scanStatus', p_status), p_severity);
END $$;
REVOKE ALL ON FUNCTION "scan_log"(text, text, "FileAction", text, text, "AuditSeverity") FROM PUBLIC;

-- Reserva o próximo ficheiro por verificar (o mais antigo). FOR UPDATE SKIP LOCKED: dois
-- verificadores nunca pegam no mesmo. A reserva dura 2 h (SCAN_LEASE_SECONDS); depois disso, um
-- ficheiro cujo verificador parou volta à fila, até 3 tentativas (SCAN_MAX_ATTEMPTS). Antes de
-- reservar, passa a ERROR o que esgotou as tentativas sem resultado.
CREATE FUNCTION "scanner_claim"()
  RETURNS TABLE ("file_id" text, "organization_id" text, "storage_key" text, "size_bytes" bigint, "checksum_sha256" text, "attempts" integer)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
#variable_conflict use_column
DECLARE r record;
BEGIN
  FOR r IN SELECT f."organizationId" AS org, f."id" AS fid FROM "FileObject" f
            WHERE f."status" = 'COMPLETED' AND f."scanStatus" = 'PENDING' AND f."scanAttempts" >= 3
              AND f."scanStartedAt" < now() - interval '2 hours'
            ORDER BY f."completedAt" LIMIT 50 FOR UPDATE SKIP LOCKED LOOP
    UPDATE "FileObject" SET "scanStatus" = 'ERROR', "scannedAt" = now(),
           "scanResult" = coalesce("scanResult", 'verificação sem resultado em 3 tentativas')
     WHERE "organizationId" = r.org AND "id" = r.fid;
    PERFORM "scan_log"(r.org, r.fid, 'SCAN_ERROR', 'ERROR', 'verificação sem resultado em 3 tentativas', 'WARNING');
  END LOOP;

  RETURN QUERY
  WITH c AS (
    SELECT f."organizationId", f."id" FROM "FileObject" f
     WHERE f."status" = 'COMPLETED' AND f."scanStatus" = 'PENDING' AND f."purgeRequestedAt" IS NULL
       AND f."scanAttempts" < 3 AND (f."scanStartedAt" IS NULL OR f."scanStartedAt" < now() - interval '2 hours')
     ORDER BY f."completedAt", f."id" LIMIT 1 FOR UPDATE SKIP LOCKED)
  UPDATE "FileObject" f SET "scanStartedAt" = now(), "scanAttempts" = f."scanAttempts" + 1
    FROM c WHERE f."organizationId" = c."organizationId" AND f."id" = c."id"
  RETURNING f."id", f."organizationId", f."storageKey", f."sizeBytes", f."checksumSha256", f."scanAttempts";
END $$;

-- Grava o resultado de um ficheiro reservado. BLOCKED elimina logicamente no mesmo momento, com o
-- prazo normal de 30 dias (D4). false se o ficheiro já não estiver PENDING.
CREATE FUNCTION "scanner_record"(p_org text, p_file text, p_status "FileScanStatus", p_result text, p_sha256_verified boolean)
  RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_action "FileAction";
  v_severity "AuditSeverity";
BEGIN
  CASE p_status
    WHEN 'CLEAN' THEN v_action := 'SCAN_CLEAN'; v_severity := 'INFO';
    WHEN 'NOT_SCANNED' THEN v_action := 'SCAN_SKIPPED'; v_severity := 'INFO';
    WHEN 'BLOCKED' THEN v_action := 'SCAN_BLOCKED'; v_severity := 'CRITICAL';
    WHEN 'CHECKSUM_MISMATCH' THEN v_action := 'SCAN_CHECKSUM_MISMATCH'; v_severity := 'CRITICAL';
    ELSE RAISE EXCEPTION 'scanner_record: estado % não é um resultado', p_status USING ERRCODE = 'invalid_parameter_value';
  END CASE;
  UPDATE "FileObject"
     SET "scanStatus" = p_status, "scannedAt" = now(), "scanResult" = left(p_result, 200),
         "sha256VerifiedAt" = CASE WHEN p_sha256_verified THEN now() END,
         "deletedAt" = CASE WHEN p_status = 'BLOCKED' THEN coalesce("deletedAt", now()) ELSE "deletedAt" END,
         "purgeAt" = CASE WHEN p_status = 'BLOCKED' THEN coalesce("purgeAt", now() + interval '30 days') ELSE "purgeAt" END
   WHERE "organizationId" = p_org AND "id" = p_file AND "status" = 'COMPLETED' AND "scanStatus" = 'PENDING';
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM "scan_log"(p_org, p_file, v_action, p_status::text, p_result, v_severity);
  RETURN true;
END $$;

-- Uma tentativa falhou por indisponibilidade (R2, clamd). Antes da 3.ª: volta à fila daqui a 5 min
-- (SCAN_RETRY_SECONDS), com o motivo. À 3.ª: ERROR, com alerta. Devolve 'retry', 'error' ou 'gone'.
CREATE FUNCTION "scanner_fail"(p_org text, p_file text, p_reason text)
  RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE n integer;
BEGIN
  SELECT "scanAttempts" INTO n FROM "FileObject"
   WHERE "organizationId" = p_org AND "id" = p_file AND "status" = 'COMPLETED' AND "scanStatus" = 'PENDING' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'gone';
  END IF;
  IF n >= 3 THEN
    UPDATE "FileObject" SET "scanStatus" = 'ERROR', "scannedAt" = now(), "scanResult" = left(p_reason, 200)
     WHERE "organizationId" = p_org AND "id" = p_file;
    PERFORM "scan_log"(p_org, p_file, 'SCAN_ERROR', 'ERROR', p_reason, 'WARNING');
    RETURN 'error';
  END IF;
  UPDATE "FileObject" SET "scanStartedAt" = now() - interval '2 hours' + interval '5 minutes', "scanResult" = left(p_reason, 200)
   WHERE "organizationId" = p_org AND "id" = p_file;
  RETURN 'retry';
END $$;

REVOKE ALL ON FUNCTION "scanner_claim"(), "scanner_record"(text, text, "FileScanStatus", text, boolean),
  "scanner_fail"(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "scanner_claim"(), "scanner_record"(text, text, "FileScanStatus", text, boolean),
  "scanner_fail"(text, text, text) TO versaostudio_scanner;

-- ============================================================================================
-- 7. Repetir a verificação (ERROR → PENDING), pela aplicação (file:update)
-- ============================================================================================
-- A aplicação não escreve as colunas da verificação (secção 8). Esta função faz só esta transição,
-- na organização do contexto (app_current_org; sem contexto não encontra nada). O registo
-- (SCAN_REQUESTED e AuditLog) é feito pela aplicação na mesma transacção, com o utilizador.
CREATE FUNCTION "app_request_rescan"(p_file text) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  UPDATE "FileObject"
     SET "scanStatus" = 'PENDING', "scanAttempts" = 0, "scanStartedAt" = NULL, "scannedAt" = NULL, "scanResult" = NULL
   WHERE "organizationId" = app_current_org() AND "id" = p_file AND "status" = 'COMPLETED' AND "scanStatus" = 'ERROR'
     AND "purgeRequestedAt" IS NULL AND "purgedAt" IS NULL;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION "app_request_rescan"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app_request_rescan"(text) TO versaostudio_app;

-- ============================================================================================
-- 8. Privilégios da aplicação (repetidos em deploy/postgres/app-privileges.sql)
-- ============================================================================================
-- A aplicação perde o UPDATE de FileObject e recebe-o de volta coluna a coluna, menos as da
-- verificação: uma aplicação comprometida não marca um ficheiro como limpo. O INSERT fica na tabela
-- inteira (o Prisma envia os valores por omissão das colunas): o trigger da secção 3 recusa qualquer
-- linha nova que não nasça PENDING, sem tentativas nem resultado.
DO $$
DECLARE cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'FileObject'
     AND column_name NOT IN ('scanStatus', 'scanAttempts', 'scanStartedAt', 'scannedAt', 'scanResult', 'sha256VerifiedAt');
  REVOKE UPDATE ON public."FileObject" FROM versaostudio_app;
  EXECUTE format('GRANT UPDATE (%s) ON public."FileObject" TO versaostudio_app', cols);
END $$;
