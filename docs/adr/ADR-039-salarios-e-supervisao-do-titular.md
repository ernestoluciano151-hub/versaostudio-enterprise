# ADR-039: Salários autorizados pelo titular, sem comissões, e o titular fora da supervisão

**Data:** 2026-11-27 · **Estado:** **aceite.** Ajustes pedidos pelo responsável a 27/11, ao rever a Fase 10 do
[ADR-034](ADR-034-paineis-da-equipa.md), com estas escolhas: «Admin supervisiona os outros», «Valor a creditar»,
«Só Titular e Financeiro», «Manter a meta, sem comissão».

**Substitui em parte:**

- [ADR-036](ADR-036-paineis-de-negocio.md) N4, só na comissão. A meta do comercial fica.
- [ADR-034](ADR-034-paineis-da-equipa.md) §4, na linha `panel:supervise`: ninguém supervisiona o titular.
- O §4 do [rbac.md](../security/rbac.md), para acrescentar `payroll:manage`.

D2 continua: o administrador não vê valores, e as tarefas e notificações não os levam.

---

## 1. Contexto

O responsável pediu dois ajustes à Fase 10:

1. «O titular fica de fora da supervisão: ele é que supervisiona todos.» Até aqui, o administrador também podia
   abrir o painel do titular em só leitura.
2. «Ninguém ganhará comissões de forma isolada: todos serão assalariados.» Quem processa os salários é o titular:
   define-os no seu painel e encaminha as instruções ao financeiro, que credita os honorários de cada membro.

Até aqui:

- O comercial tinha uma «Comissão estimada», tirada da % de comissão definida pelo titular (ADR-036 N4).
- O gestor financeiro registava salários à mão em «Contas a pagar», como fornecedores e freelancers.

## 2. Decisões

### 2.1 Ninguém supervisiona o titular (escolha: «Admin supervisiona os outros»)

- `isSupervisable(role)` (`src/domain/panels/access.ts`) é falso só para o OWNER.
- Abrir `/admin/painel/titular` como outro membro dá 403. Isto vale para o administrador com ou sem `?membro=`.
- O titular não aparece na escolha de membro a supervisionar. Em «Equipa» não há «Ver o painel de» para ele.
- Na supervisão, não se pode comentar ao titular (`commentOnMember` recusa).
- O administrador continua a supervisionar os outros membros, sem valores.

### 2.2 Sem comissões (escolha: «Manter a meta, sem comissão»)

- O comercial continua com a meta mensal em Kz, definida pelo titular (`sales:target`), e com o realizado do mês.
- Sai a «Comissão estimada» do painel do comercial e sai o campo da % no formulário da meta.
- A coluna `SalesTarget.commissionBps` fica, por segurança do rollback, com valor por omissão 0. A aplicação já não a
  escreve nem a lê.
- A notificação e a auditoria da meta deixam de falar em comissão.

### 2.3 Salários definidos e autorizados pelo titular (escolha: «Valor a creditar»)

**O valor.** O titular define o **valor a creditar** por mês, em Kz, a partir de um mês: o corrente ou um dos 12
seguintes.

- O cálculo do IRT e da segurança social fica fora do sistema (simulador da AGT), como até aqui.
- O histórico é só de acrescentar (`StaffSalary`).
- No mês, vale a linha mais recente com início até esse mês.
- Mudar o salário não mexe no que já foi autorizado.

**Autorizar o mês.** No Centro de Comando, vista «Salários», o titular vê o mês com cada membro e o estado:

- «Sem salário definido»;
- «Por autorizar»;
- «Autorizado, por creditar»;
- «Creditado».

Ao clicar «Autorizar N salários (total)», a aplicação faz o seguinte, numa só transacção:

- cria uma conta a pagar do tipo «Salário» por membro por autorizar (`Payable` com `payeeUserId` e `salaryMonth`);
- cria uma tarefa para o gestor financeiro escolhido: «Creditar os salários de novembro de 2026», com prioridade
  alta, vencimento em «Creditar até» e só o número de salários, **sem valores**;
- envia uma notificação à mesma pessoa, também sem valores;
- regista `payroll.authorize` no `AuditLog`, com os totais.

