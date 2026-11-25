-- Migração 011 (ADR-034, 25/11): painéis da equipa.
--   1. Tabelas Task, TeamActivity, TeamReport, Approval, Expense e TimeEntry (geradas pelo Prisma:
--      prisma migrate diff --from-schema <anterior> --to-schema prisma/schema.prisma)
--   2. Regras das tabelas (CHECK) e uma aprovação pendente por registo
--   3. RLS forçada e privilégios: TeamActivity só de acrescentar; sem DELETE na app, menos as horas
--   4. Guardas: quem cria é o utilizador da sessão, membro activo; quem decide tem o papel certo, não é quem
--      pediu, e decide uma vez; o registo não muda depois de criado (só o estado e a decisão)
--   5. Concessões pontuais (Membership.grantedPermissions): a lista aceite passa ao catálogo inteiro (95)
-- Só acrescenta (tipos, tabelas, índices, funções, triggers). A restrição das concessões é substituída por
-- uma mais larga (aceita tudo o que a anterior aceitava). A versão anterior da aplicação não usa estas tabelas.

-- ============================================================================================
-- 1. Tabelas
-- ============================================================================================
CREATE TYPE "TaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'REVIEW', 'DONE', 'CANCELLED');

CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

CREATE TYPE "TaskSource" AS ENUM ('MANUAL', 'LEAD', 'PROPOSAL', 'PROJECT', 'BOOKING', 'PRODUCTION', 'DELIVERABLE');

CREATE TYPE "TeamActivityKind" AS ENUM ('WORK_LOG', 'TASK_CREATED', 'TASK_STATUS', 'REPORT_SENT', 'APPROVAL_REQUESTED', 'APPROVAL_DECIDED', 'EXPENSE_SUBMITTED', 'EXPENSE_DECIDED', 'TIME_LOGGED', 'FILE_UPLOADED', 'DELIVERABLE_STATUS', 'PROJECT_STAGE', 'SYSTEM');

CREATE TYPE "TeamReportKind" AS ENUM ('UPDATE', 'BLOCKER', 'APPROVAL_REQUEST');

CREATE TYPE "ApprovalKind" AS ENUM ('PROPOSAL', 'QUOTE', 'FINAL_DELIVERABLE');

CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

CREATE TYPE "ExpenseCategory" AS ENUM ('TRANSPORT', 'EQUIPMENT', 'MEALS', 'ACCOMMODATION', 'SUPPLIES', 'SERVICES', 'OTHER');

CREATE TYPE "ExpenseStatus" AS ENUM ('SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED');

CREATE TABLE "Task" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "TaskStatus" NOT NULL DEFAULT 'TODO',
    "priority" "TaskPriority" NOT NULL DEFAULT 'NORMAL',
    "assigneeId" TEXT,
    "createdById" TEXT NOT NULL,
    "projectId" TEXT,
    "bookingId" TEXT,
    "source" "TaskSource" NOT NULL DEFAULT 'MANUAL',
    "sourceId" TEXT,
    "dueAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TeamActivity" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "actorId" TEXT,
    "kind" "TeamActivityKind" NOT NULL,
    "summary" TEXT NOT NULL,
    "entityType" TEXT,
    "entityId" TEXT,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamActivity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TeamReport" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "kind" "TeamReportKind" NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "message" TEXT NOT NULL,
    "attachmentFileId" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "readAt" TIMESTAMPTZ(3),
    "readById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamReport_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Approval" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" "ApprovalKind" NOT NULL,
    "proposalId" TEXT,
    "deliverableId" TEXT,
    "summary" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Approval_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "submittedById" TEXT NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "spentOn" DATE NOT NULL,
    "projectId" TEXT,
    "receiptFileId" TEXT,
    "status" "ExpenseStatus" NOT NULL DEFAULT 'SUBMITTED',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TimeEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workedOn" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "description" TEXT,
    "projectId" TEXT,
    "taskId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "TimeEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Task_organizationId_assigneeId_status_idx" ON "Task"("organizationId", "assigneeId", "status");

