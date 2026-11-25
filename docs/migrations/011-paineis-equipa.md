# Migração 011 — painéis da equipa (tarefas, feed, reportes, aprovações, despesas, horas)

**Data:** 2026-11-25 · **Migração:** `prisma/migrations/20261125180000_paineis_equipa`
**Decisão:** [ADR-034](../adr/ADR-034-paineis-da-equipa.md) (matriz §4 aprovada a 25/11, «Aprovo, avançar»)

Só acrescenta: nove enums, seis tabelas, CHECKs, um índice único parcial, RLS, funções `SECURITY DEFINER` e
oito triggers. A única alteração a um objecto existente é a CHECK `Membership_granted_permissions_known`,
que passa a aceitar as 95 permissões do catálogo. A lista anterior tinha 73 e já estava atrasada em relação
ao catálogo, por isso a nova aceita tudo o que a anterior aceitava. Não apaga nem reescreve dados (a guarda
das migrações destrutivas não encontra nada).

**Estado:** aplicada só na base local de desenvolvimento e nas bases dos testes. **Não correu em produção.**
Antes de correr em qualquer ambiente que não seja local, o titular faz o backup (D5).

## O que muda

| Onde | O quê |
|---|---|
| `Task` | Título, descrição, estado, prioridade, responsável (membro, FK), quem criou (texto: utilizador ou `system`), projecto ou reserva (FK compostas), origem (`MANUAL`, `LEAD`, `PROPOSAL`…) e o id de origem, prazo, conclusão |
| `TeamActivity` | Feed da equipa: autor (FK, `NULL` = sistema), tipo, resumo, registo associado, momento. **Só de acrescentar** (privilégios e triggers `append_only_guard`, como o `AuditLog`) |
| `TeamReport` | «Reportar ao Titular»: autor, tipo (`UPDATE`, `BLOCKER`, `APPROVAL_REQUEST`), urgente, mensagem, anexo (`FileObject`), registo associado, lido (quando e por quem) |
| `Approval` | Pedido de aprovação de proposta, orçamento (ambos `Proposal`) ou entregável final: quem pediu, estado, decisão (quem, quando, nota) |
| `Expense` | Despesa: quem pediu, categoria, descrição, `amountMinor` (BigInt) + `currency`, dia, projecto, recibo (`FileObject`), estado e decisão |
| `TimeEntry` | Horas: quem, dia, minutos, descrição, projecto, tarefa |
| CHECKs | Textos com tamanho, estado coerente com as datas (`completedAt` ⇔ `DONE`; decidido ⇔ quem e quando), alvo da aprovação conforme o tipo, despesa > 0 com moeda ISO-4217 (`Expense_amountMinor_nonnegative`, `Expense_currency_iso4217`, `expense_amount`), 1 a 1440 minutos |
| `Approval_one_pending` | Um só pedido pendente por registo e tipo |
| RLS | Activa e forçada nas seis tabelas (`<Tabela>_tenant_isolation`) |
| `Task_guard` | Cria-se em nome de quem está na sessão (membro activo), ou como `system` sem sessão; quem criou e a origem não mudam; o responsável é membro activo da organização; a conclusão acompanha o estado |
| `TeamActivity_guard` | O autor é o utilizador da sessão (ou `NULL` para o sistema, sem sessão); o momento é o da base |
| `TeamReport_guard` | Envia-se em nome próprio e por ler; o texto não muda; só um OWNER activo marca como lido, uma vez |
| `Approval_guard` | Pede-se em nome próprio; o pedido não muda; decide-se uma vez; aprovar e recusar só um OWNER activo que não pediu; cancelar só quem pediu |
| `Expense_guard` | Pede-se em nome próprio, com um dia que não seja futuro (hora de Luanda); o pedido não muda; decide-se uma vez; aprovar e recusar só um OWNER ou FINANCE_MANAGER activo que não pediu; cancelar só quem pediu |
| `TimeEntry_guard` | Cada pessoa regista, corrige e apaga só as suas horas; nenhum dia futuro; no máximo 24 h por pessoa e por dia (bloqueio consultivo contra registos em simultâneo) |
| Privilégios da app | `TeamActivity`: `SELECT`, `INSERT`. `Task`, `TeamReport`, `Approval`, `Expense`: sem `DELETE` nem `TRUNCATE`. `TimeEntry`: sem `TRUNCATE`. Repetido em `deploy/postgres/app-privileges.sql`. Nenhuma das funções novas é da app |
| `Membership_granted_permissions_known` | Lista igual ao catálogo do código (95); o teste compara as duas |

