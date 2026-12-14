# Migração 031: sinal da Área do Cliente

`prisma/migrations/20261214090000_sinal_do_cliente` ([ADR-048](../adr/ADR-048-conversa-cliente-equipa.md) §3.5 e §5,
Etapa 3). Vem depois da [030](030-conversa-atendimento-empresa.md).

## Porquê

A Área do Cliente não se actualizava sozinha: o cliente só via a resposta da equipa e o «Visto» se recarregasse a
página. A Etapa 3 traz o tempo real aos dois lados. A equipa já tinha o sinal dos painéis (`panel_change`, migração
016, com as mensagens e os pedidos desde a 029). O cliente precisa de um sinal próprio: todas as empresas clientes
estão na mesma organização, e o sinal da organização diria a uma empresa que outra escreveu.

## O que faz

1. **Função `client_conversation_notify()`**: depois de cada escrita confirmada, avisa o canal
   `client_conversation_change` com `organizationId:clientId`. Só os identificadores, nunca o texto. Numa mudança,
   avisa a empresa de antes e a de depois (são sempre a mesma; as guardas não deixam mudar a empresa).
2. **Dois triggers**, `ClientProjectMessage_client_change` e `ClientServiceRequest_client_change`, depois de criar,
   mudar e apagar cada linha. Ler uma conversa (`readAt`) também avisa: é assim que o outro lado vê o «Visto».
3. A função é fechada ao público e à aplicação (os triggers chamam-na). O `deploy/postgres/app-privileges.sql` já
   fecha todas as funções do projecto; não muda.

O aviso só sai no `COMMIT` (num `ROLLBACK` não sai nada) e o Postgres junta os avisos iguais da mesma transacção: um
pedido e a sua primeira mensagem dão um aviso.

Só acrescenta: não apaga dados, colunas nem tabelas, e não muda nenhuma linha.

## Antes de correr fora do ambiente local

Avisar o responsável para fazer a cópia manual (`deploy/backup.sh manual`), como em todas as migrações. Esta não é
destrutiva. O `deploy.sh` faz também a sua cópia `pre-deploy` antes de a aplicar.

A aplicação ouve o canal novo na ligação que já tem aberta para os painéis (`LISTEN`, ADR-038). Precisa de uma
ligação directa ao Postgres, como hoje: atrás de um pooler em modo transacção, os dois sinais passam ao modo lento.

## Depois de aplicar

`tests/db/client-live.test.ts` prova, pela aplicação verdadeira: os dois avisos e só eles; o texto nunca vai no
aviso; a escrita de uma empresa não mexe no sinal de outra da mesma organização; a transacção revertida não avisa; o
ouvinte da aplicação guarda um contador por empresa; e este rollback. O `verify.sh` confere os dois triggers e que a
aplicação não executa a função.

## Rollback

A imagem anterior funciona com a migração aplicada: os avisos saem e ninguém os ouve. Para voltar à imagem anterior:
`deploy/deploy.sh $(cat /opt/versaostudio/shared/previous_tag)`.

Para desfazer também a base, com o dono do esquema. Não muda nenhum dado. O teste
`tests/db/client-live.test.ts` corre este bloco numa base descartável:

```sql
BEGIN;
DROP TRIGGER "ClientProjectMessage_client_change" ON "ClientProjectMessage";
DROP TRIGGER "ClientServiceRequest_client_change" ON "ClientServiceRequest";
DROP FUNCTION "client_conversation_notify"();
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261214090000_sinal_do_cliente';
COMMIT;
```

Depois de desfazer a base, a imagem nova continua a funcionar, mas a Área do Cliente deixa de se actualizar sozinha
(o sinal não muda). Volte à imagem anterior, ou aplique de novo a migração com o próximo deploy.
