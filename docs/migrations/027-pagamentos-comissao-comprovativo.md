# Migração 027: comissão do gateway e fila do comprovativo

`prisma/migrations/20261204150000_pagamentos_comissao_comprovativo`
([ADR-046](../adr/ADR-046-pagamentos-por-referencia-easypay.md), Fase A, etapa 9). Vem depois da
[026](026-pagamentos-consultas.md).

## O que faz

**A comissão do gateway no livro-razão (ADR-046 §5).** Quando um pagamento por referência é confirmado, a comissão
que o gateway devolve na consulta fica no pagamento (`feeMinor`, e `netMinor` = montante menos comissão) e entra
no livro-razão como `FEE_CHARGED`. É um custo da empresa, por isso fica fora do saldo do projecto, que é o que
decide se o cliente pode descarregar os ficheiros. A base garante:

- **CHECK `LedgerEntry_fee_shape`**: uma linha `FEE_CHARGED` é sempre um débito, ligada a um pagamento, sem
  projecto, sem fatura, sem reembolso e sem ser estorno;
- **índice único `LedgerEntry_one_fee_per_payment`**: uma só comissão por pagamento;
- **guarda `ledger_entry_guard`** (a mesma da 025, com três mudanças): a comissão e o estorno de uma comissão não
  herdam o projecto do pedido nem da fatura; uma comissão com projecto é recusada («a comissão do gateway não
  entra no saldo de um projecto»); o valor da comissão tem de ser o guardado no pagamento («a comissão do
  movimento tem de ser a do pagamento»).

**A fila do comprovativo (D6).** O comprovativo de pagamento ao cliente entra em `NotificationEvent` (canal
`EMAIL`, evento `payment.receipt`) na mesma transacção que confirma o pagamento. A tarefa de reconciliação
(`deploy/payments-reconcile.sh`, de 5 em 5 minutos) envia-o pelo Resend. Para a tarefa encontrar os comprovativos
de todas as organizações sem contexto de organização, há uma função nova:

| Função | Quem a usa | O que devolve |
|---|---|---|
| `app_queued_emails(evento, limite)` | Tarefa de reconciliação | Só o identificador e a organização dos e-mails desse evento por enviar (`QUEUED`) ou que ficaram a meio (`SENDING`), do mais antigo para o mais recente; no máximo 500 |

A função não devolve o endereço nem o conteúdo. A tarefa lê e muda cada comprovativo dentro da organização dele,
com a RLS. Só o papel da aplicação a executa; o público não.

Só acrescenta: não cria tabelas nem colunas e não muda nenhuma linha. Nenhuma linha `FEE_CHARGED` existe antes
desta migração, por isso a CHECK e o índice entram sem conflitos.

## Antes de correr fora do ambiente local

Avisar o responsável para fazer a cópia de segurança, como em todas as migrações. Esta não é destrutiva. Tem de
correr **depois** da 026 e antes de entrar a versão da aplicação que grava a comissão.

Depois da migração, correr `deploy/postgres/app-privileges.sql` (o deploy já o faz): é ele que dá à aplicação o
`EXECUTE` em `app_queued_emails`. Sem isso, a tarefa escreve «permission denied for function» e sai com 1.

A tarefa só envia comprovativos com `RESEND_API_KEY` e `EMAIL_FROM` no serviço `payments-tools` (o segredo
`resend_api_key` já existe no servidor, é o mesmo do site; `EMAIL_FROM` vem do `app.env`). Sem eles, os
comprovativos ficam na fila, a tarefa diz quantos esperam e, havendo algum, sai com 1 para o alerta aparecer.

## Depois de aplicar

O `deploy/checks/verify.sh` confere:

- a aplicação executa só as 15 funções previstas (eram 14; entra `app_queued_emails`);
- a CHECK `LedgerEntry_fee_shape` e o índice `LedgerEntry_one_fee_per_payment` existem;
- `app_queued_emails` é `SECURITY DEFINER` e está fechada ao público;
- a tarefa de reconciliação monta só `database_url_app`, as três chaves da AppyPay e `resend_api_key`;
- o controlo do gateway falso (`POST /api/dev/gateway-falso/pagar`) responde 404 em produção.

`tests/db/payments-store.test.ts` prova a comissão, as recusas da base, o aviso ao Financeiro e a fila com a
aplicação verdadeira; `tests/db/schema.test.ts` e `tests/db/ops-queries.test.ts` contam as funções.

## Rollback

A versão anterior da aplicação não grava comissões nem chama `app_queued_emails`, e continua a funcionar com a
migração aplicada: o rollback normal é só voltar à imagem anterior. Os comprovativos que ficarem na fila não saem
até a versão nova voltar.

Para desfazer também a estrutura, com o dono do esquema, primeiro repor a guarda da 025 (o `CREATE OR REPLACE
FUNCTION ledger_entry_guard` desse ficheiro) e depois:

```sql
DROP FUNCTION "app_queued_emails"(text, integer);
DROP INDEX "LedgerEntry_one_fee_per_payment";
ALTER TABLE "LedgerEntry" DROP CONSTRAINT "LedgerEntry_fee_shape";
```

As linhas `FEE_CHARGED` já gravadas ficam (o livro-razão só acrescenta). Depois de desfazer, o `verify.sh` desta
versão acusa as verificações acima, o que é esperado.
