-- Privilégios do papel da aplicação (versaostudio_app). Idempotente: pode correr quantas vezes for preciso.
--
-- OBRIGATÓRIO DEPOIS DE QUALQUER pg_restore (deploy/README.md §5). Porquê: num servidor novo, o
-- deploy/postgres/init/02-app-role.sh define privilégios por omissão (ALTER DEFAULT PRIVILEGES) que
-- dão SELECT/INSERT/UPDATE/DELETE em cada tabela criada pelo dono. O pg_restore cria as tabelas, esses
-- privilégios entram, e o dump só acrescenta GRANTs — nunca retira. O livro-razão e a auditoria
-- voltariam a aceitar UPDATE e DELETE do papel da aplicação (o trigger continuaria a recusar, mas
-- perdia-se uma das duas camadas). Encontrado no teste de recuperação da Etapa 5 (2026-11-16).
--
-- Uso: psql -U versaostudio_owner -d versaostudio -v ON_ERROR_STOP=1 -f deploy/postgres/app-privileges.sql

-- Tabelas normais: leitura e escrita.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO versaostudio_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO versaostudio_app;

-- O histórico de migrações é só do dono.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON public._prisma_migrations FROM versaostudio_app;
  END IF;
END $$;

-- Tabelas só de acrescentar: as que têm o trigger append_only (criado nas migrações). A lista vem
-- da própria base, para não divergir das migrações; o deploy/checks/verify.sh confirma as quatro.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT DISTINCT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
           WHERE g.tgname LIKE '%\_append\_only\_row' AND c.relnamespace = 'public'::regnamespace LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM versaostudio_app', t);
  END LOOP;
END $$;

-- Armazenamento (migração 004, ST-4): o consumo só muda pelo trigger de FileObject (a aplicação
-- lê); a política nasce com a organização e não se apaga (a aplicação lê e altera).
DO $$
BEGIN
  IF to_regclass('public."StorageUsage"') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public."StorageUsage" FROM versaostudio_app;
    REVOKE INSERT, DELETE, TRUNCATE ON public."StoragePolicy" FROM versaostudio_app;
  END IF;
  -- Fase 7 (biblioteca, migração 20261120090000): a aplicação nunca apaga linhas de ficheiros nem de
  -- categorias. A eliminação é lógica; a definitiva tira o objecto do R2 e a linha fica no histórico.
  IF to_regclass('public."FileObject"') IS NOT NULL THEN
    REVOKE DELETE, TRUNCATE ON public."FileObject" FROM versaostudio_app;
    REVOKE DELETE, TRUNCATE ON public."FileCategory" FROM versaostudio_app;
  END IF;
  -- ADR-033 (migração 20261125090000): o registo das autorizações de eliminação nunca se apaga.
  IF to_regclass('public."DeletionRequest"') IS NOT NULL THEN
    REVOKE DELETE, TRUNCATE ON public."DeletionRequest" FROM versaostudio_app;
  END IF;
  -- ADR-034 (migração 20261125180000): tarefas, relatórios, aprovações e despesas cancelam-se, não se apagam;
  -- as horas apagam-se (só as próprias, pela guarda). O feed (TeamActivity) é só de acrescentar (bloco acima).
  IF to_regclass('public."Task"') IS NOT NULL THEN
    REVOKE DELETE, TRUNCATE ON public."Task", public."TeamReport", public."Approval", public."Expense" FROM versaostudio_app;
    REVOKE TRUNCATE ON public."TimeEntry" FROM versaostudio_app;
  END IF;
  -- ADR-034, Fase 4 (migração 20261125210000): as notificações não se apagam; ficam lidas.
  IF to_regclass('public."TeamNotification"') IS NOT NULL THEN
    REVOKE DELETE, TRUNCATE ON public."TeamNotification" FROM versaostudio_app;
  END IF;
  -- ADR-035 (migração 20261126090000): sessões, edições, versões, comentários, requisições e notas não se apagam;
  -- versões e notas não mudam; a equipa e o equipamento de uma sessão tiram-se, não se mudam.
  IF to_regclass('public."Shoot"') IS NOT NULL THEN
    REVOKE DELETE, TRUNCATE ON public."Shoot", public."EditJob", public."EditVersion", public."ReviewComment",
      public."EquipmentRequest", public."ProductionNote" FROM versaostudio_app;
    REVOKE UPDATE ON public."EditVersion", public."ProductionNote", public."ShootCrew", public."ShootEquipment" FROM versaostudio_app;
    REVOKE TRUNCATE ON public."ShootCrew", public."ShootEquipment", public."ShootFile" FROM versaostudio_app;
  END IF;
  -- ADR-036 (migração 20261126150000): contas a pagar e metas cancelam-se ou mudam, não se apagam; os follow-ups
  -- (Activity) fecham-se, não se apagam.
  IF to_regclass('public."Payable"') IS NOT NULL THEN
    REVOKE DELETE, TRUNCATE ON public."Payable", public."SalesTarget", public."Activity" FROM versaostudio_app;
  END IF;
  -- ADR-037 (migração 20261127090000): o histórico das fases dos projectos escreve-o só a base (trigger); a app lê.
  IF to_regclass('public."ProjectStageTransition"') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public."ProjectStageTransition" FROM versaostudio_app;
  END IF;
  -- ADR-042 Fase 3 (migração 20261126180000): os convites de cliente revogam-se, nunca se apagam.
  IF to_regclass('public."ClientInvitation"') IS NOT NULL THEN
    REVOKE DELETE, TRUNCATE ON public."ClientInvitation" FROM versaostudio_app;
  END IF;
  -- ADR-042 Fase 4 (migração 20261126200000): pedidos, anexos e mensagens do portal nunca se apagam; nos
  -- pedidos a equipa muda só o estado, nas mensagens só a leitura muda.
  IF to_regclass('public."ClientServiceRequest"') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public."ClientServiceRequest" FROM versaostudio_app;
    GRANT UPDATE ("status", "updatedAt") ON public."ClientServiceRequest" TO versaostudio_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON public."ClientServiceRequestFile" FROM versaostudio_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON public."ClientProjectMessage" FROM versaostudio_app;
    GRANT UPDATE ("readAt") ON public."ClientProjectMessage" TO versaostudio_app;
    REVOKE TRUNCATE ON public."ClientAccountManager" FROM versaostudio_app;
  END IF;
