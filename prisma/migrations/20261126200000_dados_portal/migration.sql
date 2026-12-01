-- Migração 016 (ADR-036 Fase 4, 26/11): dados da Área do Cliente.
--   1. Tabelas só do portal: gestor de conta, pedidos de serviço (e anexos) e mensagens por projecto
--   2. Regras (CHECK): serviço entre os 6, tamanhos dos textos
--   3. Guardas (triggers): quem é cliente e quem é da equipa decide-o a base, não a aplicação
--   4. Row-Level Security, como nas outras tabelas de negócio (ADR-013)
--   5. Privilégios da aplicação: pedidos, anexos e mensagens nunca se apagam; só mudam colunas previstas
-- Só acrescenta (tabelas, um enum, funções de guarda). Não altera tabelas nem dados existentes; a versão
-- anterior da aplicação continua a funcionar (não conhece as tabelas).
-- Numeração provisória: o ramo feature/paineis-equipa usa 011 a 013 (e seguintes); renumerar na fusão.
-- Privilégios repetidos em deploy/postgres/app-privileges.sql.

-- ============================================================================================
-- 1. Tabelas
-- ============================================================================================
-- CreateEnum
CREATE TYPE "ClientServiceRequestStatus" AS ENUM ('RECEIVED', 'IN_REVIEW', 'ACCEPTED', 'DECLINED');

-- CreateTable
CREATE TABLE "ClientAccountManager" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assignedById" TEXT,
    "assignedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ClientAccountManager_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientServiceRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "projectId" TEXT,
    "serviceKey" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "desiredBy" DATE,
    "status" "ClientServiceRequestStatus" NOT NULL DEFAULT 'RECEIVED',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ClientServiceRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientServiceRequestFile" (
    "organizationId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientServiceRequestFile_pkey" PRIMARY KEY ("requestId","fileId")
);

-- CreateTable
CREATE TABLE "ClientProjectMessage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "fromClient" BOOLEAN NOT NULL DEFAULT false,
    "body" TEXT NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientProjectMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientAccountManager_organizationId_userId_idx" ON "ClientAccountManager"("organizationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ClientAccountManager_organizationId_clientId_key" ON "ClientAccountManager"("organizationId", "clientId");

-- CreateIndex
CREATE INDEX "ClientServiceRequest_organizationId_clientId_createdAt_idx" ON "ClientServiceRequest"("organizationId", "clientId", "createdAt");

-- CreateIndex
CREATE INDEX "ClientServiceRequest_organizationId_status_createdAt_idx" ON "ClientServiceRequest"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClientServiceRequest_organizationId_id_key" ON "ClientServiceRequest"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ClientServiceRequestFile_fileId_key" ON "ClientServiceRequestFile"("fileId");

-- CreateIndex
CREATE INDEX "ClientServiceRequestFile_organizationId_requestId_idx" ON "ClientServiceRequestFile"("organizationId", "requestId");

-- CreateIndex
CREATE INDEX "ClientProjectMessage_organizationId_projectId_createdAt_idx" ON "ClientProjectMessage"("organizationId", "projectId", "createdAt");

-- CreateIndex
CREATE INDEX "ClientProjectMessage_organizationId_clientId_readAt_idx" ON "ClientProjectMessage"("organizationId", "clientId", "readAt");

