-- Migração 028, parte 2 (ADR-042 §4): o cliente passa a poder avisar a equipa.
--
-- Até aqui as acções do cliente na Área do Cliente (novo pedido, mensagem, resposta a uma proposta) só gravavam um
-- evento no outbox (DomainEvent), que ninguém processava: a equipa não sabia de nada. A 07/12, em produção, um
-- pedido de teste não chegou ao comercial nem à produção. A aplicação passa a gravar também a notificação da
-- equipa, na mesma transacção da acção. Mas a guarda da notificação (migração 20261125210000) só aceitava como
-- autor um membro activo da equipa, ou o sistema sem utilizador; na sessão do cliente o utilizador é o do cliente.
--
-- Regra nova na guarda (o resto fica como estava):
--   - um utilizador da empresa cliente (ClientUser da organização, sem nenhuma Membership nela, nem inactiva)
--     pode criar uma notificação em seu nome, só dos três tipos do cliente (CLIENT_REQUEST, CLIENT_MESSAGE,
--     CLIENT_APPROVAL), e o destinatário continua a ter de ser membro activo da equipa;
--   - os três tipos do cliente só nascem assim: nem um membro da equipa nem o sistema os escrevem.
-- Ler e marcar como lida continua só para o destinatário (as políticas de RLS não mudam).
-- Só substitui a função; não cria tabelas nem colunas e não muda nenhuma linha.

CREATE OR REPLACE FUNCTION "team_notification_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
  v_client_kind boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_client_kind := NEW."kind"::text IN ('CLIENT_REQUEST', 'CLIENT_MESSAGE', 'CLIENT_APPROVAL');
    IF v_client_kind THEN
      IF v_user IS NULL OR NEW."actorId" IS DISTINCT FROM v_user
         OR EXISTS (SELECT 1 FROM "Membership" m WHERE m."organizationId" = NEW."organizationId" AND m."userId" = v_user)
         OR NOT EXISTS (SELECT 1 FROM "ClientUser" cu WHERE cu."organizationId" = NEW."organizationId" AND cu."userId" = v_user) THEN
        RAISE EXCEPTION 'TeamNotification: um aviso do cliente é escrito por um utilizador da empresa cliente, em seu nome'
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'team_notification_client_actor';
      END IF;
    ELSIF (v_user IS NULL AND NEW."actorId" IS NOT NULL)
       OR (v_user IS NOT NULL AND (NEW."actorId" IS DISTINCT FROM v_user OR team_member_role(NEW."organizationId", v_user) IS NULL)) THEN
      RAISE EXCEPTION 'TeamNotification: o autor é o utilizador da sessão, membro activo (ou NULL numa tarefa de sistema)'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'team_notification_actor';
    END IF;
    IF team_member_role(NEW."organizationId", NEW."recipientId") IS NULL THEN
      RAISE EXCEPTION 'TeamNotification: o destinatário tem de ser membro activo da equipa'
        USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'team_notification_recipient';
    END IF;
    IF NEW."readAt" IS NOT NULL THEN
      RAISE EXCEPTION 'TeamNotification: nasce por ler'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'team_notification_insert';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."recipientId" IS DISTINCT FROM OLD."recipientId" OR NEW."actorId" IS DISTINCT FROM OLD."actorId"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."title" IS DISTINCT FROM OLD."title" OR NEW."body" IS DISTINCT FROM OLD."body"
     OR NEW."entityType" IS DISTINCT FROM OLD."entityType" OR NEW."entityId" IS DISTINCT FROM OLD."entityId"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'TeamNotification %: não muda, só se marca como lida', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'team_notification_immutable';
  END IF;
  IF OLD."readAt" IS NOT NULL OR NEW."readAt" IS NULL THEN
    RAISE EXCEPTION 'TeamNotification %: marca-se como lida uma vez', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'team_notification_read';
  END IF;
  IF v_user IS NULL OR v_user <> OLD."recipientId" THEN
    RAISE EXCEPTION 'TeamNotification %: só o destinatário a marca como lida', OLD."id"
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'team_notification_recipient_only';
  END IF;
  NEW."readAt" := now();
  RETURN NEW;
END $$;
