# Migração 017: salários autorizados pelo titular, sem comissões

**Data:** 2026-11-27 · **Migração:** `prisma/migrations/20261129090000_salarios`
**Decisão:** [ADR-039](../adr/ADR-039-salarios-e-supervisao-do-titular.md). Escolhas do responsável a 27/11:
- ninguém ganha comissões, a equipa é assalariada;
- os salários definem-se no painel do titular, que os autoriza e manda o gestor financeiro creditá-los;
- valor a creditar, sem cálculo de IRT nem INSS;
- só o titular e o financeiro vêem salários;
- a meta comercial mantém-se, sem comissão.

Só acrescenta: 1 tabela, 2 colunas, 1 restrição, 1 índice único, 2 funções e 5 triggers. Muda o valor por omissão
de uma coluna e o catálogo das concessões pontuais (mais `payroll:manage`). Não escreve em nenhum dado.

**Estado:** aplicada só na base local de desenvolvimento e nas bases dos testes. **Não correu em produção.**
Antes de correr em qualquer ambiente que não seja local, o titular faz o backup (D5).

## O que muda

| Onde | O quê |
|---|---|
| `StaffSalary` (nova) | O salário de cada membro: `userId`, `amountMinor` (valor a creditar, `BIGINT`), `currency`, `effectiveFrom` (dia 1 do mês), `setById`, `createdAt`. RLS forçada por organização. Só de acrescentar: a app tem só `SELECT` e `INSERT`, e `append_only_guard` recusa `UPDATE`, `DELETE` e `TRUNCATE` |
| `staff_salary_guard()` + `StaffSalary_guard` | Só quem tem `payroll:manage` (o titular) define, em seu nome, para um membro activo da equipa (não cliente). A base escreve `createdAt` com `clock_timestamp()` |
| `Payable.payeeUserId`, `Payable.salaryMonth` (novas, opcionais) | Um salário (`kind = 'SALARY'`) diz de quem e de que mês; as outras contas não (`payable_salary_fields`) |
| `Payable_salary_once` | Índice único parcial: um salário por membro e por mês, a não ser cancelado |
| `payable_salary_guard()` + `Payable_salary_guard` | Um salário só nasce com `payroll:manage` (o titular), para um membro activo, com o valor e a moeda do salário em vigor nesse mês. O membro e o mês não mudam. Corre depois de `Payable_guard` (014), que continua a decidir quem regista, paga e cancela |
| `SalesTarget."commissionBps"` | `DEFAULT 0`. A app deixa de a ler e de a escrever. A coluna fica: tirá-la seria destrutivo, e a versão anterior da app ainda a escreve |
| `StaffSalary_panel_change` | Aviso de mudança (ADR-038): 34 tabelas avisam |
| `Membership_granted_permissions_known` | O catálogo passa a aceitar `payroll:manage` |

## Dados existentes

- Nenhum dado muda.
- A restrição `payable_salary_fields` valida as contas a pagar existentes: um `SALARY` sem membro nem mês faz a
  migração falhar, e nada se aplica.
  - Em produção a tabela `Payable` ainda não existe: chega com a 014, no mesmo deploy.
  - Na base local e nas de teste não havia nenhum.
- As metas já guardadas mantêm a percentagem antiga na coluna, sem uso.

## Rollback

- **Aplicação:** a versão anterior não lê `StaffSalary`, `payeeUserId` nem `salaryMonth`, e funciona com eles. Duas
  diferenças:
  - não mostra a quem e de que mês é cada salário;
  - se o gestor financeiro tentar registar um salário à mão, a base recusa: um salário só nasce autorizado pelo
    titular.
- **A base**, só se for mesmo preciso e **só com backup e ordem expressa do titular**. Nunca corre pelo
  `deploy.sh`.
  - Apaga a tabela de salários e a ligação de cada salário ao membro e ao mês. As contas a pagar ficam, com o nome
    de quem recebe.
  - Tira `payroll:manage` das concessões pontuais.
  - Corre antes dos rollbacks da 016, 015, 014, 013, 012 e 011, se forem precisos.
  - O teste `tests/db/panels.test.ts` corre este SQL numa base descartável, dentro de uma transacção revertida.

```sql
BEGIN;
DROP TRIGGER "Payable_salary_guard" ON "Payable";
DROP INDEX "Payable_salary_once";
ALTER TABLE "Payable" DROP CONSTRAINT "payable_salary_fields";
ALTER TABLE "Payable" DROP CONSTRAINT "Payable_payeeUserId_fkey";
ALTER TABLE "Payable" DROP COLUMN "payeeUserId", DROP COLUMN "salaryMonth";
DROP TABLE "StaffSalary";
DROP FUNCTION "payable_salary_guard"(), "staff_salary_guard"();
ALTER TABLE "SalesTarget" ALTER COLUMN "commissionBps" DROP DEFAULT;
UPDATE "Membership" SET "grantedPermissions" = array_remove("grantedPermissions", 'payroll:manage')
 WHERE 'payroll:manage' = ANY ("grantedPermissions");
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
    'expense:create', 'expense:read', 'expense:approve', 'time:log', 'time:read', 'production:budget',
    'payable:manage', 'sales:target', 'content:request'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261129090000_salarios';
COMMIT;
```