-- AddForeignKey
ALTER TABLE "ClientAccountManager" ADD CONSTRAINT "ClientAccountManager_organizationId_clientId_fkey" FOREIGN KEY ("organizationId", "clientId") REFERENCES "Client"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientServiceRequest" ADD CONSTRAINT "ClientServiceRequest_organizationId_clientId_fkey" FOREIGN KEY ("organizationId", "clientId") REFERENCES "Client"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientServiceRequest" ADD CONSTRAINT "ClientServiceRequest_organizationId_projectId_clientId_fkey" FOREIGN KEY ("organizationId", "projectId", "clientId") REFERENCES "Project"("organizationId", "id", "clientId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClientServiceRequestFile" ADD CONSTRAINT "ClientServiceRequestFile_organizationId_requestId_fkey" FOREIGN KEY ("organizationId", "requestId") REFERENCES "ClientServiceRequest"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ClientProjectMessage" ADD CONSTRAINT "ClientProjectMessage_organizationId_projectId_clientId_fkey" FOREIGN KEY ("organizationId", "projectId", "clientId") REFERENCES "Project"("organizationId", "id", "clientId") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ============================================================================================
-- 2. Regras
-- ============================================================================================
-- Os 6 serviços (src/domain/content/core-services.ts, ADR-036 D3).
ALTER TABLE "ClientServiceRequest" ADD CONSTRAINT "ClientServiceRequest_service_key"
  CHECK ("serviceKey" IN ('marketing', 'producao', 'fotografia', 'drone', 'podcast', 'redes'));
ALTER TABLE "ClientServiceRequest" ADD CONSTRAINT "ClientServiceRequest_description_length"
  CHECK (char_length(btrim("description")) BETWEEN 20 AND 2000);
ALTER TABLE "ClientProjectMessage" ADD CONSTRAINT "ClientProjectMessage_body_length"
  CHECK (char_length(btrim("body")) BETWEEN 1 AND 2000);
ALTER TABLE "ClientProjectMessage" ADD CONSTRAINT "ClientProjectMessage_read_after_creation"
  CHECK ("readAt" IS NULL OR "readAt" >= "createdAt");

-- ============================================================================================
-- 3. Guardas
-- ============================================================================================
-- Gestor de conta: um membro activo da equipa da mesma organização.
CREATE FUNCTION "client_account_manager_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Membership" m
                  WHERE m."organizationId" = NEW."organizationId" AND m."userId" = NEW."userId" AND m."isActive") THEN
    RAISE EXCEPTION 'ClientAccountManager: o gestor tem de ser um membro activo da equipa'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_account_manager_member';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "client_account_manager_guard"() FROM PUBLIC;
CREATE TRIGGER "ClientAccountManager_guard" BEFORE INSERT OR UPDATE ON "ClientAccountManager"
  FOR EACH ROW EXECUTE FUNCTION "client_account_manager_guard"();

-- Pedido de serviço: só um utilizador da empresa (ClientUser) que não seja da equipa (nenhuma Membership na
-- organização) o cria, e nasce «recebido».
CREATE FUNCTION "client_service_request_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."status" <> 'RECEIVED'
     OR EXISTS (SELECT 1 FROM "Membership" m WHERE m."organizationId" = NEW."organizationId" AND m."userId" = NEW."createdById")
     OR NOT EXISTS (SELECT 1 FROM "ClientUser" cu
                     WHERE cu."organizationId" = NEW."organizationId" AND cu."clientId" = NEW."clientId" AND cu."userId" = NEW."createdById") THEN
    RAISE EXCEPTION 'ClientServiceRequest: só um utilizador da empresa cria um pedido, e o pedido nasce recebido'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_service_request_author';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "client_service_request_guard"() FROM PUBLIC;
CREATE TRIGGER "ClientServiceRequest_guard" BEFORE INSERT ON "ClientServiceRequest"
  FOR EACH ROW EXECUTE FUNCTION "client_service_request_guard"();

-- Anexo: um ficheiro activo do projecto do pedido (o pedido tem de ter projecto) e da mesma empresa.
CREATE FUNCTION "client_service_request_file_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM "ClientServiceRequest" r
         JOIN "FileObject" f ON f."organizationId" = r."organizationId" AND f."projectId" = r."projectId" AND f."clientId" = r."clientId"
        WHERE r."organizationId" = NEW."organizationId" AND r."id" = NEW."requestId" AND r."projectId" IS NOT NULL
          AND f."id" = NEW."fileId" AND f."deletedAt" IS NULL AND f."purgeRequestedAt" IS NULL) THEN
    RAISE EXCEPTION 'ClientServiceRequestFile: o anexo tem de ser um ficheiro activo do projecto do pedido'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_service_request_file_project';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "client_service_request_file_guard"() FROM PUBLIC;