## Dados existentes

Nenhum dado muda. As tabelas nascem vazias. O efeito da matriz nova (ADR-034 §4) é só de código: o ADMIN
deixa de ver valores financeiros (incluindo o saldo do entregável, que vinha de `ledger:read`) e o SALES
passa a ver só as suas facturas.

## Rollback

- **Aplicação:** a versão anterior não usa as tabelas novas e continua a funcionar com elas presentes. É o
  rollback normal (ADR-011): a base não recua.
- **A base**, só se for mesmo preciso e **só com backup e ordem expressa do titular**. Nunca corre pelo
  `deploy.sh`. Apaga o que a equipa tiver registado nestas tabelas. Corre depois do rollback da 012
  ([012-notificacoes-equipa.md](012-notificacoes-equipa.md)), que depende destas tabelas. A CHECK das concessões fica a mais
  larga: aceita tudo o que a anterior aceitava, e a versão anterior não escreve as permissões novas. O teste
  `tests/db/panels.test.ts` corre este SQL numa base descartável, dentro de uma transacção revertida, para
  provar que se aplica.

```sql
BEGIN;
DROP TABLE "TimeEntry", "Expense", "Approval", "TeamReport", "TeamActivity", "Task";
DROP FUNCTION "task_guard"(), "team_activity_guard"(), "team_report_guard"(), "approval_guard"(),
  "expense_guard"(), "time_entry_guard"(), "team_member_role"(text, text), "team_current_user"(), "team_luanda_today"();
DROP TYPE "TaskStatus", "TaskPriority", "TaskSource", "TeamActivityKind", "TeamReportKind",
  "ApprovalKind", "ApprovalStatus", "ExpenseCategory", "ExpenseStatus";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261125180000_paineis_equipa';
COMMIT;
```

## Dados de demonstração (só local)

`npm run seed:demo -- --titular <email do OWNER local> --confirmo-dados-demo` (`scripts/dev/seed-demo.ts`).
O seed recusa quando:

- `NODE_ENV=production`;
- a base não está nesta máquina (só `localhost`, `127.0.0.1` ou `::1`);
- falta a confirmação.

Cria membros `[DEMO]` com e-mails `@demo.invalid` e sem credenciais (não entram na aplicação), cliente,
projectos, propostas, tarefas, registos, reportes, aprovações, despesas e horas. Escreve pelo papel da
aplicação com `app_set_tenant`, por isso passa pelas mesmas guardas e pela RLS. Corre numa só transacção e
pode repetir-se: só cria o que falta. O que escreve no feed fica até a base local ser recriada (é só de
acrescentar).

## Testes

- **`tests/db/panels.test.ts`:** privilégios; funções fora da app; concessões iguais ao catálogo; e as
  recusas da base:
  - criar ou registar em nome de outro;
  - membro inactivo; responsável de outra organização;
  - mudar o pedido depois de feito;
  - decidir sem o papel certo, decidir o próprio pedido, decidir duas vezes;
  - ler um reporte duas vezes;
  - despesa nula ou futura;
  - horas de outro, futuras, a zero ou acima de 24 h;
  - `DELETE`;
  - outra organização (RLS).
- **Ajustados:**
  - `schema.test.ts`: 72 tabelas, 65 com RLS, 15 colunas de moeda, `TeamActivity` só de acrescentar;
  - `deliverables-admin.test.ts`: o ADMIN deixa de ver o saldo, por causa da D2.
- **Mutações:** `panels.db-task-impersonate`, `panels.db-report-read-twice`, `panels.db-approval-self-decide`,
  `panels.db-expense-any-approver`, `panels.db-expense-self-approve`, `panels.db-time-day-cap` (6/6
  apanhadas).
- **`tests/tooling/demo-seed.test.ts`:** guarda do seed e conteúdo sem credenciais.
- **`verify.sh`:** privilégios das seis tabelas, as oito guardas activas, 65 tabelas com RLS.
