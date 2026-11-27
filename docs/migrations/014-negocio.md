# Migração 014 — negócio: contas a pagar, metas, etapas dos pipelines e pedidos de peças

**Data:** 2026-11-26 · **Migração:** `prisma/migrations/20261126150000_negocio`
**Decisão:** [ADR-036](../adr/ADR-036-paineis-de-negocio.md) (Fase 7 do [ADR-034](../adr/ADR-034-paineis-da-equipa.md);
escolhas do responsável a 26/11: «Acrescentar etapas», «Titular define», «Tabela nova simples», «Pedido vai ao
Produtor»)

Só acrescenta: 2 enums, valores novos em 5 enums, 2 tabelas, 3 colunas, CHECKs, RLS, 8 funções e os triggers das
guardas, e as três permissões novas na restrição das concessões pontuais. Escreve num só dado existente: a data de
fecho dos negócios já ganhos ou perdidos (a da conversão, ou a da última alteração).

**Estado:** aplicada só na base local de desenvolvimento e nas bases dos testes. **Não correu em produção.**
Antes de correr em qualquer ambiente que não seja local, o titular faz o backup (D5).

## O que muda

| Onde | O quê |
|---|---|
| `Payable` | Contas a pagar: tipo (`SUPPLIER`, `FREELANCER`, `SALARY`), beneficiário, descrição, valor > 0, moeda, vencimento, projecto (opcional), estado (`OPEN` → `PAID` ou `CANCELLED`), quem registou, quem pagou e quando |
| `SalesTarget` | Meta mensal (Kz) e % de comissão (0–10000 pontos base) de cada comercial; único por comercial e mês (dia 1) |
| `Lead.closedAt` | Data em que o negócio passou a ganho ou perdido (escrita pela base) |
| `Invoice.vnInvoiceId` | *Stub* da ligação ao VN INVOICE/AGT; vazio |
| `SocialMediaPost.editJobId` | A peça aprovada da fila de edição de que a publicação nasceu (FK composta à `EditJob`) |
| `LeadStatus` | `NEGOTIATION` (a seguir a `PROPOSAL_SENT`) |
| `PostStatus` | `IDEA`, `COPY`, `DESIGN` (antes de `PENDING_APPROVAL`) |
| `TaskSource` | `CONTENT_REQUEST` |
| `TeamActivityKind` | `LEAD_STAGE`, `POST_STATUS` |
| `TeamNotificationKind` | `SALES_TARGET` |
| `Membership_granted_permissions_known` | Aceita também `payable:manage`, `sales:target` e `content:request` |
| RLS | `Payable` e `SalesTarget` com isolamento por organização, activo e forçado |
| Privilégios da app | Sem `DELETE` nem `TRUNCATE` em `Payable`, `SalesTarget` e `Activity`. Repetido em `deploy/postgres/app-privileges.sql` |

**CHECKs:** `lead_closed_at` (ganho ou perdido ⇔ data de fecho); `post_values` (legenda 1–2200, até 30 hashtags,
métricas ≥ 0, endereço `https://`, agendada com data, publicada com data); `activity_text`; `payable_values`;
`sales_target_values`; o dinheiro e a moeda com os nomes que `tests/db/schema.test.ts` procura.

**Guardas (`SECURITY DEFINER`, fora do alcance da app):**

- Quem escreve é sempre o utilizador da sessão, membro activo (`business_actor`), e com o papel que traz a
  permissão ou a concessão pontual (`business_can`): contas a pagar (`payable:manage`), metas (`sales:target`),
  publicações (`post:create`/`post:approve`/`post:publish`) e pedidos de peça (`content:request`).
- **Negócio:** a base escreve a data de fecho ao passar a ganho ou perdido e limpa-a ao reabrir.
- **Follow-up (`Activity`):** marca-o o utilizador da sessão, por fazer; só ele o fecha, uma vez; não muda.
- **Publicação:**
  - nasce como ideia, ou já agendada (data futura) a partir de uma peça aprovada e enviada ao conteúdo;
  - avança um passo (Ideia → Copy → Design/Vídeo → Aprovação → Aprovada → Agendada → Publicada), recua enquanto
    não foi aprovada, sai de agendada para aprovada, ou arquiva; arquivada não muda;
  - a base escreve quem aprovou; agendar exige data futura; a data de publicação não é futura nem muda;
  - o texto e a rede mudam só antes da aprovação; as métricas e o endereço só numa publicada.
- **Pedido de peça:** uma tarefa `CONTENT_REQUEST` vai a um Produtor activo e parte de uma publicação em curso.
- **Conta a pagar:** registada e paga pelo utilizador da sessão; não muda; paga-se ou cancela-se uma vez (a base
  escreve as datas).
- **Meta:** definida em nome do utilizador da sessão, para um comercial (`SALES`) activo; o comercial e o mês não
  mudam.

## Dados existentes

- `Lead`: os negócios já ganhos ou perdidos recebem `closedAt` = data da conversão, ou da última alteração.
- Nada mais muda. As tabelas nascem vazias; as colunas novas nascem `NULL`.
- As CHECKs novas em `SocialMediaPost` e `Activity` validam as linhas existentes ao serem criadas: a migração
  falha (e nada se aplica) se houver alguma fora das regras. Na base local e nas de teste não havia nenhuma.

