-- Migração 029 (ADR-048, Etapa 1): a caixa de atendimento da equipa.
--
-- A equipa passa a ler e a responder às mensagens dos clientes e a mudar o estado dos pedidos de serviço, em
-- /admin/atendimento. Esta migração prepara a base para isso:
--   1. ClientProjectMessage e ClientServiceRequest passam a avisar "panel_change" (migração 016), para a caixa e o
--      contador do menu se actualizarem sozinhos;
--   2. duas funções com a regra do ADR-048 §3.2 (quem responde numa conversa, quem muda o estado de um pedido);
--   3. a guarda das mensagens passa a recusar a mensagem da equipa de quem não pode responder, e a leitura de quem
--      não pode responder (o administrador lê, mas não marca como lido);
--   4. uma guarda nova recusa a mudança de estado de um pedido a quem não a pode fazer;
--   5. as três permissões novas entram no catálogo das concessões pontuais.
-- Só acrescenta: 3 funções novas, 1 substituída, 3 triggers e a lista do CHECK. Não cria tabelas nem colunas e não
-- muda nenhuma linha. Rollback: docs/migrations/029-conversa-atendimento.md.

-- ============================================================================================
-- 1. Avisos (ADR-038): só o id da organização, como as outras 34 tabelas
-- ============================================================================================
CREATE TRIGGER "ClientProjectMessage_panel_change" AFTER INSERT OR UPDATE OR DELETE ON "ClientProjectMessage"
  FOR EACH ROW EXECUTE FUNCTION "panel_change_notify"();
CREATE TRIGGER "ClientServiceRequest_panel_change" AFTER INSERT OR UPDATE OR DELETE ON "ClientServiceRequest"
  FOR EACH ROW EXECUTE FUNCTION "panel_change_notify"();