CREATE INDEX "Task_organizationId_status_dueAt_idx" ON "Task"("organizationId", "status", "dueAt");

CREATE INDEX "Task_organizationId_projectId_idx" ON "Task"("organizationId", "projectId");

CREATE UNIQUE INDEX "Task_organizationId_id_key" ON "Task"("organizationId", "id");

CREATE INDEX "TeamActivity_organizationId_occurredAt_idx" ON "TeamActivity"("organizationId", "occurredAt");

CREATE INDEX "TeamActivity_organizationId_actorId_occurredAt_idx" ON "TeamActivity"("organizationId", "actorId", "occurredAt");

CREATE INDEX "TeamReport_organizationId_readAt_createdAt_idx" ON "TeamReport"("organizationId", "readAt", "createdAt");

CREATE INDEX "TeamReport_organizationId_authorId_createdAt_idx" ON "TeamReport"("organizationId", "authorId", "createdAt");

CREATE UNIQUE INDEX "TeamReport_organizationId_id_key" ON "TeamReport"("organizationId", "id");

CREATE INDEX "Approval_organizationId_status_createdAt_idx" ON "Approval"("organizationId", "status", "createdAt");

CREATE INDEX "Approval_organizationId_requestedById_createdAt_idx" ON "Approval"("organizationId", "requestedById", "createdAt");

CREATE UNIQUE INDEX "Approval_organizationId_id_key" ON "Approval"("organizationId", "id");

CREATE INDEX "Expense_organizationId_status_createdAt_idx" ON "Expense"("organizationId", "status", "createdAt");

CREATE INDEX "Expense_organizationId_submittedById_createdAt_idx" ON "Expense"("organizationId", "submittedById", "createdAt");

CREATE INDEX "Expense_organizationId_projectId_idx" ON "Expense"("organizationId", "projectId");

CREATE UNIQUE INDEX "Expense_organizationId_id_key" ON "Expense"("organizationId", "id");

CREATE INDEX "TimeEntry_organizationId_userId_workedOn_idx" ON "TimeEntry"("organizationId", "userId", "workedOn");

CREATE INDEX "TimeEntry_organizationId_projectId_workedOn_idx" ON "TimeEntry"("organizationId", "projectId", "workedOn");

ALTER TABLE "Task" ADD CONSTRAINT "Task_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Task" ADD CONSTRAINT "Task_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "Task" ADD CONSTRAINT "Task_organizationId_projectId_fkey" FOREIGN KEY ("organizationId", "projectId") REFERENCES "Project"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Task" ADD CONSTRAINT "Task_organizationId_bookingId_fkey" FOREIGN KEY ("organizationId", "bookingId") REFERENCES "Booking"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TeamActivity" ADD CONSTRAINT "TeamActivity_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TeamActivity" ADD CONSTRAINT "TeamActivity_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "TeamReport" ADD CONSTRAINT "TeamReport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TeamReport" ADD CONSTRAINT "TeamReport_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "TeamReport" ADD CONSTRAINT "TeamReport_organizationId_attachmentFileId_fkey" FOREIGN KEY ("organizationId", "attachmentFileId") REFERENCES "FileObject"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Approval" ADD CONSTRAINT "Approval_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Approval" ADD CONSTRAINT "Approval_organizationId_proposalId_fkey" FOREIGN KEY ("organizationId", "proposalId") REFERENCES "Proposal"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Approval" ADD CONSTRAINT "Approval_organizationId_deliverableId_fkey" FOREIGN KEY ("organizationId", "deliverableId") REFERENCES "Deliverable"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Approval" ADD CONSTRAINT "Approval_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_organizationId_projectId_fkey" FOREIGN KEY ("organizationId", "projectId") REFERENCES "Project"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_organizationId_receiptFileId_fkey" FOREIGN KEY ("organizationId", "receiptFileId") REFERENCES "FileObject"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_organizationId_projectId_fkey" FOREIGN KEY ("organizationId", "projectId") REFERENCES "Project"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_organizationId_taskId_fkey" FOREIGN KEY ("organizationId", "taskId") REFERENCES "Task"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================================
-- 2. Regras das tabelas
-- ============================================================================================
-- Textos curtos e com conteúdo; referências a outras entidades em par (tipo e id) e com tamanho limitado.
ALTER TABLE "Task" ADD CONSTRAINT "task_text"
  CHECK (char_length(btrim("title")) BETWEEN 1 AND 200
     AND ("description" IS NULL OR char_length("description") BETWEEN 1 AND 4000)
     AND char_length("createdById") BETWEEN 1 AND 64);