CREATE TRIGGER "ClientServiceRequestFile_guard" BEFORE INSERT ON "ClientServiceRequestFile"
  FOR EACH ROW EXECUTE FUNCTION "client_service_request_file_guard"();

-- Mensagem: fromClient decidido pela base (o valor enviado pela aplicação é ignorado).
--   equipa  = Membership activa na organização;
--   cliente = nenhuma Membership na organização e ClientUser da empresa do projecto;
--   outro   = recusado.
-- Nasce por ler; readAt passa de nada a uma data uma vez e depois não muda.
CREATE FUNCTION "client_project_message_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM "Membership" m
                WHERE m."organizationId" = NEW."organizationId" AND m."userId" = NEW."authorId" AND m."isActive") THEN
      NEW."fromClient" := false;
    ELSIF NOT EXISTS (SELECT 1 FROM "Membership" m WHERE m."organizationId" = NEW."organizationId" AND m."userId" = NEW."authorId")
          AND EXISTS (SELECT 1 FROM "ClientUser" cu
                       WHERE cu."organizationId" = NEW."organizationId" AND cu."clientId" = NEW."clientId" AND cu."userId" = NEW."authorId") THEN
      NEW."fromClient" := true;
    ELSE
      RAISE EXCEPTION 'ClientProjectMessage: o autor não é da equipa nem da empresa do projecto'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'client_project_message_author';
    END IF;
    IF NEW."readAt" IS NOT NULL THEN
      RAISE EXCEPTION 'ClientProjectMessage: uma mensagem nova nasce por ler'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'client_project_message_unread';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."readAt" IS NOT NULL AND NEW."readAt" IS DISTINCT FROM OLD."readAt" THEN
    RAISE EXCEPTION 'ClientProjectMessage %: a leitura não muda', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_project_message_read_once';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "client_project_message_guard"() FROM PUBLIC;
CREATE TRIGGER "ClientProjectMessage_guard" BEFORE INSERT OR UPDATE ON "ClientProjectMessage"
  FOR EACH ROW EXECUTE FUNCTION "client_project_message_guard"();

-- ============================================================================================
-- 4. Row-Level Security
-- ============================================================================================
ALTER TABLE "ClientAccountManager" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientAccountManager" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ClientAccountManager_tenant_isolation" ON "ClientAccountManager" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

ALTER TABLE "ClientServiceRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientServiceRequest" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ClientServiceRequest_tenant_isolation" ON "ClientServiceRequest" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

ALTER TABLE "ClientServiceRequestFile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientServiceRequestFile" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ClientServiceRequestFile_tenant_isolation" ON "ClientServiceRequestFile" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

ALTER TABLE "ClientProjectMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientProjectMessage" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ClientProjectMessage_tenant_isolation" ON "ClientProjectMessage" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

-- ============================================================================================
-- 5. Privilégios da aplicação (repetidos em deploy/postgres/app-privileges.sql)
-- ============================================================================================
-- Pedidos: a equipa muda o estado; o resto não muda e nada se apaga.
REVOKE UPDATE, DELETE, TRUNCATE ON "ClientServiceRequest" FROM versaostudio_app;
GRANT UPDATE ("status", "updatedAt") ON "ClientServiceRequest" TO versaostudio_app;
-- Anexos: a ligação não muda nem se apaga.
REVOKE UPDATE, DELETE, TRUNCATE ON "ClientServiceRequestFile" FROM versaostudio_app;
-- Mensagens: só a leitura muda; nada se apaga.
REVOKE UPDATE, DELETE, TRUNCATE ON "ClientProjectMessage" FROM versaostudio_app;
GRANT UPDATE ("readAt") ON "ClientProjectMessage" TO versaostudio_app;
-- Gestor de conta: troca-se ou retira-se (DELETE), mas a tabela não se esvazia de uma vez.
REVOKE TRUNCATE ON "ClientAccountManager" FROM versaostudio_app;
