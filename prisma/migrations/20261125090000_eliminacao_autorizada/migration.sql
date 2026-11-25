-- Migração 010 (ADR-033, 25/11): eliminação com autorização prévia do titular (OWNER).
--   1. Tabela DeletionRequest (gerada pelo Prisma: prisma migrate diff --from-schema <anterior> --to-schema)
--   2. Regras da tabela (CHECK), RLS e privilégios: sem DELETE para a aplicação
--   3. Guarda dos pedidos: quem pede, quem decide, transições e um só pendente por registo
--   4. Guarda das eliminações: com sessão de utilizador, só um OWNER activo elimina um pedido de orçamento,
--      um ficheiro ou um entregável, e só com a autorização registada na mesma transacção
-- Só acrescenta (tipos, uma tabela, funções e triggers). A versão anterior da aplicação continua a ler e a
-- escrever, mas as suas eliminações feitas por um ADMIN passam a ser recusadas (é o objectivo).

-- ============================================================================================
-- 1. Tabela
-- ============================================================================================
CREATE TYPE "DeletionTarget" AS ENUM ('LEAD', 'FILE', 'FILE_PURGE', 'DELIVERABLE');
CREATE TYPE "DeletionReason" AS ENUM ('SUBJECT_REQUEST', 'TEST', 'DUPLICATE', 'SPAM', 'OTHER');
CREATE TYPE "DeletionChannel" AS ENUM ('EMAIL', 'WHATSAPP', 'PHONE', 'IN_PERSON');
CREATE TYPE "DeletionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED');

CREATE TABLE "DeletionRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "entityType" "DeletionTarget" NOT NULL,
    "entityId" TEXT NOT NULL,
    "reason" "DeletionReason" NOT NULL,
    "subjectChannel" "DeletionChannel",
    "subjectRequestedAt" TIMESTAMPTZ(3),
    "note" TEXT,
    "status" "DeletionStatus" NOT NULL DEFAULT 'PENDING',
    "direct" BOOLEAN NOT NULL DEFAULT false,
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" TEXT,
    "expiresAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeletionRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DeletionRequest_organizationId_status_createdAt_idx" ON "DeletionRequest"("organizationId", "status", "createdAt");
CREATE INDEX "DeletionRequest_organizationId_entityType_entityId_idx" ON "DeletionRequest"("organizationId", "entityType", "entityId");
CREATE UNIQUE INDEX "DeletionRequest_organizationId_id_key" ON "DeletionRequest"("organizationId", "id");

ALTER TABLE "DeletionRequest" ADD CONSTRAINT "DeletionRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeletionRequest" ADD CONSTRAINT "DeletionRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "DeletionRequest" ADD CONSTRAINT "DeletionRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ============================================================================================
-- 2. Regras da tabela, RLS e privilégios
-- ============================================================================================
-- Notas curtas (sem dados pessoais, regra do ecrã), o titular dos dados com canal e dia, e cada estado com
-- os campos que lhe correspondem.
ALTER TABLE "DeletionRequest" ADD CONSTRAINT "deletion_request_text"
  CHECK (("note" IS NULL OR char_length("note") BETWEEN 1 AND 300)
     AND ("decisionNote" IS NULL OR char_length("decisionNote") BETWEEN 1 AND 300)
     AND char_length("entityId") BETWEEN 1 AND 64);
ALTER TABLE "DeletionRequest" ADD CONSTRAINT "deletion_request_subject"
  CHECK ((("reason" = 'SUBJECT_REQUEST') = ("subjectChannel" IS NOT NULL))
     AND (("reason" = 'SUBJECT_REQUEST') = ("subjectRequestedAt" IS NOT NULL))
     AND ("reason" <> 'OTHER' OR "note" IS NOT NULL));
ALTER TABLE "DeletionRequest" ADD CONSTRAINT "deletion_request_decision"
  CHECK ((("status" = 'PENDING') = ("decidedAt" IS NULL))
     AND (("status" IN ('APPROVED', 'REJECTED', 'CANCELLED')) = ("decidedById" IS NOT NULL))
     AND ("decisionNote" IS NULL OR "status" = 'REJECTED')
     AND (NOT "direct" OR ("status" = 'APPROVED' AND "decidedById" = "requestedById" AND "expiresAt" IS NULL))
     AND ("expiresAt" IS NULL OR "reason" <> 'SUBJECT_REQUEST'));