ALTER TABLE "Task" ADD CONSTRAINT "task_state"
  CHECK ((("status" = 'DONE') = ("completedAt" IS NOT NULL))
     AND (("source" = 'MANUAL') = ("sourceId" IS NULL))
     AND ("sourceId" IS NULL OR char_length("sourceId") BETWEEN 1 AND 64));

ALTER TABLE "TeamActivity" ADD CONSTRAINT "team_activity_text"
  CHECK (char_length(btrim("summary")) BETWEEN 1 AND 500
     AND (("entityType" IS NULL) = ("entityId" IS NULL))
     AND ("entityType" IS NULL OR char_length("entityType") BETWEEN 1 AND 40)
     AND ("entityId" IS NULL OR char_length("entityId") BETWEEN 1 AND 64)
     AND ("kind" <> 'WORK_LOG' OR "actorId" IS NOT NULL));

ALTER TABLE "TeamReport" ADD CONSTRAINT "team_report_text"
  CHECK (char_length(btrim("message")) BETWEEN 1 AND 4000
     AND (("entityType" IS NULL) = ("entityId" IS NULL))
     AND ("entityType" IS NULL OR char_length("entityType") BETWEEN 1 AND 40)
     AND ("entityId" IS NULL OR char_length("entityId") BETWEEN 1 AND 64)
     AND (("readAt" IS NULL) = ("readById" IS NULL)));

-- Cada tipo de aprovação aponta para um registo do tipo certo: propostas e orçamentos para a proposta, o
-- entregável final para o entregável.
ALTER TABLE "Approval" ADD CONSTRAINT "approval_target"
  CHECK ((("kind" IN ('PROPOSAL', 'QUOTE')) = ("proposalId" IS NOT NULL))
     AND (("kind" = 'FINAL_DELIVERABLE') = ("deliverableId" IS NOT NULL)));
ALTER TABLE "Approval" ADD CONSTRAINT "approval_decision"
  CHECK (char_length(btrim("summary")) BETWEEN 1 AND 300
     AND ("decisionNote" IS NULL OR (char_length("decisionNote") BETWEEN 1 AND 300 AND "status" = 'REJECTED'))
     AND (("status" = 'PENDING') = ("decidedAt" IS NULL))
     AND (("status" = 'PENDING') = ("decidedById" IS NULL)));
-- Um só pedido pendente por registo e tipo.
CREATE UNIQUE INDEX "Approval_one_pending" ON "Approval"("organizationId", "kind", coalesce("proposalId", "deliverableId"))
  WHERE "status" = 'PENDING';

-- Dinheiro: BigInt na unidade menor, positivo, moeda ISO com 3 letras (regra 1).
-- As duas regras gerais da casa (nomes que o teste do esquema procura) + a da despesa: nunca zero.
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_currency_iso4217" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_amountMinor_nonnegative" CHECK ("amountMinor" >= 0);
ALTER TABLE "Expense" ADD CONSTRAINT "expense_amount" CHECK ("amountMinor" > 0);
ALTER TABLE "Expense" ADD CONSTRAINT "expense_decision"
  CHECK (char_length(btrim("description")) BETWEEN 1 AND 300
     AND ("decisionNote" IS NULL OR (char_length("decisionNote") BETWEEN 1 AND 300 AND "status" = 'REJECTED'))
     AND (("status" = 'SUBMITTED') = ("decidedAt" IS NULL))
     AND (("status" = 'SUBMITTED') = ("decidedById" IS NULL)));

