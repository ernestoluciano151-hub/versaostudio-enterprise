# Migração 029: caixa de atendimento da equipa

`prisma/migrations/20261210090000_conversa_atendimento` ([ADR-048](../adr/ADR-048-conversa-cliente-equipa.md),
Etapa 1). Vem depois da [028](028-avisos-do-cliente.md).

## Porquê

A equipa não tinha ecrã para ler os pedidos de serviço e as mensagens dos clientes, nem para responder dentro do
site. A Etapa 1 do ADR-048 traz a caixa de atendimento (`/admin/atendimento`). A base passa a repetir a regra de
quem lê e quem responde (ADR-048 §3.2), para que quem passe à frente da aplicação seja recusado.

## O que faz

1. **Avisos `panel_change`** (migração 016) em `ClientProjectMessage` e `ClientServiceRequest`: a caixa e o
   contador do menu actualizam-se sozinhos, como os painéis. Só o id da organização, nunca o texto. Passam a ser 36
   tabelas a avisar.
2. **Três funções com a regra** (`SECURITY DEFINER`, sem execução pela aplicação):
   - `conversation_account_manager(org, client)`: o gestor de conta, só se ainda for membro activo;
   - `conversation_can_reply(org, user, client, project)`: o titular, quem recebeu `conversation:reply` como
     concessão pontual, o gestor de conta (sem ele, o Financeiro e comercial) e, numa conversa de projecto, a equipa
     do projecto;
   - `service_request_can_review(org, user, client)`: o titular e o administrador, quem recebeu
     `service_request:review` como concessão pontual e o Financeiro e comercial nas empresas de que é gestor de
     conta, ou nas que não têm gestor.
3. **A guarda das mensagens** (`client_project_message_guard`, da 022) mantém tudo o que fazia e acrescenta:
   - a mensagem da equipa é escrita em nome do utilizador da sessão, e só por quem pode responder nessa conversa;
   - a mensagem do cliente só a marca como lida quem pode responder (o administrador lê, mas não marca);
   - a mensagem da equipa só a marca como lida um utilizador da empresa.
4. **Uma guarda nova nos pedidos** (`ClientServiceRequest_review_guard`): mudar o estado exige
   `service_request_can_review`.
5. **O catálogo das concessões pontuais** (`Membership_granted_permissions_known`) passa a aceitar
   `conversation:read`, `conversation:reply` e `service_request:review`.

Só acrescenta. Não cria tabelas nem colunas e não muda nenhuma linha.

## Antes de correr fora do ambiente local

Avisar o responsável para fazer a cópia manual (`deploy/backup.sh manual`), como em todas as migrações. Esta não é
destrutiva. O `deploy.sh` faz também a sua cópia `pre-deploy` antes de a aplicar.

A imagem anterior funciona com a migração aplicada: a equipa não escrevia mensagens nem mudava o estado dos
pedidos, e o cliente continua a escrever e a ler como antes.

## Depois de aplicar

`tests/db/conversations.test.ts` prova, com a aplicação verdadeira e a RLS: quem responde e quem não responde em
cada conversa, a leitura que só quem responde faz, a mudança de estado dos pedidos, os avisos `panel_change` e
este rollback. `tests/db/live.test.ts` conta as 36 tabelas que avisam e `tests/db/panels.test.ts` compara o
catálogo das concessões com o código.

## Rollback

O rollback normal é voltar à imagem anterior: `deploy/deploy.sh $(cat /opt/versaostudio/shared/previous_tag)`. Ela
funciona com a migração aplicada.

Para desfazer também a base, com o dono do esquema. As concessões pontuais das três permissões novas, se alguém as
tiver recebido, saem (o catálogo antigo não as aceita); as mensagens e os pedidos ficam todos. O
`SET CONSTRAINTS "Membership_keeps_owner" IMMEDIATE` é como na 018: o trigger do titular é diferido e, sem isto, o
`UPDATE` das concessões deixaria eventos pendentes e o `ALTER TABLE` falharia («pending trigger events»). O teste
`tests/db/conversations.test.ts` corre este bloco numa base descartável, com uma concessão a sair:

```sql
BEGIN;
SET CONSTRAINTS "Membership_keeps_owner" IMMEDIATE;
DROP TRIGGER "ClientProjectMessage_panel_change" ON "ClientProjectMessage";
DROP TRIGGER "ClientServiceRequest_panel_change" ON "ClientServiceRequest";
DROP TRIGGER "ClientServiceRequest_review_guard" ON "ClientServiceRequest";
DROP FUNCTION "client_service_request_review_guard"();
CREATE OR REPLACE FUNCTION "client_project_message_guard"() RETURNS trigger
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
DROP FUNCTION "service_request_can_review"(text, text, text);
DROP FUNCTION "conversation_can_reply"(text, text, text, text);
DROP FUNCTION "conversation_account_manager"(text, text);
UPDATE "Membership" SET "grantedPermissions" =
  array_remove(array_remove(array_remove("grantedPermissions", 'conversation:read'), 'conversation:reply'), 'service_request:review')
 WHERE "grantedPermissions" && ARRAY['conversation:read', 'conversation:reply', 'service_request:review']::text[];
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
    'review:respond', 'service_request:create', 'project_message:send'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261210090000_conversa_atendimento';
COMMIT;
```

Depois de desfazer, a imagem nova não pode voltar a correr sem a migração: a caixa de atendimento escreveria sem a
guarda da base. Volte primeiro à imagem anterior.
