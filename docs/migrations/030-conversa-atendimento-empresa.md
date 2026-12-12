# Migração 030: conversa de atendimento da empresa e e-mails de aviso

`prisma/migrations/20261211090000_conversa_atendimento_empresa` ([ADR-048](../adr/ADR-048-conversa-cliente-equipa.md),
Etapa 2). Vem depois da [029](029-conversa-atendimento.md).

## Porquê

Um pedido de um serviço novo, sem projecto, não tinha onde continuar: a equipa respondia por telefone, WhatsApp ou
e-mail. A Etapa 2 traz a conversa de atendimento da empresa (D2) e os e-mails de aviso quando uma mensagem fica por
ler (D3 ao cliente, D4 à equipa).

## O que faz

1. **Mensagens sem projecto.** `ClientProjectMessage.projectId` passa a opcional: vazio é a conversa de atendimento
   da empresa. Uma chave nova para `Client` (organização e empresa) garante a empresa quando não há projecto, e um
   índice parcial serve a conversa de atendimento por ordem.
2. **O pedido que abriu a mensagem.** Coluna `requestId`, única, com chave para `ClientServiceRequest`. A guarda das
   mensagens (`client_project_message_guard`) mantém tudo o que fazia na 029 e acrescenta a regra
   `client_project_message_request`: a mensagem de um pedido é do cliente que o fez, na conversa do pedido (o mesmo
   projecto, ou a de atendimento quando o pedido não tem projecto).
3. **Tabela `ClientConversationEmail`**: cada e-mail de aviso enviado, com a pessoa, o lado (`CLIENT` ou `TEAM`) e a
   última mensagem avisada. RLS por organização. Só acrescenta (`UPDATE`, `DELETE` e `TRUNCATE` retirados à
   aplicação). A guarda `ClientConversationEmail_guard` põe a hora da base e recusa:
   - uma mensagem de outra conversa ou do lado errado (`client_conversation_email_message`);
   - um destinatário que não é da empresa (ao cliente) nem membro activo (à equipa)
     (`client_conversation_email_recipient`);
   - um segundo e-mail à mesma pessoa, na mesma conversa, em menos de uma hora (`client_conversation_email_hourly`).
   Um índice único recusa um segundo e-mail pela mesma mensagem à mesma pessoa.
4. **`app_conversation_email_orgs()`** (`SECURITY DEFINER`): as organizações com mensagens por ler há mais de 15
   minutos e menos de 7 dias. A tarefa `deploy/conversation-notify.sh` começa por aqui e lê o resto dentro de cada
   organização. Devolve só o identificador.

Só acrescenta: não apaga dados, colunas nem tabelas, e não muda nenhuma linha.

## Antes de correr fora do ambiente local

Avisar o responsável para fazer a cópia manual (`deploy/backup.sh manual`), como em todas as migrações. Esta não é
destrutiva. O `deploy.sh` faz também a sua cópia `pre-deploy` antes de a aplicar.

O `deploy.sh` aplica `deploy/postgres/app-privileges.sql` (o registo só acrescenta; a aplicação executa
`app_conversation_email_orgs`) e o `deploy/system/apply.sh` (o cron da tarefa, de 5 em 5 minutos).

## Depois de aplicar

`tests/db/conversation-service.test.ts` prova, com a aplicação verdadeira e a RLS: o pedido sem projecto abre a
conversa de atendimento, quem a lê e quem responde, as guardas novas, os e-mails (uma vez por hora, nunca duas vezes
pela mesma mensagem, nunca com o texto), o IDOR entre organizações e este rollback. O `verify.sh` confere a guarda,
os privilégios, a função, o cron e a última execução da tarefa.

## Rollback

**Atenção: a imagem anterior não foi feita para mensagens sem projecto.** Enquanto ninguém fizer um pedido sem
projecto nem escrever na conversa de atendimento, a imagem anterior funciona com a migração aplicada. Depois disso,
a caixa da equipa da imagem anterior pode falhar ao encontrar uma conversa sem projecto. Nesse caso, a saída é
corrigir para a frente (imagem nova com a correcção), não voltar atrás.

Para voltar à imagem anterior antes de existirem mensagens sem projecto:
`deploy/deploy.sh $(cat /opt/versaostudio/shared/previous_tag)`. Desligue primeiro a tarefa dos e-mails (tire a
linha `conversation-notify.sh` do crontab do «deploy»): a imagem anterior não tem o comando.

Para desfazer também a base, com o dono do esquema. Os registos dos e-mails enviados perdem-se (a tabela sai); as
mensagens e os pedidos ficam todos. Se já houver mensagens sem projecto, o `SET NOT NULL` falha e a transacção
inteira desfaz-se sem mudar nada: não apague mensagens para o forçar. O teste `tests/db/conversation-service.test.ts`
corre este bloco numa base descartável:

```sql
BEGIN;
DROP FUNCTION "app_conversation_email_orgs"();
DROP TABLE "ClientConversationEmail";
DROP FUNCTION "client_conversation_email_guard"();
DROP TYPE "ConversationEmailAudience";
DROP INDEX "ClientProjectMessage_organizationId_id_key";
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
ALTER TABLE "ClientProjectMessage" DROP CONSTRAINT "ClientProjectMessage_organizationId_requestId_fkey";
DROP INDEX "ClientProjectMessage_requestId_key";
ALTER TABLE "ClientProjectMessage" DROP COLUMN "requestId";
DROP INDEX "ClientProjectMessage_service_conversation_idx";
ALTER TABLE "ClientProjectMessage" DROP CONSTRAINT "ClientProjectMessage_organizationId_clientId_fkey";
ALTER TABLE "ClientProjectMessage" ALTER COLUMN "projectId" SET NOT NULL;
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261211090000_conversa_atendimento_empresa';
COMMIT;
```

Depois de desfazer a base, a imagem nova não pode voltar a correr sem a migração. Volte primeiro à imagem anterior.