## Rollback

- **Aplicação:** a versão anterior não usa as tabelas novas. Mas lê o feed, as notificações, os negócios e as
  tarefas: se já houver linhas com os valores novos, o rollback da base (abaixo) é preciso antes de a pôr a correr.
- **A base**, só se for mesmo preciso e **só com backup e ordem expressa do titular**. Nunca corre pelo
  `deploy.sh`.
  - Apaga as contas a pagar e as metas, as datas de fecho, a ligação ao VN INVOICE (vazia) e a ligação das
    publicações às peças.
  - Os valores novos passam aos que existiam: Negociação → Proposta; Ideia, Copy e Design → `DRAFT`; os pedidos de
    peça → tarefas `MANUAL` (sem origem); o feed e as notificações → `SYSTEM` (o texto mantém-se).
  - Corre antes dos rollbacks da 013, da 012 e da 011, se forem precisos (a `SocialMediaPost` aponta para a
    `EditJob` da 013).
  - O teste `tests/db/panels.test.ts` corre este SQL numa base descartável, dentro de uma transacção revertida.

```sql
BEGIN;
DROP TRIGGER "Task_content_request_guard" ON "Task";
DROP TRIGGER "SocialMediaPost_guard" ON "SocialMediaPost";
DROP TRIGGER "Activity_guard" ON "Activity";
DROP TRIGGER "Lead_closed_guard" ON "Lead";
DROP TABLE "SalesTarget", "Payable";
DROP FUNCTION "task_content_request_guard"(), "post_guard"(), "post_stage_rank"(text), "activity_guard"(),
  "lead_closed_guard"(), "payable_guard"(), "sales_target_guard"(), "business_actor"(text),
  "business_can"(text, text, text, text[]);
DROP TYPE "PayableKind", "PayableStatus";
ALTER TABLE "SocialMediaPost" DROP CONSTRAINT "post_values";
ALTER TABLE "SocialMediaPost" DROP COLUMN "editJobId";
ALTER TABLE "Activity" DROP CONSTRAINT "activity_text";
GRANT DELETE ON "Activity" TO versaostudio_app;
ALTER TABLE "Lead" DROP CONSTRAINT "lead_closed_at";
DROP INDEX "Lead_organizationId_ownerId_status_idx";
ALTER TABLE "Lead" DROP COLUMN "closedAt";
ALTER TABLE "Invoice" DROP COLUMN "vnInvoiceId";
-- Negócios: Negociação volta a Proposta.
ALTER TABLE "Lead" ALTER COLUMN "status" DROP DEFAULT;
ALTER TYPE "LeadStatus" RENAME TO "LeadStatus_014";
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL_SENT', 'WON', 'LOST');
ALTER TABLE "Lead" ALTER COLUMN "status" TYPE "LeadStatus" USING (CASE WHEN "status"::text = 'NEGOTIATION'
  THEN 'PROPOSAL_SENT' ELSE "status"::text END)::"LeadStatus";
ALTER TABLE "Lead" ALTER COLUMN "status" SET DEFAULT 'NEW';
DROP TYPE "LeadStatus_014";
-- Publicações: Ideia, Copy e Design voltam a DRAFT.
ALTER TABLE "SocialMediaPost" ALTER COLUMN "status" DROP DEFAULT;
ALTER TYPE "PostStatus" RENAME TO "PostStatus_014";
CREATE TYPE "PostStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'FAILED', 'ARCHIVED');
ALTER TABLE "SocialMediaPost" ALTER COLUMN "status" TYPE "PostStatus" USING (CASE WHEN "status"::text IN
  ('IDEA', 'COPY', 'DESIGN') THEN 'DRAFT' ELSE "status"::text END)::"PostStatus";
ALTER TABLE "SocialMediaPost" ALTER COLUMN "status" SET DEFAULT 'DRAFT';
DROP TYPE "PostStatus_014";
-- Tarefas: os pedidos de peça passam a MANUAL, sem origem. A CHECK de origem (011) sai antes e volta igual; a
-- guarda das tarefas (a origem não muda) fica parada só durante esta troca.
ALTER TABLE "Task" DROP CONSTRAINT "task_state";
ALTER TABLE "Task" DISABLE TRIGGER "Task_guard";
UPDATE "Task" SET "sourceId" = NULL WHERE "source"::text = 'CONTENT_REQUEST';
ALTER TABLE "Task" ENABLE TRIGGER "Task_guard";
ALTER TABLE "Task" ALTER COLUMN "source" DROP DEFAULT;
ALTER TYPE "TaskSource" RENAME TO "TaskSource_014";
CREATE TYPE "TaskSource" AS ENUM ('MANUAL', 'LEAD', 'PROPOSAL', 'PROJECT', 'BOOKING', 'PRODUCTION', 'DELIVERABLE');
ALTER TABLE "Task" ALTER COLUMN "source" TYPE "TaskSource" USING (CASE WHEN "source"::text = 'CONTENT_REQUEST'
  THEN 'MANUAL' ELSE "source"::text END)::"TaskSource";
ALTER TABLE "Task" ALTER COLUMN "source" SET DEFAULT 'MANUAL';
DROP TYPE "TaskSource_014";
ALTER TABLE "Task" ADD CONSTRAINT "task_state"
  CHECK ((("status" = 'DONE') = ("completedAt" IS NOT NULL))
     AND (("source" = 'MANUAL') = ("sourceId" IS NULL))
     AND ("sourceId" IS NULL OR char_length("sourceId") BETWEEN 1 AND 64));
-- Feed e notificações sem os valores novos (passam a SYSTEM). A CHECK do feed (011) sai antes e volta igual.
ALTER TABLE "TeamActivity" DROP CONSTRAINT "team_activity_text";
ALTER TYPE "TeamActivityKind" RENAME TO "TeamActivityKind_014";
CREATE TYPE "TeamActivityKind" AS ENUM ('WORK_LOG', 'TASK_CREATED', 'TASK_STATUS', 'REPORT_SENT', 'APPROVAL_REQUESTED',
  'APPROVAL_DECIDED', 'EXPENSE_SUBMITTED', 'EXPENSE_DECIDED', 'TIME_LOGGED', 'FILE_UPLOADED', 'DELIVERABLE_STATUS',
  'PROJECT_STAGE', 'SYSTEM', 'SHOOT_CREATED', 'SHOOT_STATUS', 'EDIT_STATUS', 'PRODUCTION_NOTE');
ALTER TABLE "TeamActivity" ALTER COLUMN "kind" TYPE "TeamActivityKind" USING (CASE WHEN "kind"::text IN
  ('LEAD_STAGE', 'POST_STATUS') THEN 'SYSTEM' ELSE "kind"::text END)::"TeamActivityKind";
DROP TYPE "TeamActivityKind_014";
ALTER TABLE "TeamActivity" ADD CONSTRAINT "team_activity_text"
  CHECK (char_length(btrim("summary")) BETWEEN 1 AND 500
     AND (("entityType" IS NULL) = ("entityId" IS NULL))
     AND ("entityType" IS NULL OR char_length("entityType") BETWEEN 1 AND 40)
     AND ("entityId" IS NULL OR char_length("entityId") BETWEEN 1 AND 64)
     AND ("kind" <> 'WORK_LOG' OR "actorId" IS NOT NULL));
ALTER TYPE "TeamNotificationKind" RENAME TO "TeamNotificationKind_014";
CREATE TYPE "TeamNotificationKind" AS ENUM ('TASK_ASSIGNED', 'TASK_STATUS', 'REPORT_RECEIVED', 'APPROVAL_REQUESTED',
  'APPROVAL_DECIDED', 'EXPENSE_DECIDED', 'COMMENT', 'SYSTEM', 'SHOOT_ASSIGNED', 'EDIT_ASSIGNED', 'PRODUCTION_NOTE',
  'EQUIPMENT_REQUEST', 'EQUIPMENT_DECIDED', 'READY_FOR_CONTENT');
ALTER TABLE "TeamNotification" ALTER COLUMN "kind" TYPE "TeamNotificationKind" USING (CASE WHEN "kind"::text =
  'SALES_TARGET' THEN 'SYSTEM' ELSE "kind"::text END)::"TeamNotificationKind";
DROP TYPE "TeamNotificationKind_014";
-- As permissões saem das concessões pontuais e da restrição (a lista volta a ser a da 013).
UPDATE "Membership" SET "grantedPermissions" = array_remove(array_remove(array_remove("grantedPermissions",
  'payable:manage'), 'sales:target'), 'content:request')
 WHERE "grantedPermissions" && ARRAY['payable:manage', 'sales:target', 'content:request'];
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
    'expense:create', 'expense:read', 'expense:approve', 'time:log', 'time:read', 'production:budget'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261126150000_negocio';
COMMIT;
```

## Testes

- **`tests/db/business.test.ts`:**
  - privilégios da app; as funções fora da app; RLS das tabelas novas;
  - as recusas da base:
    - escrever em nome de outro, ou por quem não é membro activo;
    - mudar ou apagar uma conta a pagar; pagar duas vezes; valor ≤ 0;
    - meta para quem não é comercial; mudar o comercial ou o mês; dia ≠ 1;
    - publicação: nascer noutra etapa, saltar etapas, recuar depois de aprovada, agendar no passado, mudar o
      texto depois de aprovada, métricas antes de publicada, mudar uma arquivada;
    - pedido de peça a quem não é Produtor, ou sem publicação em curso;
    - follow-up em nome de outro; fechar o de outro; fechar duas vezes;
    - a data de fecho dos negócios (escrita, limpa ao reabrir);
    - dados de outra organização.
- **Ajustados:**
  - `schema.test.ts`: o total de tabelas, das que têm RLS e das colunas de moeda;
  - `panels.test.ts`: o catálogo das concessões (99) e o rollback, com o desta migração primeiro.
