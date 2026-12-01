# Migração 019: um convite em aberto por empresa e e-mail; convites que só se aceitam ou revogam

`prisma/migrations/20261201090000_convites_clientes`
([proposta](../roadmap/convites-clientes-proposta.md), decisão D6; [ADR-040](../adr/ADR-040-convites-de-clientes.md)).

## O que faz

- **Índice único parcial `ClientInvitation_one_open`**: no máximo um convite em aberto (nem aceite nem revogado) por
  organização, empresa e e-mail. «Gerar novo código» revoga o anterior na mesma transacção; o índice garante que dois
  pedidos em paralelo não deixam dois códigos válidos para a mesma pessoa.
- **Trigger `ClientInvitation_guard`** (função `client_invitation_guard`): depois de criado, um convite só muda para
  aceite ou para revogado, uma vez. O e-mail, o código, a empresa, a validade, o autor e a data de criação não mudam;
  um aceite ou uma revogação não se desfaz nem se reescreve.
- **Dados:** antes do índice, revoga os convites em aberto repetidos, deixando o mais recente de cada empresa e
  e-mail. Em produção não há nenhum (o portal ainda não está no ar).

A aplicação já não apagava convites (migração 015); esta não muda privilégios nem a contagem de funções que a
aplicação executa (a função do trigger não tem `EXECUTE` para ninguém).

## Testes

`tests/db/client-invitations.test.ts`: os testes das duas regras falharam antes da migração (o segundo convite em
aberto e as alterações eram aceites) e passam depois; o rollback abaixo corre numa transacção revertida.

## Rollback

- **Aplicação:** a versão anterior não tem o ecrã dos convites e funciona com a migração aplicada.
- **A base**, só se for mesmo preciso e **só com ordem expressa do titular**: tira o índice e a guarda. Não toca em
  dados (os convites revogados pela migração ficam revogados).

```sql
BEGIN;
DROP TRIGGER "ClientInvitation_guard" ON "ClientInvitation";
DROP FUNCTION "client_invitation_guard"();
DROP INDEX "ClientInvitation_one_open";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261201090000_convites_clientes';
COMMIT;
```