ALTER TABLE "TimeEntry" ADD CONSTRAINT "time_entry_values"
  CHECK ("minutes" BETWEEN 1 AND 1440
     AND ("description" IS NULL OR char_length("description") BETWEEN 1 AND 300));

-- ============================================================================================
-- 3. RLS forçada e privilégios
-- ============================================================================================
ALTER TABLE "Task" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Task" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Task_tenant_isolation" ON "Task" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());
ALTER TABLE "TeamActivity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TeamActivity" FORCE ROW LEVEL SECURITY;
CREATE POLICY "TeamActivity_tenant_isolation" ON "TeamActivity" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());
ALTER TABLE "TeamReport" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TeamReport" FORCE ROW LEVEL SECURITY;
CREATE POLICY "TeamReport_tenant_isolation" ON "TeamReport" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());
ALTER TABLE "Approval" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Approval" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Approval_tenant_isolation" ON "Approval" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());
ALTER TABLE "Expense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Expense" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Expense_tenant_isolation" ON "Expense" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());
ALTER TABLE "TimeEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TimeEntry" FORCE ROW LEVEL SECURITY;
CREATE POLICY "TimeEntry_tenant_isolation" ON "TimeEntry" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

-- O feed da equipa é só de acrescentar, como a auditoria (o app-privileges.sql encontra-o pelo nome do trigger).
REVOKE UPDATE, DELETE, TRUNCATE ON "TeamActivity" FROM versaostudio_app;
CREATE TRIGGER "TeamActivity_append_only_row" BEFORE UPDATE OR DELETE ON "TeamActivity" FOR EACH ROW EXECUTE FUNCTION "append_only_guard"();
CREATE TRIGGER "TeamActivity_append_only_truncate" BEFORE TRUNCATE ON "TeamActivity" FOR EACH STATEMENT EXECUTE FUNCTION "append_only_guard"();
-- Tarefas, relatórios, aprovações e despesas não se apagam (cancelam-se); as horas sim, só as próprias (guarda).
-- Repetido em deploy/postgres/app-privileges.sql.
REVOKE DELETE, TRUNCATE ON "Task", "TeamReport", "Approval", "Expense" FROM versaostudio_app;
REVOKE TRUNCATE ON "TimeEntry" FROM versaostudio_app;

-- ============================================================================================
-- 4. Guardas
-- ============================================================================================
-- Utilizador da transacção (o que app_set_tenant validou) e o seu papel activo nesta organização.
-- NULL numa tarefa de sistema (sem utilizador, declarada pelo código).
CREATE FUNCTION "team_current_user"() RETURNS text
  LANGUAGE sql STABLE SET search_path = public, pg_temp
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '') $$;

CREATE FUNCTION "team_member_role"(p_org text, p_user text) RETURNS "Role"
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT m."role" FROM "Membership" m JOIN "User" u ON u.id = m."userId"
     WHERE m."organizationId" = p_org AND m."userId" = p_user AND m."isActive" AND u."deletedAt" IS NULL
  $$;

-- Dia de calendário em Luanda (as datas sem hora das despesas e das horas são dias de Luanda).
CREATE FUNCTION "team_luanda_today"() RETURNS date
  LANGUAGE sql STABLE SET search_path = public, pg_temp
  AS $$ SELECT (now() AT TIME ZONE 'Africa/Luanda')::date $$;

