# Migração 016 — actualização automática dos painéis (aviso de mudança por organização)

**Data:** 2026-11-26 · **Migração:** `prisma/migrations/20261128090000_tempo_real`
**Decisão:** [ADR-038](../adr/ADR-038-actualizacao-automatica.md) (Fase 9 do [ADR-034](../adr/ADR-034-paineis-da-equipa.md);
escolhas do responsável a 26/11: «Sinal leve», «Todos os painéis», «Esperar», «Discreto»)

Só acrescenta: 1 função e 33 triggers. Não cria tabelas, não muda colunas e não escreve em nenhum dado.

**Estado:** aplicada só na base local de desenvolvimento e nas bases dos testes. **Não correu em produção.**
Antes de correr em qualquer ambiente que não seja local, o titular faz o backup (D5).

## O que muda

| Onde | O quê |
|---|---|
| `panel_change_notify()` | Função de trigger: `pg_notify('panel_change', <organizationId>)`. Sem `SECURITY DEFINER`; ninguém a executa directamente (`REVOKE ALL … FROM PUBLIC`, repetido pelo ciclo genérico de `deploy/postgres/app-privileges.sql`) |
| `<Tabela>_panel_change` | `AFTER INSERT OR UPDATE OR DELETE … FOR EACH ROW` em 33 tabelas: `Activity`, `Approval`, `Booking`, `Client`, `DeletionRequest`, `EditJob`, `EditVersion`, `EquipmentRequest`, `Expense`, `FileObject`, `Invoice`, `Lead`, `Membership`, `Payable`, `Payment`, `ProductionNote`, `Project`, `ProjectStageTransition`, `Proposal`, `Resource`, `ReviewComment`, `SalesTarget`, `Shoot`, `ShootCrew`, `ShootEquipment`, `ShootFile`, `SocialMediaPost`, `StoragePolicy`, `Task`, `TeamActivity`, `TeamNotification`, `TeamReport`, `TimeEntry` |

**Comportamento do Postgres em que a decisão assenta:**

- O aviso só sai no `COMMIT`. Numa transacção revertida não sai nada.
- Avisos iguais (mesmo canal, mesmo texto) na mesma transacção chegam uma vez só. Mudar 200 linhas da mesma
  organização dá um aviso.
- O texto do aviso é só o id da organização: nem a tabela, nem a linha, nem quem mudou.

**De fora, de propósito:**

- `AuditLog`: abrir o painel de outro membro escreve nela (supervisão, ADR-034), o que daria actualizações em ciclo.
- `StorageUsage`: muda com cada `FileObject`, que já avisa.
- `User`: não tem `organizationId`.

## Dados existentes

- Nada muda. Os triggers só actuam em escritas novas e não alteram a escrita: correm depois dela e não a podem
  recusar (a função não levanta erros).
- Custo por escrita: uma chamada a `pg_notify` dentro da transacção (medido no `test:db`; ver ADR-038 §5).

## Rollback

- **Aplicação:** a versão anterior não ouve o canal. Os avisos sem ninguém a ouvir são descartados pelo Postgres,
  sem custo de armazenamento. Pôr a versão anterior a correr não exige rollback da base.
- **A base**, só se for mesmo preciso e **só com backup e ordem expressa do titular**. Nunca corre pelo
  `deploy.sh`.
  - Tira os 33 triggers e a função. Não apaga dados.
  - Corre antes dos rollbacks da 015, 014, 013, 012 e 011, se forem precisos.
  - O teste `tests/db/panels.test.ts` corre este SQL numa base descartável, dentro de uma transacção revertida.

```sql
BEGIN;
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
            WHERE g.tgname = c.relname || '_panel_change' AND NOT g.tgisinternal
  LOOP
    EXECUTE format('DROP TRIGGER %I ON %I', t || '_panel_change', t);
  END LOOP;
END $$;
DROP FUNCTION "panel_change_notify"();
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261128090000_tempo_real';
COMMIT;
```

## Testes

- **`tests/db/live.test.ts`:**
  - cada uma das 33 tabelas avisa com o id da organização, ao criar, mudar e apagar, pelo papel da aplicação;
  - a lista cobre todas as tabelas com `organizationId` que os stores dos painéis lêem (lida do código);
  - a `AuditLog` não avisa;
  - uma transacção revertida não avisa; 200 linhas na mesma transacção dão um aviso;
  - o ouvinte da aplicação (`PanelSignalHub`): o sinal muda depois de uma escrita confirmada, só na organização
    dela; volta a ligar depois de a ligação cair, com outro sinal.
- **Ajustados:** `panels.test.ts` (o rollback, com o desta migração primeiro).
