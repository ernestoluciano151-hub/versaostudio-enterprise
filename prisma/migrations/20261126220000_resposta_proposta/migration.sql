-- Migração 017: resposta do cliente a uma proposta, no portal (ADR-036 Fase 5).
-- Só acrescenta: uma tabela, um enum, duas funções de guarda e os privilégios. Não altera tabelas nem dados.
-- Documento: docs/migrations/017-resposta-proposta.md

-- ============================================================================================
-- 1. Tabela (gerada pelo prisma migrate diff)
-- ============================================================================================
CREATE TYPE "ClientProposalDecision" AS ENUM ('APPROVED', 'CHANGES_REQUESTED');

CREATE TABLE "ClientProposalResponse" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "decision" "ClientProposalDecision" NOT NULL,
    "comment" TEXT,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientProposalResponse_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClientProposalResponse_organizationId_clientId_createdAt_idx" ON "ClientProposalResponse"("organizationId", "clientId", "createdAt");

CREATE UNIQUE INDEX "ClientProposalResponse_organizationId_proposalId_key" ON "ClientProposalResponse"("organizationId", "proposalId");

ALTER TABLE "ClientProposalResponse" ADD CONSTRAINT "ClientProposalResponse_organizationId_proposalId_fkey" FOREIGN KEY ("organizationId", "proposalId") REFERENCES "Proposal"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ============================================================================================
-- 2. Regras de dados
-- ============================================================================================
-- Pedir alterações leva sempre comentário; o comentário tem de 1 a 2000 caracteres.
ALTER TABLE "ClientProposalResponse" ADD CONSTRAINT "ClientProposalResponse_comment"
  CHECK (("comment" IS NULL OR char_length(btrim("comment")) BETWEEN 1 AND 2000)
         AND ("decision" <> 'CHANGES_REQUESTED' OR "comment" IS NOT NULL));

-- ============================================================================================
-- 3. Guardas
-- ============================================================================================
-- Só um utilizador da empresa da proposta (ClientUser, sem Membership na organização) responde, e só à última
-- versão enviada (SENT ou VIEWED), dentro do prazo.
CREATE FUNCTION "client_proposal_response_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  p RECORD;
BEGIN
  SELECT "clientId", "number", "version", "status", "validUntil" INTO p
    FROM "Proposal" WHERE "organizationId" = NEW."organizationId" AND "id" = NEW."proposalId";
  IF NOT FOUND OR p."clientId" IS DISTINCT FROM NEW."clientId"
     OR EXISTS (SELECT 1 FROM "Membership" m WHERE m."organizationId" = NEW."organizationId" AND m."userId" = NEW."authorId")
     OR NOT EXISTS (SELECT 1 FROM "ClientUser" cu
                     WHERE cu."organizationId" = NEW."organizationId" AND cu."clientId" = NEW."clientId" AND cu."userId" = NEW."authorId") THEN
    RAISE EXCEPTION 'ClientProposalResponse: só um utilizador da empresa da proposta responde'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_proposal_response_author';
  END IF;
  IF p."status" NOT IN ('SENT', 'VIEWED') OR p."validUntil" <= now()
     OR EXISTS (SELECT 1 FROM "Proposal" n
                 WHERE n."organizationId" = NEW."organizationId" AND n."number" = p."number"
                   AND n."version" > p."version" AND n."status" <> 'DRAFT') THEN
    RAISE EXCEPTION 'ClientProposalResponse: a proposta já não aguarda resposta'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_proposal_response_open';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "client_proposal_response_guard"() FROM PUBLIC;
CREATE TRIGGER "ClientProposalResponse_guard" BEFORE INSERT ON "ClientProposalResponse"
  FOR EACH ROW EXECUTE FUNCTION "client_proposal_response_guard"();

-- A resposta muda a proposta na mesma transacção: aprovar → ACCEPTED; as duas marcam respondedAt.
CREATE FUNCTION "client_proposal_response_apply"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  UPDATE "Proposal"
     SET "status" = CASE WHEN NEW."decision" = 'APPROVED' THEN 'ACCEPTED'::"ProposalStatus" ELSE "status" END,
         "respondedAt" = NEW."createdAt",
         "updatedAt" = NEW."createdAt"
   WHERE "organizationId" = NEW."organizationId" AND "id" = NEW."proposalId";
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION "client_proposal_response_apply"() FROM PUBLIC;
CREATE TRIGGER "ClientProposalResponse_apply" AFTER INSERT ON "ClientProposalResponse"
  FOR EACH ROW EXECUTE FUNCTION "client_proposal_response_apply"();

-- ============================================================================================
-- 4. Isolamento por organização (ADR-013)
-- ============================================================================================
ALTER TABLE "ClientProposalResponse" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientProposalResponse" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ClientProposalResponse_tenant_isolation" ON "ClientProposalResponse" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

-- ============================================================================================
-- 5. Privilégios da aplicação (repetidos em deploy/postgres/app-privileges.sql)
-- ============================================================================================
-- A resposta fica como foi dada: sem UPDATE nem DELETE.
REVOKE UPDATE, DELETE, TRUNCATE ON "ClientProposalResponse" FROM versaostudio_app;