-- Tarefas.
--   INSERT: quem cria é o utilizador da sessão, membro activo (ou «system» numa tarefa de sistema); o
--           responsável, se houver, é membro activo. A base escreve as datas.
--   UPDATE: quem criou, de onde veio e quando não mudam; o novo responsável é membro activo; concluir marca
--           a data, reabrir limpa-a.
CREATE FUNCTION "task_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (v_user IS NULL AND NEW."createdById" <> 'system')
       OR (v_user IS NOT NULL AND (NEW."createdById" IS DISTINCT FROM v_user OR team_member_role(NEW."organizationId", v_user) IS NULL)) THEN
      RAISE EXCEPTION 'Task: quem cria é o utilizador da sessão, membro activo da equipa'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'task_creator';
    END IF;
    NEW."createdAt" := now();
  ELSE
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
       OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
       OR NEW."source" IS DISTINCT FROM OLD."source" OR NEW."sourceId" IS DISTINCT FROM OLD."sourceId" THEN
      RAISE EXCEPTION 'Task %: quem criou, a origem e a data não mudam', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'task_immutable';
    END IF;
  END IF;
  IF NEW."assigneeId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."assigneeId" IS DISTINCT FROM OLD."assigneeId")
     AND team_member_role(NEW."organizationId", NEW."assigneeId") IS NULL THEN
    RAISE EXCEPTION 'Task: o responsável tem de ser membro activo da equipa'
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'task_assignee';
  END IF;
  IF NEW."status" = 'DONE' AND (TG_OP = 'INSERT' OR OLD."status" <> 'DONE') THEN
    NEW."completedAt" := now();
  ELSIF NEW."status" <> 'DONE' THEN
    NEW."completedAt" := NULL;
  ELSE
    NEW."completedAt" := OLD."completedAt";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Task_guard" BEFORE INSERT OR UPDATE ON "Task" FOR EACH ROW EXECUTE FUNCTION "task_guard"();

-- Feed: com sessão, cada um escreve só em seu nome e no momento; sem sessão, só eventos do sistema.
CREATE FUNCTION "team_activity_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
BEGIN
  IF (v_user IS NULL AND NEW."actorId" IS NOT NULL)
     OR (v_user IS NOT NULL AND (NEW."actorId" IS DISTINCT FROM v_user OR team_member_role(NEW."organizationId", v_user) IS NULL)) THEN
    RAISE EXCEPTION 'TeamActivity: cada um regista só em seu nome, como membro activo da equipa'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'team_activity_actor';
  END IF;
  NEW."occurredAt" := now();
  RETURN NEW;
END $$;
CREATE TRIGGER "TeamActivity_guard" BEFORE INSERT ON "TeamActivity" FOR EACH ROW EXECUTE FUNCTION "team_activity_guard"();

-- «Reportar ao Titular»: envia-se em nome próprio; depois só muda a leitura, uma vez, por um OWNER activo.
CREATE FUNCTION "team_report_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_user IS NULL OR NEW."authorId" IS DISTINCT FROM v_user OR team_member_role(NEW."organizationId", v_user) IS NULL THEN
      RAISE EXCEPTION 'TeamReport: quem envia é o utilizador da sessão, membro activo da equipa'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'team_report_author';
    END IF;
    IF NEW."readAt" IS NOT NULL OR NEW."readById" IS NOT NULL THEN
      RAISE EXCEPTION 'TeamReport: um relatório nasce por ler'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'team_report_insert';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."authorId" IS DISTINCT FROM OLD."authorId" OR NEW."kind" IS DISTINCT FROM OLD."kind"
     OR NEW."urgent" IS DISTINCT FROM OLD."urgent" OR NEW."message" IS DISTINCT FROM OLD."message"
     OR NEW."attachmentFileId" IS DISTINCT FROM OLD."attachmentFileId" OR NEW."entityType" IS DISTINCT FROM OLD."entityType"
     OR NEW."entityId" IS DISTINCT FROM OLD."entityId" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'TeamReport %: o relatório não muda, só se marca como lido', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'team_report_immutable';
  END IF;
  IF OLD."readAt" IS NOT NULL OR NEW."readAt" IS NULL THEN
    RAISE EXCEPTION 'TeamReport %: marca-se como lido uma vez', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'team_report_read';
  END IF;
  IF v_user IS NULL OR team_member_role(OLD."organizationId", v_user) IS DISTINCT FROM 'OWNER' THEN
    RAISE EXCEPTION 'TeamReport %: só o titular (OWNER activo) lê os relatórios', OLD."id"
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'team_report_owner';
  END IF;
  NEW."readById" := v_user;
  NEW."readAt" := now();
  RETURN NEW;