-- ============================================================================================
-- 2. A regra do ADR-048 §3.2 (a mesma de src/domain/conversations/access.ts)
-- ============================================================================================
-- O gestor de conta conta só se ainda for membro activo (como nos avisos da P-26, src/infra/portal/team-events.ts).
CREATE FUNCTION "conversation_account_manager"(p_org text, p_client text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT cam."userId" FROM "ClientAccountManager" cam
      JOIN "Membership" m ON m."organizationId" = cam."organizationId" AND m."userId" = cam."userId" AND m."isActive"
      JOIN "User" u ON u.id = cam."userId" AND u."deletedAt" IS NULL
     WHERE cam."organizationId" = p_org AND cam."clientId" = p_client
  $$;

-- Responde (e marca como lido): o titular, quem recebeu a permissão como concessão pontual, o gestor de conta (sem
-- ele, o Financeiro e comercial) e, numa conversa de projecto, a equipa do projecto. Sempre membro activo.
CREATE FUNCTION "conversation_can_reply"(p_org text, p_user text, p_client text, p_project text) RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_role text;
  v_grants text[];
  v_manager text;
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  SELECT m."role"::text, m."grantedPermissions" INTO v_role, v_grants
    FROM "Membership" m JOIN "User" u ON u.id = m."userId"
   WHERE m."organizationId" = p_org AND m."userId" = p_user AND m."isActive" AND u."deletedAt" IS NULL;
  IF v_role IS NULL THEN RETURN false; END IF;
  IF v_role = 'OWNER' OR 'conversation:reply' = ANY (v_grants) THEN RETURN true; END IF;
  v_manager := conversation_account_manager(p_org, p_client);
  IF v_manager = p_user OR (v_manager IS NULL AND v_role = 'FINANCE_MANAGER') THEN RETURN true; END IF;
  RETURN p_project IS NOT NULL AND EXISTS (
    SELECT 1 FROM "ProjectAssignment" pa JOIN "Project" p ON p."organizationId" = pa."organizationId" AND p.id = pa."projectId"
     WHERE pa."organizationId" = p_org AND pa."projectId" = p_project AND pa."userId" = p_user AND p."clientId" = p_client);
END $$;

-- Muda o estado de um pedido: o titular e o administrador, quem recebeu a permissão como concessão pontual e o
-- Financeiro e comercial nas empresas de que é gestor de conta, ou nas que não têm gestor.
CREATE FUNCTION "service_request_can_review"(p_org text, p_user text, p_client text) RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_role text;
  v_grants text[];
  v_manager text;
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  SELECT m."role"::text, m."grantedPermissions" INTO v_role, v_grants
    FROM "Membership" m JOIN "User" u ON u.id = m."userId"
   WHERE m."organizationId" = p_org AND m."userId" = p_user AND m."isActive" AND u."deletedAt" IS NULL;
  IF v_role IS NULL THEN RETURN false; END IF;
  IF v_role IN ('OWNER', 'ADMIN') OR 'service_request:review' = ANY (v_grants) THEN RETURN true; END IF;
  IF v_role <> 'FINANCE_MANAGER' THEN RETURN false; END IF;
  v_manager := conversation_account_manager(p_org, p_client);
  RETURN v_manager IS NULL OR v_manager = p_user;
END $$;

-- ============================================================================================
-- 3. Guarda das mensagens (migração 022, com as regras da equipa)
-- ============================================================================================
-- O que já era: o autor é da equipa (membro activo) ou da empresa (ClientUser sem Membership); a base decide
-- fromClient; a mensagem nasce por ler; a leitura muda uma vez. Novo:
--   - a mensagem da equipa é escrita em nome do utilizador da sessão, e só por quem pode responder nessa conversa;
--   - a mensagem do cliente só a marca como lida quem da equipa pode responder; a da equipa, só um utilizador
--     dessa empresa.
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
-- 4. Estado dos pedidos: só quem pode (ADR-048 §4, service_request:review)
-- ============================================================================================
CREATE FUNCTION "client_service_request_review_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status"
     AND NOT service_request_can_review(OLD."organizationId", team_current_user(), OLD."clientId") THEN
    RAISE EXCEPTION 'ClientServiceRequest %: só o titular, o administrador ou o gestor de conta mudam o estado', OLD."id"
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'client_service_request_review';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ClientServiceRequest_review_guard" BEFORE UPDATE ON "ClientServiceRequest"
  FOR EACH ROW EXECUTE FUNCTION "client_service_request_review_guard"();

-- As funções não são da aplicação (os triggers chamam-nas); deploy/postgres/app-privileges.sql repete.
REVOKE ALL ON FUNCTION "conversation_account_manager"(text, text), "conversation_can_reply"(text, text, text, text),
  "service_request_can_review"(text, text, text), "client_service_request_review_guard"() FROM PUBLIC;

-- ============================================================================================
-- 5. Catálogo das concessões pontuais: entram as três do ADR-048 (igual a src/domain/identity/permissions.ts)
-- ============================================================================================
ALTER TABLE "Membership" DROP CONSTRAINT "Membership_granted_permissions_known";
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_granted_permissions_known" CHECK (
  "grantedPermissions" <@ ARRAY[
    'org:read', 'org:update', 'org:delete', 'user:read', 'user:invite', 'user:update',
    'user:change_role', 'user:deactivate', 'user:reset_mfa', 'session:revoke_any', 'lead:read', 'lead:create',
    'lead:update', 'lead:assign', 'lead:delete', 'client:read', 'client:create', 'client:update',
    'client:delete', 'proposal:read', 'proposal:create', 'proposal:send', 'proposal:delete', 'booking:read',
    'booking:create', 'booking:update', 'booking:confirm', 'booking:cancel', 'booking:reschedule', 'production:read',
    'production:update', 'production:assign', 'resource:read', 'resource:manage', 'availability:manage', 'invoice:read',
    'invoice:create', 'invoice:issue', 'invoice:void', 'payment:read', 'payment:request', 'payment:refund',
    'payment:override', 'ledger:read', 'reconciliation:run', 'price:read', 'price:manage', 'deliverable:read',
    'deliverable:create', 'deliverable:publish', 'deliverable:delete', 'deliverable:release', 'file:upload', 'file:download',
    'file:delete', 'file:read', 'file:update', 'file:purge', 'file:release_unscanned', 'file_category:manage',
    'content:read', 'content:create', 'content:publish', 'content:delete', 'campaign:read', 'campaign:create',
    'campaign:update', 'campaign:launch', 'post:read', 'post:create', 'post:approve', 'post:publish',
    'project:read', 'project:create', 'project:update', 'project:deploy', 'domain:manage', 'audit:read',
    'analytics:read', 'analytics:financial', 'deletion:approve', 'finance:amounts', 'panel:supervise', 'task:read',
    'task:assign', 'task:update', 'activity:log', 'activity:read_team', 'report:create', 'report:read',
    'approval:decide', 'expense:create', 'expense:read', 'expense:approve', 'time:log', 'time:read',
    'production:budget', 'payable:manage', 'sales:target', 'content:request', 'payroll:manage', 'proposal:respond',
    'review:respond', 'service_request:create', 'project_message:send', 'conversation:read', 'conversation:reply',
    'service_request:review'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);
