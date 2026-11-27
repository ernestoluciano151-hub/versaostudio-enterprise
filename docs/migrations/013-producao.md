# Migração 013 — produção: sessões, captações, fila de edição e orçamento de produção

**Data:** 2026-11-26 · **Migração:** `prisma/migrations/20261126090000_producao`
**Decisão:** [ADR-035](../adr/ADR-035-paineis-de-producao.md) (Fase 6 do [ADR-034](../adr/ADR-034-paineis-da-equipa.md);
`production:budget` escolhida pelo responsável a 26/11)

Só acrescenta: 5 enums, valores novos em 2 enums, 9 tabelas, 1 coluna, CHECKs, RLS, 10 funções e os triggers das
guardas, e a permissão nova na restrição das concessões pontuais. Não altera nem apaga dados.

**Estado:** aplicada só na base local de desenvolvimento e nas bases dos testes. **Não correu em produção.**
Antes de correr em qualquer ambiente que não seja local, o titular faz o backup (D5).

## O que muda

| Onde | O quê |
|---|---|
| `Shoot` | A folha de produção: projecto, tipo (`PHOTO`/`VIDEO`), título, briefing, local, início e fim (até 14 dias), estado, shot list e checklist (até 50 linhas `{text, done}`), quem criou |
| `ShootCrew`, `ShootEquipment`, `ShootFile` | Equipa escalada, equipamento reservado e ficheiros da sessão (com «favorita») |
| `EditJob`, `EditVersion`, `ReviewComment` | Fila de edição, versões V1, V2… e comentários por timecode |
| `EquipmentRequest`, `ProductionNote` | Requisições de equipamento e notas ou problemas no local |
| `Project.productionBudgetMinor` | Orçamento de produção, opcional, ≥ 0 |
| `TeamActivityKind` | `SHOOT_CREATED`, `SHOOT_STATUS`, `EDIT_STATUS`, `PRODUCTION_NOTE` |
| `TeamNotificationKind` | `SHOOT_ASSIGNED`, `EDIT_ASSIGNED`, `PRODUCTION_NOTE`, `EQUIPMENT_REQUEST`, `EQUIPMENT_DECIDED`, `READY_FOR_CONTENT` |
| `Membership_granted_permissions_known` | Aceita também `production:budget` |
| RLS | As 9 tabelas com isolamento por organização, activo e forçado |
| Privilégios da app | Sem `DELETE` em sessões, edições, versões, comentários, requisições e notas; sem `UPDATE` em versões, notas, equipa e equipamento (tiram-se e voltam a pôr-se); notas só de acrescentar (trigger). Repetido em `deploy/postgres/app-privileges.sql` |

**Guardas (`SECURITY DEFINER`, fora do alcance da app):**

- Quem escreve é sempre o utilizador da sessão, membro activo (`production_actor`).
- **Sessão:** nasce agendada; projecto, tipo e criador não mudam; cancelada não muda. O estado avança um passo
  do seu tipo, ou cancela:
  - fotografia: Agendada → Captada → Seleccionada → Retocada → Entregue;
  - vídeo: Agendado → Captado → Backup → Enviado para edição.
  
  Seleccionada exige uma favorita; Backup exige um ficheiro concluído no armazenamento. Mudar as horas volta a
  verificar o equipamento.
- **Equipa, equipamento e ficheiros:**
  - a equipa são membros activos;
  - o equipamento é `EQUIPMENT` activo e livre no período, sem outra sessão nem uma reserva que conte (o
    bloqueio por equipamento serializa dois pedidos ao mesmo tempo);
  - o ficheiro é do projecto da sessão, concluído e não eliminado, e só a favorita muda.
- **Edição:**
  - nasce por iniciar; os passos são os do prompt (das revisões volta a «Em edição»);
  - aprovar exige uma versão; uma vez aprovada, só se envia ao conteúdo, uma vez;
  - a base escreve as datas.
- **Versão:** o número é o seguinte, dado pela base. O ficheiro é do projecto, concluído e não eliminado. Uma
  edição fechada não recebe versões.
- **Comentário:** só se marca como resolvido, uma vez (a base escreve quem e quando).
- **Requisição:** quem pede é o utilizador da sessão. Decide outra pessoa, uma vez, e rejeitar leva motivo. Só
  quem pediu a cancela.

## Dados existentes

Nenhum muda. As tabelas nascem vazias; a coluna nova nasce `NULL` em todos os projectos.

## Rollback

- **Aplicação:** a versão anterior não usa as tabelas novas. Mas lê o feed e as notificações: se já houver
  linhas com os tipos novos, o rollback da base (abaixo) é preciso antes de a pôr a correr.
- **A base**, só se for mesmo preciso e **só com backup e ordem expressa do titular**. Nunca corre pelo
  `deploy.sh`.
  - Apaga as sessões, as edições, as requisições e as notas, e os orçamentos de produção.
  - O feed é só de acrescentar: as suas linhas ficam, e os tipos novos passam a `SYSTEM` (o texto mantém-se).
    O mesmo nas notificações.
  - Corre antes dos rollbacks da 012 e da 011, se forem precisos.
  - O teste `tests/db/panels.test.ts` corre este SQL numa base descartável, dentro de uma transacção revertida.