END $$;
CREATE TRIGGER "TeamReport_guard" BEFORE INSERT OR UPDATE ON "TeamReport" FOR EACH ROW EXECUTE FUNCTION "team_report_guard"();

-- Aprovações (propostas, orçamentos, entregáveis finais).
--   INSERT: pede o utilizador da sessão, membro activo; nasce pendente.
--   UPDATE: o pedido não muda; decide-se uma vez: aprovar e rejeitar só um OWNER activo que não pediu;
--           cancelar só quem pediu. Quem e quando, a base escreve.
CREATE FUNCTION "approval_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_user IS NULL OR NEW."requestedById" IS DISTINCT FROM v_user OR team_member_role(NEW."organizationId", v_user) IS NULL THEN
      RAISE EXCEPTION 'Approval: quem pede é o utilizador da sessão, membro activo da equipa'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'approval_requester';
    END IF;
    IF NEW."status" <> 'PENDING' THEN
      RAISE EXCEPTION 'Approval: um pedido nasce pendente'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_insert';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."proposalId" IS DISTINCT FROM OLD."proposalId"
     OR NEW."deliverableId" IS DISTINCT FROM OLD."deliverableId" OR NEW."summary" IS DISTINCT FROM OLD."summary"
     OR NEW."requestedById" IS DISTINCT FROM OLD."requestedById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'Approval %: o pedido não muda, só se decide', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_immutable';
  END IF;
  IF OLD."status" <> 'PENDING' OR NEW."status" = 'PENDING' THEN
    RAISE EXCEPTION 'Approval %: só um pedido pendente se decide, uma vez', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'approval_transition';
  END IF;
  IF NEW."status" IN ('APPROVED', 'REJECTED') THEN
    IF v_user IS NULL OR team_member_role(OLD."organizationId", v_user) IS DISTINCT FROM 'OWNER' THEN
      RAISE EXCEPTION 'Approval %: só o titular (OWNER activo) decide', OLD."id"
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'approval_owner';
    END IF;
    IF v_user = OLD."requestedById" THEN
      RAISE EXCEPTION 'Approval %: ninguém decide o próprio pedido', OLD."id"
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'approval_own';
    END IF;
  ELSE -- CANCELLED
    IF v_user IS NULL OR v_user <> OLD."requestedById" THEN
      RAISE EXCEPTION 'Approval %: só quem pediu cancela', OLD."id"
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'approval_cancel';
    END IF;
    NEW."decisionNote" := NULL;
  END IF;
  IF NEW."status" = 'APPROVED' THEN NEW."decisionNote" := NULL; END IF;
  NEW."decidedById" := v_user;
  NEW."decidedAt" := now();
  RETURN NEW;
END $$;
CREATE TRIGGER "Approval_guard" BEFORE INSERT OR UPDATE ON "Approval" FOR EACH ROW EXECUTE FUNCTION "approval_guard"();