END $$;

-- Migração 030 (ADR-048): o registo dos e-mails de aviso das conversas só acrescenta.
DO $$
BEGIN
  IF to_regclass('public."ClientConversationEmail"') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public."ClientConversationEmail" FROM versaostudio_app;
  END IF;
END $$;

-- Migração 025 (ADR-046): um pedido de pagamento cancela-se, com motivo; nunca se apaga.
DO $$
BEGIN
  IF to_regclass('public."PaymentRequest"') IS NOT NULL THEN
    REVOKE DELETE, TRUNCATE ON public."PaymentRequest" FROM versaostudio_app;
  END IF;
END $$;

-- Migração 023 (ADR-042 Fase 5): a resposta do cliente a uma proposta fica como foi dada.
DO $$
BEGIN
  IF to_regclass('public."ClientProposalResponse"') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public."ClientProposalResponse" FROM versaostudio_app;
  END IF;
END $$;

-- Funções do projecto (não as das extensões): ninguém executa por omissão; a aplicação executa
-- só as que usa (ADR-013). app_create_organization não: cria uma organização com qualquer OWNER e
-- só o bootstrap a chama, com o dono do esquema (P-10, secrets-and-owner-bootstrap.md §4.3). O dump repõe estes privilégios, mas repetir não custa e corrige
-- qualquer função nova criada sem o REVOKE.
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, versaostudio_app', f);
  END LOOP;
  IF to_regprocedure('app_set_tenant(text,text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION app_current_org(), app_set_tenant(text, text), app_user_memberships(text),
      app_user_client_links(text) TO versaostudio_app;
  END IF;
  -- Etapa 6 (ADR-014 §2.8): procurar um convite pelo hash do token, antes de haver contexto.
  IF to_regprocedure('app_find_invitation(text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION app_find_invitation(text) TO versaostudio_app;
  END IF;
  -- Fase 4 do armazenamento: diferenças dos contadores na organização do contexto e a lista de
  -- organizações para a reconciliação diária.
  IF to_regprocedure('app_storage_usage_drift()') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION app_storage_usage_drift(), app_storage_organizations() TO versaostudio_app;
  END IF;
  -- Fase 6 (ST-6.1): saldo do projecto calculado do livro-razão, com o RLS de quem chama.
  IF to_regprocedure('app_project_balance(text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION app_project_balance(text) TO versaostudio_app;
  END IF;
  -- Fase 8 (ADR-022): repetir a verificação de um ficheiro em ERROR. As funções do verificador
  -- (scanner_*) só as executa o versaostudio_scanner; o REVOKE acima não lhe tira nada.
  IF to_regprocedure('app_request_rescan(text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION app_request_rescan(text) TO versaostudio_app;
  END IF;
  -- ADR-042 Fase 3: o convite de cliente pelo hash do código e as empresas do utilizador no portal.
  IF to_regprocedure('app_find_client_invitation(text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION app_find_client_invitation(text), app_client_portal_links(text) TO versaostudio_app;
  END IF;
  -- ADR-046 Fase A (migração 026): o verificador de pagamentos e a página pública /pagar/<código> lêem antes de
  -- haver contexto de organização. Cada função devolve só o que precisa: nunca o NIF, o e-mail nem o telefone.
  IF to_regprocedure('app_payment_watch(text,text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION app_payment_watch(text, text), app_awaiting_payments(integer), app_public_payment_request(text) TO versaostudio_app;
  END IF;
  -- ADR-046 etapa 9 (migração 027): a tarefa periódica encontra os comprovativos por enviar de todas as
  -- organizações. Devolve só o identificador e a organização; o resto lê-se dentro da organização.
  IF to_regprocedure('app_queued_emails(text,integer)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION app_queued_emails(text, integer) TO versaostudio_app;
  END IF;
  -- ADR-048 Etapa 2 (migração 030): a tarefa dos avisos por e-mail encontra as organizações com mensagens por ler.
  -- Devolve só o identificador da organização; o resto lê-se dentro dela.
  IF to_regprocedure('app_conversation_email_orgs()') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION app_conversation_email_orgs() TO versaostudio_app;
  END IF;
END $$;

-- Fase 6 (ST-6.1, ADR-019): Project.balanceMinor e Project.financialStatus deixaram de ser fonte (o
-- saldo vem do livro-razão). A aplicação perde o INSERT e o UPDATE da tabela e recebe-os de volta
-- coluna a coluna, menos essas duas. A lista vem da própria base, por isso uma coluna nova de Project
-- fica coberta no deploy seguinte (que corre este ficheiro depois das migrações).
DO $$
DECLARE cols text;
BEGIN
  IF to_regclass('public."Project"') IS NOT NULL THEN
    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'Project' AND column_name NOT IN ('balanceMinor', 'financialStatus');
    REVOKE INSERT, UPDATE ON public."Project" FROM versaostudio_app;
    EXECUTE format('GRANT INSERT (%s), UPDATE (%s) ON public."Project" TO versaostudio_app', cols, cols);
  END IF;
END $$;

-- Fase 8 (ST-8.5/8.6, ADR-022): o resultado da verificação só o escreve o verificador. O GRANT do
-- início devolve à aplicação o UPDATE da tabela inteira; aqui volta a ser coluna a coluna, sem as
-- colunas da verificação. O INSERT fica na tabela (o trigger FileObject_scan_guard só aceita linhas
-- novas PENDING e sem resultado). Uma coluna nova de FileObject fica coberta no deploy seguinte.
-- Desde a migração 008 (ADR-024), também sem uploadedByClient.
DO $$
DECLARE cols text;
BEGIN
  IF to_regclass('public."FileObject"') IS NOT NULL AND EXISTS (
       SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'FileObject' AND column_name = 'scanStatus') THEN
    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'FileObject'
       AND column_name NOT IN ('scanStatus', 'scanAttempts', 'scanStartedAt', 'scannedAt', 'scanResult', 'sha256VerifiedAt', 'uploadedByClient');
    REVOKE UPDATE ON public."FileObject" FROM versaostudio_app;
    EXECUTE format('GRANT UPDATE (%s) ON public."FileObject" TO versaostudio_app', cols);
    -- Um REVOKE da tabela não tira privilégios de coluna dados antes: tirar os das colunas da
    -- verificação explicitamente cobre uma base onde alguém os tenha dado à mão.
    REVOKE UPDATE ("scanStatus", "scanAttempts", "scanStartedAt", "scannedAt", "scanResult", "sha256VerifiedAt")
      ON public."FileObject" FROM versaostudio_app;
    -- Migração 008 (ADR-024): quem enviou decide-o a base, no INSERT.
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'FileObject' AND column_name = 'uploadedByClient') THEN
      REVOKE UPDATE ("uploadedByClient") ON public."FileObject" FROM versaostudio_app;
    END IF;
  END IF;
END $$;