Se não houver gestor financeiro activo, os salários ficam em «Contas a pagar», sem tarefa, e a página diz isso.

**Creditar.** O gestor financeiro credita e marca cada salário como pago em «Contas a pagar», como qualquer conta. Um
salário cancelado volta a «Por autorizar» e pode autorizar-se de novo.

**Fora do registo manual.** O gestor financeiro já não regista salários à mão: o formulário só oferece fornecedor e
freelancer (`MANUAL_PAYABLE_KINDS`), e o servidor recusa «Salário».

**Limites.** Autorizam-se os meses dos últimos 12 até ao seguinte. «Creditar até» vai do início do mês do salário
ao fim do mês seguinte.

### 2.4 Quem vê salários (escolha: «Só Titular e Financeiro»)

| Quem | O que vê |
|---|---|
| Titular | A vista «Salários»: definir, autorizar e o histórico |
| Gestor financeiro | Os salários autorizados, em «Contas a pagar», para creditar (`finance:amounts`, como até aqui) |
| Outros, incluindo o próprio membro assalariado e o administrador | Nenhum salário |

A tarefa e a notificação não levam valores, porque o administrador lê tarefas (D2). Os salários não vão ao feed da
equipa.

### 2.5 A base garante (migração 017, `20261129090000_salarios`)

**`StaffSalary`.** Só de acrescentar, com RLS, `UPDATE`, `DELETE` e `TRUNCATE` revogados, e triggers que os
recusam. A guarda `staff_salary_guard` exige:

- que quem define seja o utilizador da sessão, com `payroll:manage` ou OWNER;
- que o membro seja da equipa e esteja activo;
- valor maior que zero e início no dia 1.

A hora da linha é a do servidor.

**`Payable` de tipo `SALARY`.** A guarda `payable_salary_guard` e as restrições exigem:

- que só quem tem `payroll:manage` ou OWNER o crie;
- que o membro esteja activo;
- que o valor e a moeda sejam **iguais** ao salário em vigor nesse mês;
- que `payeeUserId` e `salaryMonth` existam se, e só se, o tipo for `SALARY`, e que não mudem depois.

O índice único parcial `Payable_salary_once` deixa haver no máximo um salário não cancelado por membro e mês.

**Permissão.** `payroll:manage` é nova. Só o OWNER a tem (OWNER = «all»), mas pode ser concedida, e a restrição das
permissões concedidas foi alargada.

**Aviso de mudança.** `StaffSalary` entra nos avisos de mudança do ADR-038 (34 tabelas).

## 3. Consequências

- O titular é o único a decidir salários. A base recusa outra pessoa, mesmo que um erro na aplicação o deixasse
  passar.
- O gestor financeiro recebe uma tarefa por mês, com a lista em «Contas a pagar».
- O comercial deixa de ver uma comissão que não vai receber.
- Sem enums novos: a tarefa usa a origem `MANUAL` e a notificação `TASK_ASSIGNED`, para o rollback ser simples.
- Os testes de acesso por papel passam a confirmar que só o titular abre «Salários» e que o administrador não abre o
  painel do titular.

## 4. Rollback

Está em [017-salarios.md](../migrations/017-salarios.md).

**A aplicação anterior** funciona com as colunas novas, com uma excepção: com a migração aplicada, o gestor
financeiro não consegue registar um salário à mão, porque a base o recusa (falta o membro, o mês e a autorização do
titular). Fornecedores e freelancers continuam.

**Desfazer a migração** apaga:

- a tabela `StaffSalary`;
- as colunas novas da `Payable` (as contas de salário ficam, como contas normais);
- a concessão de `payroll:manage`.

Antes, fazer backup.

## 5. Riscos

| Risco | Resposta |
|---|---|
| Autorizar duas vezes o mesmo mês (dois cliques, duas abas) | Índice único parcial; a segunda transacção falha e a página pede para actualizar («Mudou entretanto») |
| O valor creditado diferir do definido | A base compara o valor da conta a pagar com o salário em vigor |
| Valores vazarem para o administrador pela tarefa | A tarefa e a notificação levam só o número de salários (teste de BD e mutação `payroll.db-task-no-values`) |
| Um membro sair depois de autorizado | O salário autorizado fica e aparece como «Já não está na equipa» |