-- Despesas: pede-se em nome próprio, com um dia que não está no futuro (Luanda); o pedido não muda; aprovar
-- e rejeitar só um OWNER ou FINANCE_MANAGER activo que não pediu; cancelar só quem pediu. Uma decisão só.
CREATE FUNCTION "expense_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
  v_role "Role";
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_user IS NULL OR NEW."submittedById" IS DISTINCT FROM v_user OR team_member_role(NEW."organizationId", v_user) IS NULL THEN
      RAISE EXCEPTION 'Expense: quem pede é o utilizador da sessão, membro activo da equipa'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'expense_submitter';
    END IF;
    IF NEW."status" <> 'SUBMITTED' THEN
      RAISE EXCEPTION 'Expense: um pedido de despesa nasce por decidir'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_insert';
    END IF;
    IF NEW."spentOn" > team_luanda_today() THEN
      RAISE EXCEPTION 'Expense: a despesa não pode ser de um dia futuro'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_date';
    END IF;
    NEW."createdAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."submittedById" IS DISTINCT FROM OLD."submittedById" OR NEW."category" IS DISTINCT FROM OLD."category"
     OR NEW."description" IS DISTINCT FROM OLD."description" OR NEW."amountMinor" IS DISTINCT FROM OLD."amountMinor"
     OR NEW."currency" IS DISTINCT FROM OLD."currency" OR NEW."spentOn" IS DISTINCT FROM OLD."spentOn"
     OR NEW."projectId" IS DISTINCT FROM OLD."projectId" OR NEW."receiptFileId" IS DISTINCT FROM OLD."receiptFileId"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'Expense %: o pedido não muda, só se decide', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_immutable';
  END IF;
  IF OLD."status" <> 'SUBMITTED' OR NEW."status" = 'SUBMITTED' THEN
    RAISE EXCEPTION 'Expense %: só um pedido por decidir se decide, uma vez', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_transition';
  END IF;
  IF NEW."status" IN ('APPROVED', 'REJECTED') THEN
    v_role := CASE WHEN v_user IS NULL THEN NULL ELSE team_member_role(OLD."organizationId", v_user) END;
    IF v_role IS NULL OR v_role NOT IN ('OWNER', 'FINANCE_MANAGER') THEN
      RAISE EXCEPTION 'Expense %: só o titular ou o gestor financeiro (activos) decidem', OLD."id"
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'expense_approver';
    END IF;
    IF v_user = OLD."submittedById" THEN
      RAISE EXCEPTION 'Expense %: ninguém decide a própria despesa', OLD."id"
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'expense_own';
    END IF;
  ELSE -- CANCELLED
    IF v_user IS NULL OR v_user <> OLD."submittedById" THEN
      RAISE EXCEPTION 'Expense %: só quem pediu cancela', OLD."id"
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'expense_cancel';
    END IF;
    NEW."decisionNote" := NULL;
  END IF;
  IF NEW."status" = 'APPROVED' THEN NEW."decisionNote" := NULL; END IF;
  NEW."decidedById" := v_user;
  NEW."decidedAt" := now();
  RETURN NEW;
END $$;
CREATE TRIGGER "Expense_guard" BEFORE INSERT OR UPDATE ON "Expense" FOR EACH ROW EXECUTE FUNCTION "expense_guard"();

-- Horas: cada um regista, corrige e apaga só as suas; nunca num dia futuro (Luanda); no máximo 24 h por
-- pessoa e dia (o bloqueio serializa dois registos ao mesmo tempo). Sem sessão (remoção de uma organização,
-- pelo dono da base) o DELETE passa.
CREATE FUNCTION "time_entry_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
  v_total integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF v_user IS NOT NULL AND v_user <> OLD."userId" THEN
      RAISE EXCEPTION 'TimeEntry %: cada um apaga só as suas horas', OLD."id"
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'time_entry_owner';
    END IF;
    RETURN OLD;
  END IF;
  IF v_user IS NULL OR NEW."userId" IS DISTINCT FROM v_user OR team_member_role(NEW."organizationId", v_user) IS NULL
     OR (TG_OP = 'UPDATE' AND (OLD."userId" IS DISTINCT FROM v_user OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
                               OR NEW."id" IS DISTINCT FROM OLD."id")) THEN
    RAISE EXCEPTION 'TimeEntry: cada um regista só as suas horas, como membro activo da equipa'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'time_entry_owner';
  END IF;
  IF NEW."workedOn" > team_luanda_today() THEN
    RAISE EXCEPTION 'TimeEntry: as horas não podem ser de um dia futuro'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'time_entry_date';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('time:' || NEW."organizationId" || ':' || NEW."userId" || ':' || NEW."workedOn"::text));
  SELECT coalesce(sum(t."minutes"), 0) INTO v_total FROM "TimeEntry" t
   WHERE t."organizationId" = NEW."organizationId" AND t."userId" = NEW."userId" AND t."workedOn" = NEW."workedOn"
     AND t."id" <> NEW."id";
  IF v_total + NEW."minutes" > 1440 THEN
    RAISE EXCEPTION 'TimeEntry: mais de 24 horas no mesmo dia'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'time_entry_day_total';
  END IF;
  IF TG_OP = 'INSERT' THEN NEW."createdAt" := now(); ELSE NEW."createdAt" := OLD."createdAt"; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "TimeEntry_guard" BEFORE INSERT OR UPDATE OR DELETE ON "TimeEntry" FOR EACH ROW EXECUTE FUNCTION "time_entry_guard"();