ALTER TABLE "DeletionRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DeletionRequest" FORCE ROW LEVEL SECURITY;
CREATE POLICY "DeletionRequest_tenant_isolation" ON "DeletionRequest" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

-- O registo das autorizações fica: a aplicação nunca apaga (repetido em deploy/postgres/app-privileges.sql).
REVOKE DELETE, TRUNCATE ON "DeletionRequest" FROM versaostudio_app;

-- ============================================================================================
-- 3. Guarda dos pedidos
-- ============================================================================================
-- Utilizador da transacção: o que app_set_tenant validou (membro activo ou utilizador do portal). NULL numa
-- tarefa de sistema (sem utilizador, declarada pelo código).
CREATE FUNCTION "deletion_current_user"() RETURNS text
  LANGUAGE sql STABLE SET search_path = public, pg_temp
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '') $$;

CREATE FUNCTION "deletion_is_active_owner"(p_org text, p_user text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT EXISTS (SELECT 1 FROM "Membership" m JOIN "User" u ON u.id = m."userId"
                    WHERE m."organizationId" = p_org AND m."userId" = p_user AND m."role" = 'OWNER'
                      AND m."isActive" AND u."deletedAt" IS NULL)
  $$;

CREATE FUNCTION "deletion_is_active_member"(p_org text, p_user text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT EXISTS (SELECT 1 FROM "Membership" m JOIN "User" u ON u.id = m."userId"
                    WHERE m."organizationId" = p_org AND m."userId" = p_user AND m."isActive" AND u."deletedAt" IS NULL)
  $$;

-- O registo existe e ainda se pode eliminar.
CREATE FUNCTION "deletion_target_exists"(p_org text, p_type "DeletionTarget", p_id text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT CASE p_type
      WHEN 'LEAD' THEN EXISTS (SELECT 1 FROM "Lead" WHERE "organizationId" = p_org AND id = p_id)
      WHEN 'FILE' THEN EXISTS (SELECT 1 FROM "FileObject" WHERE "organizationId" = p_org AND id = p_id
                                  AND "deletedAt" IS NULL AND "purgedAt" IS NULL)
      WHEN 'FILE_PURGE' THEN EXISTS (SELECT 1 FROM "FileObject" WHERE "organizationId" = p_org AND id = p_id
                                  AND "deletedAt" IS NOT NULL AND "purgeRequestedAt" IS NULL AND "purgedAt" IS NULL)
      WHEN 'DELIVERABLE' THEN EXISTS (SELECT 1 FROM "Deliverable" WHERE "organizationId" = p_org AND id = p_id AND "status" <> 'PURGED')
    END
  $$;

--   INSERT: quem pede é o utilizador da transacção, membro activo da equipa. Directo (eliminação do próprio
--           OWNER) nasce aprovado, decidido por ele, agora. Pendente: um só por registo, e o registo existe.
--   UPDATE: só de PENDING; APPROVED e REJECTED por um OWNER activo que não é quem pediu (aprovar antes de
--           caducar); CANCELLED por quem pediu; EXPIRED depois de expiresAt. Quem e quando, a base escreve.
--   DELETE: nunca.
CREATE FUNCTION "deletion_request_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := deletion_current_user();
BEGIN
  -- A única linha que sai é a de uma organização que já não existe (ON DELETE CASCADE, pelo dono da base).
  IF TG_OP = 'TRUNCATE' OR (TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM "Organization" WHERE id = OLD."organizationId")) THEN
    RAISE EXCEPTION 'DeletionRequest: o registo das autorizações não se apaga'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'deletion_request_append';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_user IS NULL OR NEW."requestedById" IS DISTINCT FROM v_user OR NOT deletion_is_active_member(NEW."organizationId", v_user) THEN
      RAISE EXCEPTION 'DeletionRequest: quem pede é o utilizador da sessão, membro activo da equipa'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'deletion_request_requester';
    END IF;
    NEW."createdAt" := now();
    IF NEW."direct" THEN
      IF NEW."status" <> 'APPROVED' OR NOT deletion_is_active_owner(NEW."organizationId", v_user) THEN
        RAISE EXCEPTION 'DeletionRequest: só um OWNER activo elimina directamente'
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'deletion_request_owner';
      END IF;
      NEW."decidedById" := v_user;
      NEW."decidedAt" := now();
      NEW."expiresAt" := NULL;
      RETURN NEW;
    END IF;
    IF NEW."status" <> 'PENDING' OR NEW."decidedById" IS NOT NULL OR NEW."decidedAt" IS NOT NULL OR NEW."decisionNote" IS NOT NULL THEN
      RAISE EXCEPTION 'DeletionRequest: um pedido nasce pendente e por decidir'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'deletion_request_insert';
    END IF;
    IF NEW."expiresAt" IS NOT NULL AND NEW."expiresAt" <= now() THEN
      RAISE EXCEPTION 'DeletionRequest: um pedido não nasce caducado'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'deletion_request_insert';
    END IF;
    -- Um só pendente por registo: o bloqueio serializa dois pedidos ao mesmo tempo.
    PERFORM pg_advisory_xact_lock(hashtext('deletion:' || NEW."organizationId" || ':' || NEW."entityType" || ':' || NEW."entityId"));
    IF EXISTS (SELECT 1 FROM "DeletionRequest" r
                WHERE r."organizationId" = NEW."organizationId" AND r."entityType" = NEW."entityType"
                  AND r."entityId" = NEW."entityId" AND r."status" = 'PENDING'
                  AND (r."expiresAt" IS NULL OR r."expiresAt" > now())) THEN
      RAISE EXCEPTION 'DeletionRequest: já há um pedido pendente para este registo'
        USING ERRCODE = 'unique_violation', CONSTRAINT = 'deletion_request_one_pending';
    END IF;
    IF NOT deletion_target_exists(NEW."organizationId", NEW."entityType", NEW."entityId") THEN
      RAISE EXCEPTION 'DeletionRequest: o registo não existe ou já não se elimina'
        USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'deletion_request_target';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."entityType" IS DISTINCT FROM OLD."entityType" OR NEW."entityId" IS DISTINCT FROM OLD."entityId"
     OR NEW."reason" IS DISTINCT FROM OLD."reason" OR NEW."subjectChannel" IS DISTINCT FROM OLD."subjectChannel"
     OR NEW."subjectRequestedAt" IS DISTINCT FROM OLD."subjectRequestedAt" OR NEW."note" IS DISTINCT FROM OLD."note"
     OR NEW."direct" IS DISTINCT FROM OLD."direct" OR NEW."requestedById" IS DISTINCT FROM OLD."requestedById"
     OR NEW."expiresAt" IS DISTINCT FROM OLD."expiresAt" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'DeletionRequest %: o pedido não muda, só se decide', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'deletion_request_immutable';
  END IF;
  IF OLD."status" <> 'PENDING' OR NEW."status" = 'PENDING' THEN
    RAISE EXCEPTION 'DeletionRequest %: só um pedido pendente se decide, uma vez', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'deletion_request_transition';
  END IF;
  CASE NEW."status"
    WHEN 'APPROVED', 'REJECTED' THEN
      IF v_user IS NULL OR NOT deletion_is_active_owner(OLD."organizationId", v_user) THEN
        RAISE EXCEPTION 'DeletionRequest %: só um OWNER activo decide', OLD."id"
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'deletion_request_owner';
      END IF;
      IF v_user = OLD."requestedById" THEN
        RAISE EXCEPTION 'DeletionRequest %: ninguém decide o próprio pedido', OLD."id"
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'deletion_request_own';
      END IF;
      IF NEW."status" = 'APPROVED' AND OLD."expiresAt" IS NOT NULL AND OLD."expiresAt" <= now() THEN
        RAISE EXCEPTION 'DeletionRequest %: o pedido caducou', OLD."id"
          USING ERRCODE = 'check_violation', CONSTRAINT = 'deletion_request_expired';
      END IF;
      IF NEW."status" = 'APPROVED' THEN NEW."decisionNote" := NULL; END IF;
      NEW."decidedById" := v_user;
    WHEN 'CANCELLED' THEN
      IF v_user IS NULL OR v_user <> OLD."requestedById" THEN
        RAISE EXCEPTION 'DeletionRequest %: só quem pediu cancela', OLD."id"
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'deletion_request_cancel';
      END IF;
      NEW."decidedById" := v_user;
      NEW."decisionNote" := NULL;
    WHEN 'EXPIRED' THEN
      IF OLD."expiresAt" IS NULL OR OLD."expiresAt" > now() THEN
        RAISE EXCEPTION 'DeletionRequest %: ainda não caducou', OLD."id"
          USING ERRCODE = 'check_violation', CONSTRAINT = 'deletion_request_expired';
      END IF;
      NEW."decidedById" := NULL;
      NEW."decisionNote" := NULL;
  END CASE;
  NEW."decidedAt" := now();
  RETURN NEW;
END $$;

CREATE TRIGGER "DeletionRequest_guard" BEFORE INSERT OR UPDATE OR DELETE ON "DeletionRequest"
  FOR EACH ROW EXECUTE FUNCTION "deletion_request_guard"();
CREATE TRIGGER "DeletionRequest_no_truncate" BEFORE TRUNCATE ON "DeletionRequest"
  FOR EACH STATEMENT EXECUTE FUNCTION "deletion_request_guard"();

-- ============================================================================================
-- 4. Guarda das eliminações
-- ============================================================================================
-- Com sessão de utilizador, eliminar exige um OWNER activo e uma autorização APPROVED decidida por ele nesta
-- transacção (decidedAt = now(), que é o início da transacção). Sem utilizador (tarefas de sistema: a
-- eliminação definitiva dos 30 dias, o verificador de ficheiros, a remoção de uma organização) não se aplica.
-- p_any_deliverable: um entregável eliminado leva os seus ficheiros para a biblioteca, eliminados.
CREATE FUNCTION "deletion_authorized"(p_org text, p_type "DeletionTarget", p_id text, p_any_deliverable boolean) RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := deletion_current_user();
BEGIN
  IF v_user IS NULL THEN RETURN true; END IF;
  IF NOT deletion_is_active_owner(p_org, v_user) THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM "DeletionRequest" r
                  WHERE r."organizationId" = p_org AND r."status" = 'APPROVED' AND r."decidedById" = v_user
                    AND r."decidedAt" = now()::timestamptz(3)
                    AND ((r."entityType" = p_type AND r."entityId" = p_id) OR (p_any_deliverable AND r."entityType" = 'DELIVERABLE')));
END $$;

CREATE FUNCTION "lead_delete_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NOT deletion_authorized(OLD."organizationId", 'LEAD', OLD."id", false) THEN
    RAISE EXCEPTION 'Lead %: só o titular (OWNER) elimina, com a autorização registada', OLD."id"
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'deletion_not_authorized';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER "Lead_delete_guard" BEFORE DELETE ON "Lead"
  FOR EACH ROW EXECUTE FUNCTION "lead_delete_guard"();

CREATE FUNCTION "file_object_delete_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF OLD."deletedAt" IS NULL AND NEW."deletedAt" IS NOT NULL
     AND NOT deletion_authorized(OLD."organizationId", 'FILE', OLD."id", true) THEN
    RAISE EXCEPTION 'FileObject %: só o titular (OWNER) elimina, com a autorização registada', OLD."id"
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'deletion_not_authorized';
  END IF;
  IF OLD."purgeRequestedAt" IS NULL AND NEW."purgeRequestedAt" IS NOT NULL
     AND NOT deletion_authorized(OLD."organizationId", 'FILE_PURGE', OLD."id", false) THEN
    RAISE EXCEPTION 'FileObject %: só o titular (OWNER) elimina definitivamente, com a autorização registada', OLD."id"
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'deletion_not_authorized';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "FileObject_delete_guard" BEFORE UPDATE OF "deletedAt", "purgeRequestedAt" ON "FileObject"
  FOR EACH ROW EXECUTE FUNCTION "file_object_delete_guard"();

CREATE FUNCTION "deliverable_delete_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF (TG_OP = 'DELETE' OR (NEW."status" = 'PURGED' AND OLD."status" <> 'PURGED'))
     AND NOT deletion_authorized(OLD."organizationId", 'DELIVERABLE', OLD."id", false) THEN
    RAISE EXCEPTION 'Deliverable %: só o titular (OWNER) elimina, com a autorização registada', OLD."id"
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'deletion_not_authorized';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "Deliverable_delete_guard" BEFORE UPDATE OF "status" OR DELETE ON "Deliverable"
  FOR EACH ROW EXECUTE FUNCTION "deliverable_delete_guard"();

-- Nenhuma destas funções é da aplicação (os triggers chamam-nas); deploy/postgres/app-privileges.sql repete.
REVOKE ALL ON FUNCTION "deletion_current_user"(), "deletion_is_active_owner"(text, text), "deletion_is_active_member"(text, text),
  "deletion_target_exists"(text, "DeletionTarget", text), "deletion_request_guard"(),
  "deletion_authorized"(text, "DeletionTarget", text, boolean), "lead_delete_guard"(), "file_object_delete_guard"(),
  "deliverable_delete_guard"() FROM PUBLIC;
