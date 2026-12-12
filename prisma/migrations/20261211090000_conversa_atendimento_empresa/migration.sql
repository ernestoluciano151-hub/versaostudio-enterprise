-- Migração 030 (ADR-048, Etapa 2): a conversa de atendimento da empresa e os e-mails de aviso.
--
--   1. ClientProjectMessage.projectId passa a opcional: vazio é a conversa de atendimento da empresa (D2). Uma chave
--      nova para Client garante a empresa quando não há projecto.
--   2. ClientProjectMessage.requestId: o pedido de serviço que abriu a mensagem (§3.1). No máximo uma mensagem por
--      pedido, da mesma empresa e do mesmo projecto (ou sem projecto), escrita por quem fez o pedido.
--   3. Tabela ClientConversationEmail: cada e-mail de aviso enviado (D3 e D4). Só acrescenta. A base recusa um
--      segundo e-mail à mesma pessoa, na mesma conversa, em menos de uma hora, e um segundo pela mesma mensagem.
--   4. app_conversation_email_orgs(): as organizações com mensagens por ler há mais de 15 minutos, para a tarefa
--      periódica. Devolve só o identificador da organização; o resto lê-se dentro dela.
-- Só acrescenta: não apaga dados, colunas nem tabelas, e não muda nenhuma linha. Tirar o NOT NULL de projectId não
-- toca nas mensagens que já existem. Rollback: docs/migrations/030-conversa-atendimento-empresa.md.

-- ============================================================================================
-- 1. A conversa de atendimento: mensagens sem projecto
-- ============================================================================================
ALTER TABLE "ClientProjectMessage" ALTER COLUMN "projectId" DROP NOT NULL;
-- A chave para Project (organizationId, projectId, clientId) só se verifica quando projectId tem valor
-- (MATCH SIMPLE). Esta garante a empresa sempre.
ALTER TABLE "ClientProjectMessage" ADD CONSTRAINT "ClientProjectMessage_organizationId_clientId_fkey"
  FOREIGN KEY ("organizationId", "clientId") REFERENCES "Client"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- A conversa de atendimento de uma empresa, por ordem.
CREATE INDEX "ClientProjectMessage_service_conversation_idx" ON "ClientProjectMessage"("organizationId", "clientId", "createdAt")
  WHERE "projectId" IS NULL;

-- ============================================================================================
-- 2. O pedido que abriu a mensagem
-- ============================================================================================
ALTER TABLE "ClientProjectMessage" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "ClientProjectMessage_requestId_key" ON "ClientProjectMessage"("requestId");
ALTER TABLE "ClientProjectMessage" ADD CONSTRAINT "ClientProjectMessage_organizationId_requestId_fkey"
  FOREIGN KEY ("organizationId", "requestId") REFERENCES "ClientServiceRequest"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A guarda da 029, com a regra do pedido. O resto fica igual.
CREATE OR REPLACE FUNCTION "client_project_message_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM "Membership" m
                WHERE m."organizationId" = NEW."organizationId" AND m."userId" = NEW."authorId" AND m."isActive") THEN
      NEW."fromClient" := false;
      IF v_user IS DISTINCT FROM NEW."authorId"
         OR NOT conversation_can_reply(NEW."organizationId", NEW."authorId", NEW."clientId", NEW."projectId") THEN
        RAISE EXCEPTION 'ClientProjectMessage: só responde, em seu nome, quem é gestor de conta, da equipa do projecto ou titular'
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'client_project_message_reply';
      END IF;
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
    -- Novo (030): a mensagem de um pedido é do cliente que o fez, na conversa do pedido (com o projecto dele, ou a
    -- de atendimento quando o pedido não tem projecto).
    IF NEW."requestId" IS NOT NULL AND NOT (NEW."fromClient" AND EXISTS (
         SELECT 1 FROM "ClientServiceRequest" r
          WHERE r."organizationId" = NEW."organizationId" AND r."id" = NEW."requestId" AND r."clientId" = NEW."clientId"
            AND r."projectId" IS NOT DISTINCT FROM NEW."projectId" AND r."createdById" = NEW."authorId")) THEN
      RAISE EXCEPTION 'ClientProjectMessage: a mensagem de um pedido é de quem o fez, na conversa do pedido'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'client_project_message_request';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."readAt" IS NOT NULL AND NEW."readAt" IS DISTINCT FROM OLD."readAt" THEN
    RAISE EXCEPTION 'ClientProjectMessage %: a leitura não muda', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_project_message_read_once';
  END IF;
  IF NEW."readAt" IS NOT NULL AND OLD."readAt" IS NULL THEN
    IF OLD."fromClient" THEN
      IF NOT conversation_can_reply(OLD."organizationId", v_user, OLD."clientId", OLD."projectId") THEN
        RAISE EXCEPTION 'ClientProjectMessage %: só marca como lida quem pode responder', OLD."id"
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'client_project_message_reader';
      END IF;
    ELSIF v_user IS NULL
       OR EXISTS (SELECT 1 FROM "Membership" m WHERE m."organizationId" = OLD."organizationId" AND m."userId" = v_user)
       OR NOT EXISTS (SELECT 1 FROM "ClientUser" cu
                       WHERE cu."organizationId" = OLD."organizationId" AND cu."clientId" = OLD."clientId" AND cu."userId" = v_user) THEN
      RAISE EXCEPTION 'ClientProjectMessage %: só a empresa marca como lida uma mensagem da equipa', OLD."id"
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'client_project_message_reader';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- ============================================================================================
-- 3. Os e-mails de aviso (D3: ao cliente; D4: à equipa)
-- ============================================================================================
CREATE TYPE "ConversationEmailAudience" AS ENUM ('CLIENT', 'TEAM');