-- Nenhuma destas funções é da aplicação (os triggers chamam-nas); deploy/postgres/app-privileges.sql repete.
REVOKE ALL ON FUNCTION "team_current_user"(), "team_member_role"(text, text), "team_luanda_today"(), "task_guard"(),
  "team_activity_guard"(), "team_report_guard"(), "approval_guard"(), "expense_guard"(), "time_entry_guard"() FROM PUBLIC;

-- ============================================================================================
-- 5. Concessões pontuais: o catálogo inteiro (95 permissões, src/domain/identity/permissions.ts)
-- ============================================================================================
-- A restrição de 17/11 só conhecia as 73 permissões de então: as acrescentadas depois (file:read, deletion:approve,
-- as dos painéis…) não se podiam conceder. A nova aceita tudo o que a anterior aceitava, e as novas;
-- tests/db/panels.test.ts confirma que a lista é igual ao catálogo do código.
ALTER TABLE "Membership" DROP CONSTRAINT "Membership_granted_permissions_known";
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_granted_permissions_known" CHECK (
  "grantedPermissions" <@ ARRAY[
    'org:read', 'org:update', 'org:delete', 'user:read', 'user:invite', 'user:update',
    'user:change_role', 'user:deactivate', 'user:reset_mfa', 'session:revoke_any', 'lead:read', 'lead:create',
    'lead:update', 'lead:assign', 'lead:delete', 'client:read', 'client:create', 'client:update',
    'client:delete', 'proposal:read', 'proposal:create', 'proposal:send', 'proposal:delete', 'booking:read',
    'booking:create', 'booking:update', 'booking:confirm', 'booking:cancel', 'booking:reschedule', 'production:read',
    'production:update', 'production:assign', 'resource:read', 'resource:manage', 'availability:manage', 'invoice:read',
    'invoice:create', 'invoice:issue', 'invoice:void', 'payment:read', 'payment:refund', 'payment:override',
    'ledger:read', 'reconciliation:run', 'price:read', 'price:manage', 'deliverable:read', 'deliverable:create',
    'deliverable:publish', 'deliverable:delete', 'deliverable:release', 'file:upload', 'file:download', 'file:delete',
    'file:read', 'file:update', 'file:purge', 'file:release_unscanned', 'file_category:manage', 'content:read',
    'content:create', 'content:publish', 'content:delete', 'campaign:read', 'campaign:create', 'campaign:update',
    'campaign:launch', 'post:read', 'post:create', 'post:approve', 'post:publish', 'project:read',
    'project:create', 'project:update', 'project:deploy', 'domain:manage', 'audit:read', 'analytics:read',
    'analytics:financial', 'deletion:approve', 'finance:amounts', 'panel:supervise', 'task:read', 'task:assign',
    'task:update', 'activity:log', 'activity:read_team', 'report:create', 'report:read', 'approval:decide',
    'expense:create', 'expense:read', 'expense:approve', 'time:log', 'time:read'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);
