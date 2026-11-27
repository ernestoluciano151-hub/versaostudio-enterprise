# Migração 015 — fluxo entre painéis: negócio ganho → projecto, histórico das fases, passagem automática a Edição

**Data:** 2026-11-26 · **Migração:** `prisma/migrations/20261127090000_fluxo`
**Decisão:** [ADR-037](../adr/ADR-037-fluxo-automatico-e-mapa.md) (Fase 8 do [ADR-034](../adr/ADR-034-paineis-da-equipa.md);
escolhas do responsável a 26/11: «Botão no ganho», «Criar do pedido», «Só as do prompt», «Projecto em Entrega»)

Só acrescenta: 1 enum, 2 valores nas notificações, 1 tabela, 1 coluna com índice único e FK, RLS, 5 funções e os
triggers. Não escreve em nenhum dado existente: os projectos que já existem ficam sem histórico (o Mapa de Fluxo
mostra o histórico a partir desta migração).

**Estado:** aplicada só na base local de desenvolvimento e nas bases dos testes. **Não correu em produção.**
Antes de correr em qualquer ambiente que não seja local, o titular faz o backup (D5).

## O que muda

| Onde | O quê |
|---|---|
| `Project.leadId` | O negócio ganho de que o projecto nasceu; FK composta à `Lead`; único por organização (um negócio, no máximo um projecto) |
| `ProjectStageTransition` | Histórico das fases: projecto, de (nulo ao nascer), para, causa, quem (nulo = sistema), quando |
| `ProjectStageCause` | `CREATED`, `LEAD_WON`, `MANUAL`, `EDIT_SENT` |
| `TeamNotificationKind` | `NEW_PROJECT`, `READY_TO_INVOICE` |
| RLS | `ProjectStageTransition` com isolamento por organização, activo e forçado |
| Privilégios da app | Sem `INSERT`, `UPDATE`, `DELETE` nem `TRUNCATE` em `ProjectStageTransition` (só a base escreve). Repetido em `deploy/postgres/app-privileges.sql`, que também dá à app o `INSERT`/`UPDATE` da coluna nova de `Project` (coluna a coluna, ADR-019) |

**Guardas e triggers (`SECURITY DEFINER`, fora do alcance da app):**

- **`Project_guard`** (antes de criar ou mudar um projecto):
  - criar com `leadId` exige `project:create` (OWNER, ADMIN, SALES, ou concessão pontual) a quem está na sessão; o
    negócio é desta organização, ganho, não eliminado e já convertido no cliente do projecto; nasce em Briefing;
  - o `leadId` não muda;
  - a fase muda com `project:update` (OWNER, ADMIN, PRODUCER, ou concessão pontual), **um passo** nas seis fases
    (Briefing, Pré-produção, Captação, Edição, Revisão, Entrega); fora delas, só a permissão;
  - a passagem automática (marca `app.stage_cause = 'EDIT_SENT'` na transacção) só vale para Edição, de Briefing,
    Pré-produção ou Captação, e com uma edição viva de uma sessão desse projecto: a marca sozinha não abre nada.
- **`Project_stage_log`** (depois de criar e de cada mudança de fase): escreve o histórico e a linha do feed
  (`PROJECT_STAGE`), em nome de quem está na sessão.
- **`EditJob_stage_flow`** (depois de criar uma edição com sessão de origem): passa o projecto a Edição, se ainda
  estava antes; nunca recua.
- `ProjectStageTransition` é só de acrescentar (`append_only_guard`).

## Dados existentes

- Nada muda. A tabela nasce vazia; a coluna nova nasce `NULL` em todos os projectos.
- A guarda nova de `Project` só actua em escritas novas. Mudar a fase de um projecto passa a exigir sessão com
  `project:update` e um passo de cada vez: nenhum código anterior mudava fases.

## Rollback

- **Aplicação:** a versão anterior não usa a tabela nova nem a coluna nova. Mas lê as notificações: se já houver
  linhas com os valores novos, o rollback da base (abaixo) é preciso antes de a pôr a correr.
