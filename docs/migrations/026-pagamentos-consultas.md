# Migração 026: consultas e estado dos pagamentos por referência

`prisma/migrations/20261204090000_pagamentos_consultas`
([ADR-046](../adr/ADR-046-pagamentos-por-referencia-easypay.md), Fase A). Vem depois da
[025](025-pedido-pagamento.md) e serve a camada de aplicação: a store em `src/infra/payments/store.ts`.

## O que faz

**Três consultas sem contexto de organização.** O verificador de pagamentos e a página pública `/pagar/<código>`
trabalham antes de haver sessão, por isso não têm organização no contexto e a RLS não lhes mostra nada. Estas
funções (`SECURITY DEFINER`, `search_path` fixo) devolvem só o que cada uma precisa:

| Função | Quem a usa | O que devolve |
|---|---|---|
| `app_payment_watch(pagamento, identificador)` | Verificador, a partir do aviso do gateway ou do backoffice | Um pagamento de um pedido, por exactamente um dos dois identificadores: organização, pedido, estado, montante, moeda, identificador no gateway, datas e a descrição do pedido |
| `app_awaiting_payments(limite)` | Tarefa de reconciliação | Os pagamentos de pedidos por confirmar (`INITIATED`, `PENDING`), de todas as organizações, do mais antigo para o mais recente; no máximo 1000 |
| `app_public_payment_request(hash)` | Página pública | O pedido pelo SHA-256 do código do link: organização, pedido, descrição, montante, moeda, estado e **só a primeira palavra do nome do cliente** |

Nenhuma devolve o NIF, o e-mail nem o telefone do cliente. Só o papel da aplicação as executa
(`deploy/postgres/app-privileges.sql`); o público não.

**Guarda `payment_request_status_guard`** (trigger `Payment_request_status`): num pagamento de um pedido, o estado
só muda pelas transições de `payments-strategy.md` §2, as mesmas de `src/domain/billing/payment-state.ts`. Um
pagamento falhado, expirado ou cancelado não passa a pago, mesmo que a aplicação erre. Os pagamentos sem pedido
(os anteriores ao ADR-046) ficam fora da guarda. Um teste compara a tabela da base com a do domínio, par a par.

Só acrescenta: não cria tabelas nem colunas e não muda nenhuma linha.

## Antes de correr fora do ambiente local

Avisar o responsável para fazer a cópia de segurança, como em todas as migrações. Esta não é destrutiva. Tem de
correr **depois** da 025 e antes de entrar a versão da aplicação que usa a store dos pagamentos.

Depois da migração, correr `deploy/postgres/app-privileges.sql` (o deploy já o faz): é ele que dá à aplicação o
`EXECUTE` nas três funções. Sem isso, a aplicação recebe «permission denied for function».

## Depois de aplicar

O `deploy/checks/verify.sh` confere:

- a aplicação executa só as 14 funções previstas (eram 11; entram as três desta migração);
- as três funções são `SECURITY DEFINER` e estão fechadas ao público;
- o trigger `Payment_request_status` está activo.

Os testes `tests/db/ops-queries.test.ts` correm estas consultas contra uma base nova, e
`tests/db/payments-store.test.ts` usa as funções e a guarda com a aplicação verdadeira.

## Rollback

A versão anterior da aplicação não chama estas funções e continua a funcionar com elas presentes: o rollback
normal é só voltar à imagem anterior.

Para desfazer também a estrutura, com o dono do esquema:

```sql
DROP TRIGGER "Payment_request_status" ON "Payment";
DROP FUNCTION "payment_request_status_guard"();
DROP FUNCTION "app_payment_watch"(text, text), "app_awaiting_payments"(integer), "app_public_payment_request"(text);
```

Não se perde nenhum dado: a migração não guarda nada. Depois de desfazer, o `verify.sh` desta versão acusa as três
verificações acima, o que é esperado.