```sql
BEGIN;
DROP TABLE "ProductionNote", "EquipmentRequest", "ReviewComment", "EditVersion", "EditJob", "ShootFile",
  "ShootEquipment", "ShootCrew", "Shoot";
DROP FUNCTION "shoot_guard"(), "shoot_part_guard"(), "edit_job_guard"(), "edit_version_guard"(),
  "review_comment_guard"(), "equipment_request_guard"(), "production_note_guard"(), "production_actor"(text),
  "production_list_ok"(jsonb), "production_equipment_busy"(text, text, timestamptz, timestamptz, text);
DROP TYPE "ShootKind", "ShootStatus", "EditStatus", "EquipmentRequestStatus", "ProductionNoteKind";
ALTER TABLE "Project" DROP CONSTRAINT "Project_productionBudgetMinor_nonnegative";
ALTER TABLE "Project" DROP COLUMN "productionBudgetMinor";
-- Tipos do feed e das notificações sem os valores novos (os que existiam passam a SYSTEM). A CHECK do feed (011)
-- compara o tipo com um texto: sai antes da troca e volta igual depois.
ALTER TABLE "TeamActivity" DROP CONSTRAINT "team_activity_text";
ALTER TYPE "TeamActivityKind" RENAME TO "TeamActivityKind_013";
CREATE TYPE "TeamActivityKind" AS ENUM ('WORK_LOG', 'TASK_CREATED', 'TASK_STATUS', 'REPORT_SENT', 'APPROVAL_REQUESTED',
  'APPROVAL_DECIDED', 'EXPENSE_SUBMITTED', 'EXPENSE_DECIDED', 'TIME_LOGGED', 'FILE_UPLOADED', 'DELIVERABLE_STATUS',
  'PROJECT_STAGE', 'SYSTEM');
ALTER TABLE "TeamActivity" ALTER COLUMN "kind" TYPE "TeamActivityKind" USING (CASE WHEN "kind"::text IN
  ('SHOOT_CREATED', 'SHOOT_STATUS', 'EDIT_STATUS', 'PRODUCTION_NOTE') THEN 'SYSTEM' ELSE "kind"::text END)::"TeamActivityKind";
DROP TYPE "TeamActivityKind_013";
ALTER TABLE "TeamActivity" ADD CONSTRAINT "team_activity_text"
  CHECK (char_length(btrim("summary")) BETWEEN 1 AND 500
     AND (("entityType" IS NULL) = ("entityId" IS NULL))
     AND ("entityType" IS NULL OR char_length("entityType") BETWEEN 1 AND 40)
     AND ("entityId" IS NULL OR char_length("entityId") BETWEEN 1 AND 64)
     AND ("kind" <> 'WORK_LOG' OR "actorId" IS NOT NULL));
ALTER TYPE "TeamNotificationKind" RENAME TO "TeamNotificationKind_013";
CREATE TYPE "TeamNotificationKind" AS ENUM ('TASK_ASSIGNED', 'TASK_STATUS', 'REPORT_RECEIVED', 'APPROVAL_REQUESTED',
  'APPROVAL_DECIDED', 'EXPENSE_DECIDED', 'COMMENT', 'SYSTEM');
ALTER TABLE "TeamNotification" ALTER COLUMN "kind" TYPE "TeamNotificationKind" USING (CASE WHEN "kind"::text IN
  ('SHOOT_ASSIGNED', 'EDIT_ASSIGNED', 'PRODUCTION_NOTE', 'EQUIPMENT_REQUEST', 'EQUIPMENT_DECIDED', 'READY_FOR_CONTENT')
  THEN 'SYSTEM' ELSE "kind"::text END)::"TeamNotificationKind";
DROP TYPE "TeamNotificationKind_013";
-- A permissão sai das concessões pontuais e da restrição (a lista volta a ser a da 011).
UPDATE "Membership" SET "grantedPermissions" = array_remove("grantedPermissions", 'production:budget')
 WHERE 'production:budget' = ANY ("grantedPermissions");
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
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261126090000_producao';
COMMIT;
```

## Testes

- **`tests/db/production.test.ts`:**
  - privilégios da app; as funções fora da app;
  - as recusas da base:
    - escrever em nome de outro, ou por quem não é membro activo;
    - saltar passos ou passar ao estado do outro tipo; Seleccionada sem favorita; Backup sem ficheiro;
    - equipamento ocupado (noutra sessão ou numa reserva), também ao mudar as horas;
    - ficheiro de outro projecto ou por concluir;
    - aprovar sem versão; versões numa edição fechada;
    - mudar um comentário; decidir a própria requisição; rejeitar sem motivo;
    - apagar; dados de outra organização.
- **Ajustados:**
  - `schema.test.ts`: o total de tabelas e das que têm RLS;
  - `panels.test.ts`: o catálogo das concessões (96) e o rollback, com o desta migração primeiro.