CREATE TABLE "ClientConversationEmail" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "projectId" TEXT,
    "recipientId" TEXT NOT NULL,
    "audience" "ConversationEmailAudience" NOT NULL,
    "lastMessageId" TEXT NOT NULL,
    "sentAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientConversationEmail_pkey" PRIMARY KEY ("id")
);

-- O último e-mail a cada pessoa em cada conversa (o limite de um por hora).
CREATE INDEX "ClientConversationEmail_organizationId_clientId_projectId_r_idx"
  ON "ClientConversationEmail"("organizationId", "clientId", "projectId", "recipientId", "sentAt");
-- Uma mensagem já avisada não volta a dar e-mail à mesma pessoa.
CREATE UNIQUE INDEX "ClientConversationEmail_lastMessageId_recipientId_key" ON "ClientConversationEmail"("lastMessageId", "recipientId");

ALTER TABLE "ClientConversationEmail" ADD CONSTRAINT "ClientConversationEmail_organizationId_clientId_fkey"
  FOREIGN KEY ("organizationId", "clientId") REFERENCES "Client"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ClientConversationEmail" ADD CONSTRAINT "ClientConversationEmail_recipientId_fkey"
  FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- A mensagem é da mesma organização (toda a chave entre tabelas de negócio leva organizationId).
CREATE UNIQUE INDEX "ClientProjectMessage_organizationId_id_key" ON "ClientProjectMessage"("organizationId", "id");
ALTER TABLE "ClientConversationEmail" ADD CONSTRAINT "ClientConversationEmail_organizationId_lastMessageId_fkey"
  FOREIGN KEY ("organizationId", "lastMessageId") REFERENCES "ClientProjectMessage"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A guarda: a mensagem é desta conversa e do lado certo (ao cliente, uma resposta da equipa; à equipa, uma mensagem
-- do cliente), o destinatário é da empresa ou da equipa, a hora é a da base, e no máximo um e-mail por hora.
CREATE FUNCTION "client_conversation_email_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  NEW."sentAt" := now();
  IF NOT EXISTS (SELECT 1 FROM "ClientProjectMessage" m
                  WHERE m."id" = NEW."lastMessageId" AND m."organizationId" = NEW."organizationId" AND m."clientId" = NEW."clientId"
                    AND m."projectId" IS NOT DISTINCT FROM NEW."projectId" AND m."fromClient" = (NEW."audience" = 'TEAM')) THEN
    RAISE EXCEPTION 'ClientConversationEmail: a mensagem não é desta conversa nem do lado certo'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_conversation_email_message';
  END IF;
  IF NEW."audience" = 'CLIENT' AND NOT EXISTS (
       SELECT 1 FROM "ClientUser" cu WHERE cu."organizationId" = NEW."organizationId" AND cu."clientId" = NEW."clientId" AND cu."userId" = NEW."recipientId")
     OR NEW."audience" = 'TEAM' AND NOT EXISTS (
       SELECT 1 FROM "Membership" mb WHERE mb."organizationId" = NEW."organizationId" AND mb."userId" = NEW."recipientId" AND mb."isActive") THEN
    RAISE EXCEPTION 'ClientConversationEmail: o destinatário não é da empresa nem da equipa'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_conversation_email_recipient';
  END IF;
  IF EXISTS (SELECT 1 FROM "ClientConversationEmail" e
              WHERE e."organizationId" = NEW."organizationId" AND e."clientId" = NEW."clientId"
                AND e."projectId" IS NOT DISTINCT FROM NEW."projectId" AND e."recipientId" = NEW."recipientId"
                AND e."sentAt" > NEW."sentAt" - interval '1 hour') THEN
    RAISE EXCEPTION 'ClientConversationEmail: no máximo um e-mail por conversa, por pessoa, por hora'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'client_conversation_email_hourly';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ClientConversationEmail_guard" BEFORE INSERT ON "ClientConversationEmail"
  FOR EACH ROW EXECUTE FUNCTION "client_conversation_email_guard"();

ALTER TABLE "ClientConversationEmail" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientConversationEmail" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ClientConversationEmail_tenant_isolation" ON "ClientConversationEmail" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

-- O registo só acrescenta. Repetido em deploy/postgres/app-privileges.sql.
REVOKE UPDATE, DELETE, TRUNCATE ON "ClientConversationEmail" FROM versaostudio_app;

-- ============================================================================================
-- 4. As organizações com mensagens por ler, para a tarefa periódica (deploy/conversation-notify.sh)
-- ============================================================================================
-- Só os últimos 7 dias: uma mensagem esquecida há mais tempo não dá e-mail no primeiro dia da tarefa. Igual a
-- CONVERSATION_EMAIL_RULES em src/domain/conversations/emails.ts.
CREATE FUNCTION "app_conversation_email_orgs"() RETURNS TABLE ("organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT DISTINCT m."organizationId" FROM "ClientProjectMessage" m
         WHERE m."readAt" IS NULL AND m."createdAt" < now() - interval '15 minutes' AND m."createdAt" > now() - interval '7 days'
         ORDER BY 1 $$;

REVOKE ALL ON FUNCTION "client_conversation_email_guard"(), "app_conversation_email_orgs"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app_conversation_email_orgs"() TO versaostudio_app;
