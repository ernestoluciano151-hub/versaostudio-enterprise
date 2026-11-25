# Migração 012 — notificações da equipa e anexo do «Reportar ao Titular»

**Data:** 2026-11-25 · **Migração:** `prisma/migrations/20261125210000_notificacoes_equipa`
**Decisão:** [ADR-034](../adr/ADR-034-paineis-da-equipa.md), Fase 4 (aprovada a 25/11, «Aprovo, avançar»)

Só acrescenta: um enum, uma tabela, uma CHECK, RLS (com duas políticas restritivas), duas funções
`SECURITY DEFINER` e dois triggers. Não altera nem apaga nada que exista (a guarda das migrações destrutivas
não encontra nada).

**Estado:** aplicada só na base local de desenvolvimento e nas bases dos testes. **Não correu em produção.**
Antes de correr em qualquer ambiente que não seja local, o titular faz o backup (D5).

## Porquê uma tabela nova

O `NotificationEvent` que já existe é uma fila de envio (e-mail, WhatsApp) com tentativas e estado de
entrega. Não serve para uma caixa dentro da aplicação, onde cada pessoa vê as suas e as marca como lidas.

## O que muda

| Onde | O quê |
|---|---|
| `TeamNotification` | Destinatário (membro), autor (membro ou `NULL` = sistema), tipo, título, texto, registo associado (tipo e id, os dois ou nenhum), lida em, criada em. Sem endereço guardado: a ligação deriva do tipo do registo |
| `team_notification_text` | Título com 1 a 200 caracteres, texto até 1000, registo associado coerente, ninguém se notifica a si próprio |
| RLS | Activa e forçada; `TeamNotification_tenant_isolation` (organização) e duas **restritivas**: `TeamNotification_recipient_read` e `_recipient_update`. Só o destinatário lê e marca como lida, nem o titular lê as dos outros |
| `TeamNotification_guard` | Cria-se em nome do utilizador da sessão (membro activo), ou como sistema sem sessão; o destinatário é membro activo; nasce por ler e com a hora da base. Depois só muda a leitura, uma vez, pelo destinatário |
| `TeamReport_attachment_guard` | O anexo de um reporte é um ficheiro que o próprio autor enviou, concluído, analisado sem problemas (`CLEAN`) e não eliminado. Soma-se à `TeamReport_guard` da 011, que não muda |
| Privilégios da app | `TeamNotification`: sem `DELETE` nem `TRUNCATE` (ficam lidas). Repetido em `deploy/postgres/app-privileges.sql`. As funções novas não são da app |

A política de leitura compara com `current_setting('app.user_id', true)` e não com `team_current_user()`,
porque a aplicação não pode executar essa função. Por isso a aplicação insere notificações sem `RETURNING`
(quem cria não as pode ler).

## Dados existentes

Nenhum dado muda. A tabela nasce vazia. Os reportes já feitos não são revistos (a guarda nova só corre no
`INSERT`).

## Rollback

- **Aplicação:** a versão anterior não usa a tabela e continua a funcionar com ela presente. É o rollback
  normal (ADR-011): a base não recua.
- **A base**, só se for mesmo preciso e **só com backup e ordem expressa do titular**. Nunca corre pelo
  `deploy.sh`. Apaga as notificações. Corre antes do rollback da 011, se os dois forem precisos. O teste
  `tests/db/panels.test.ts` corre este SQL numa base descartável, dentro de uma transacção revertida.

```sql
BEGIN;
DROP TRIGGER "TeamReport_attachment_guard" ON "TeamReport";
DROP TABLE "TeamNotification";
DROP FUNCTION "team_notification_guard"(), "team_report_attachment_guard"();
DROP TYPE "TeamNotificationKind";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261125210000_notificacoes_equipa';
COMMIT;
```

## Testes

- **`tests/db/panels.test.ts`:** privilégios; funções fora da app; e as recusas da base:
  - notificar em nome de outro, ou a quem não é membro activo;
  - nascer lida; mudar o texto; marcar como lida duas vezes ou por outra pessoa;
  - ler as notificações de outro (nem o titular) ou de outra organização;
  - `DELETE`;
  - anexo de outra pessoa, por analisar, infectado ou eliminado.
- **Ajustados:** `schema.test.ts` (73 tabelas, 66 com RLS, as políticas restritivas); o rollback da 011
  corre depois deste.
- **`verify.sh`:** privilégios da tabela, as guardas novas activas, 66 tabelas com RLS.