- **A base**, só se for mesmo preciso e **só com backup e ordem expressa do titular**. Nunca corre pelo
  `deploy.sh`.
  - Apaga o histórico das fases e a ligação negócio → projecto (os projectos ficam, sem ela).
  - As notificações `NEW_PROJECT` e `READY_TO_INVOICE` passam a `SYSTEM` (o texto mantém-se). As linhas do feed
    ficam (`PROJECT_STAGE` já existia).
  - Corre antes dos rollbacks da 014, 013, 012 e 011, se forem precisos.
  - O teste `tests/db/panels.test.ts` corre este SQL numa base descartável, dentro de uma transacção revertida.

```sql
BEGIN;
DROP TRIGGER "EditJob_stage_flow" ON "EditJob";
DROP TRIGGER "Project_stage_log" ON "Project";
DROP TRIGGER "Project_guard" ON "Project";
DROP TABLE "ProjectStageTransition";
DROP FUNCTION "edit_job_stage_flow"(), "project_stage_log"(), "project_guard"(), "project_stage_label"(text),
  "project_stage_rank"(text);
DROP TYPE "ProjectStageCause";
ALTER TABLE "Project" DROP CONSTRAINT "Project_organizationId_leadId_fkey";
DROP INDEX "Project_organizationId_leadId_key";
ALTER TABLE "Project" DROP COLUMN "leadId";
-- Notificações sem os valores novos (passam a SYSTEM).
ALTER TYPE "TeamNotificationKind" RENAME TO "TeamNotificationKind_015";
CREATE TYPE "TeamNotificationKind" AS ENUM ('TASK_ASSIGNED', 'TASK_STATUS', 'REPORT_RECEIVED', 'APPROVAL_REQUESTED',
  'APPROVAL_DECIDED', 'EXPENSE_DECIDED', 'COMMENT', 'SYSTEM', 'SHOOT_ASSIGNED', 'EDIT_ASSIGNED', 'PRODUCTION_NOTE',
  'EQUIPMENT_REQUEST', 'EQUIPMENT_DECIDED', 'READY_FOR_CONTENT', 'SALES_TARGET');
ALTER TABLE "TeamNotification" ALTER COLUMN "kind" TYPE "TeamNotificationKind" USING (CASE WHEN "kind"::text IN
  ('NEW_PROJECT', 'READY_TO_INVOICE') THEN 'SYSTEM' ELSE "kind"::text END)::"TeamNotificationKind";
DROP TYPE "TeamNotificationKind_015";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261127090000_fluxo';
COMMIT;
```

## Testes

- **`tests/db/flow.test.ts`:**
  - «Passar para Produção»: cliente criado do pedido ou reaproveitado pelo e-mail; projecto em Briefing; código por
    cliente e ano; histórico e feed escritos pela base; avisos a produtores e titulares; auditoria; uma vez só;
  - as recusas da aplicação (só o responsável, só ganho, só com `project:create`, prazo no passado, tipo fora da
    lista) e da base (negócio não ganho, sem permissão, outro cliente, outra fase, dois projectos do mesmo negócio,
    mudar o negócio);
  - fases à mão: um passo para a frente ou para trás; saltos, papéis sem `project:update` e escritas sem sessão
    recusados pela base; concessão pontual aceite; Entrega avisa o financeiro (ou, sem ele, os titulares);
  - «Prontos a facturar»: aparece até haver factura; o administrador e o comercial não a vêem;
  - histórico: a app não insere, não muda nem apaga; outra organização não o vê;
  - passagem automática a Edição, em nome de quem enviou; nunca recua; a marca sozinha não abre nada;
  - Mapa de Fluxo: titular e administrador, sem valores; os outros papéis não.
- **Ajustados:** `schema.test.ts` (o total de tabelas e das que têm RLS) e `panels.test.ts` (o rollback, com o
  desta migração primeiro).
