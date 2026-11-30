# Migração 018: três papéis unificados

**Data:** 2026-11-30 · **Migração:** `prisma/migrations/20261130090000_papeis_unificados`
**Decisão:** [ADR-040](../adr/ADR-040-papeis-unificados.md). Escolhas do responsável a 30/11:
- Produtor, Videógrafo e Editor passam a um só papel e um só painel: **Produção e vídeo** (`PRODUCER`);
- Fotógrafo, Colaborador e Gestor de conteúdo passam a **Fotografia e conteúdo** (`CONTENT_MANAGER`);
- Gestor financeiro e Comercial passam a **Financeiro e comercial** (`FINANCE_MANAGER`), com os poderes completos
  dos dois;
- cada pessoa continua com o seu login.

**Estado:** aplicada só na base local de desenvolvimento e nas bases dos testes. **Não correu em produção.**
Antes de correr em qualquer ambiente que não seja local, o titular faz o backup.

**Esta migração escreve dados:** muda o papel dos membros e dos convites abertos. Não apaga nada, e cada mudança de
membro fica no `AuditLog`.

## O que muda

| Onde | O quê |
|---|---|
| `Membership.role` | `PHOTOGRAPHER` e `STAFF` passam a `CONTENT_MANAGER`; `VIDEOGRAPHER` e `EDITOR` a `PRODUCER`; `SALES` a `FINANCE_MANAGER`. `updatedAt` muda |
| `AuditLog` | Uma linha por membro mudado: `membership.role_unified`, actor `SYSTEM`, `before.role` e `after.role`, severidade `WARNING` |
| `Invitation.role` | A mesma troca, só nos convites por aceitar e não revogados |
| `Membership_role_active` | `CHECK`: nenhum membro com um papel retirado |
| `Invitation_role_active` | `CHECK`: nenhum convite aberto com um papel retirado. Os aceites e os revogados ficam como estão |
| `project_guard()` | Passar um negócio à produção exige `project:create` a `OWNER`, `ADMIN` ou `FINANCE_MANAGER` (era `SALES`) |
| `sales_target_guard()` | A meta mensal é de um membro `FINANCE_MANAGER` activo (era `SALES`) |

O tipo `"Role"` não muda: os cinco valores ficam, mas nenhum membro nem convite aberto os pode ter.

A migração começa com `SET CONSTRAINTS "Membership_keeps_owner" IMMEDIATE`. Esse trigger é diferido; sem isto, a
mudança dos membros deixaria eventos pendentes e o `ALTER TABLE` dos `CHECK` falharia («pending trigger events») se o
ficheiro corresse numa só transacção. A verificação do titular continua a fazer-se, só que linha a linha (nenhum
`OWNER` muda de papel).

## Dados existentes

- Na base local havia 1 `PHOTOGRAPHER`, 1 `VIDEOGRAPHER`, 2 `EDITOR`, 1 `SALES` e 1 `STAFF`: passaram 6 membros e
  ficaram 6 linhas no `AuditLog`.
- As metas mensais já guardadas (`SalesTarget`) de quem era `SALES` ficam. O trigger só se aplica quando se cria ou
  muda uma meta.
- As concessões pontuais (`grantedPermissions`) de cada membro ficam como estavam.

## Antes de aplicar fora da base local

1. Backup da base (o titular).
2. Ver quantos membros vão mudar:

   ```
   SELECT "role", count(*) FROM "Membership"
    WHERE "role"::text IN ('PHOTOGRAPHER', 'STAFF', 'VIDEOGRAPHER', 'EDITOR', 'SALES') GROUP BY 1;
   ```

3. Fazer o deploy da aplicação e da migração juntos. A versão anterior da aplicação não conhece os painéis novos:
   com a base migrada e a aplicação antiga, quem era fotógrafo entra no painel do gestor de conteúdo e quem era
   comercial no do financeiro, já com os poderes completos da matriz antiga desse papel.

## Rollback

- **Aplicação:** reverter o código (a matriz e os painéis voltam aos 10 papéis). Com a base ainda migrada, todos
  funcionam com o papel unificado e as permissões da matriz antiga desse papel.
- **A base**, só se for mesmo preciso e **só com backup e ordem expressa do titular**. Nunca corre pelo
  `deploy.sh`.
  - Repõe o papel de cada membro a partir do `AuditLog`. Quem mudou de papel à mão depois da migração volta ao
    papel de antes da 018.
  - Os convites abertos não voltam: ficam com o papel unificado, que a versão anterior aceita.
  - Tira os dois `CHECK` e repõe os dois triggers com o texto da 015 e da 014.
  - Corre antes dos rollbacks da 017 e das anteriores, se forem precisos.
  - O teste `tests/db/panels.test.ts` corre este SQL numa base descartável, dentro de uma transacção revertida.

```sql
BEGIN;
ALTER TABLE "Membership" DROP CONSTRAINT "Membership_role_active";
ALTER TABLE "Invitation" DROP CONSTRAINT "Invitation_role_active";
UPDATE "Membership" m SET "role" = (a."before"->>'role')::"Role", "updatedAt" = CURRENT_TIMESTAMP
  FROM "AuditLog" a
 WHERE a."action" = 'membership.role_unified' AND a."entityType" = 'Membership' AND a."entityId" = m."id";
CREATE OR REPLACE FUNCTION "project_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := team_current_user();
  v_old integer;
  v_new integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."leadId" IS NOT NULL THEN
      IF v_user IS NULL OR NOT business_can(NEW."organizationId", v_user, 'project:create', ARRAY['OWNER', 'ADMIN', 'SALES']) THEN
        RAISE EXCEPTION 'Project: passar um negócio à produção exige project:create'
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'project_from_lead_permission';
      END IF;
      IF NEW."status"::text <> 'BRIEFING' OR NOT EXISTS (
           SELECT 1 FROM "Lead" l WHERE l."organizationId" = NEW."organizationId" AND l."id" = NEW."leadId"
              AND l."status"::text = 'WON' AND l."deletedAt" IS NULL AND l."convertedClientId" = NEW."clientId") THEN
        RAISE EXCEPTION 'Project: nasce em Briefing de um negócio ganho desta organização, convertido no cliente do projecto'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'project_from_lead';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."leadId" IS DISTINCT FROM OLD."leadId" THEN
    RAISE EXCEPTION 'Project %: o negócio de origem não muda', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_lead_immutable';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    v_old := project_stage_rank(OLD."status"::text);
    v_new := project_stage_rank(NEW."status"::text);
    IF current_setting('app.stage_cause', true) = 'EDIT_SENT' THEN
      IF NEW."status"::text <> 'POST_PRODUCTION' OR v_old IS NULL OR v_old > 3 OR NOT EXISTS (
           SELECT 1 FROM "EditJob" j WHERE j."organizationId" = NEW."organizationId" AND j."projectId" = NEW."id"
              AND j."shootId" IS NOT NULL AND j."status"::text <> 'CANCELLED') THEN
        RAISE EXCEPTION 'Project %: a passagem automática é só a Edição, depois de uma sessão ir para edição', OLD."id"
          USING ERRCODE = 'check_violation', CONSTRAINT = 'project_stage_auto';
      END IF;
    ELSE
      IF v_user IS NULL OR NOT business_can(NEW."organizationId", v_user, 'project:update', ARRAY['OWNER', 'ADMIN', 'PRODUCER']) THEN
        RAISE EXCEPTION 'Project %: mudar a fase exige project:update', OLD."id"
          USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'project_stage_permission';
      END IF;
      IF v_old IS NOT NULL AND v_new IS NOT NULL AND abs(v_new - v_old) <> 1 THEN
        RAISE EXCEPTION 'Project %: a fase muda um passo de cada vez (de % para %)', OLD."id", OLD."status", NEW."status"
          USING ERRCODE = 'check_violation', CONSTRAINT = 'project_stage_step';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION "sales_target_guard"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  v_user text := business_actor(NEW."organizationId");
BEGIN
  IF NEW."setById" IS DISTINCT FROM v_user
     OR NOT business_can(NEW."organizationId", v_user, 'sales:target', ARRAY['OWNER']) THEN
    RAISE EXCEPTION 'SalesTarget: definida pelo titular (ou quem tenha sales:target), em nome do utilizador da sessão'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'sales_target_setter';
  END IF;
  IF team_member_role(NEW."organizationId", NEW."userId")::text IS DISTINCT FROM 'SALES' THEN
    RAISE EXCEPTION 'SalesTarget: a meta é de um comercial activo'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_target_seller';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW."createdAt" := now();
  ELSIF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."userId" IS DISTINCT FROM OLD."userId" OR NEW."month" IS DISTINCT FROM OLD."month"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'SalesTarget %: o comercial e o mês não mudam', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_target_immutable';
  END IF;
  RETURN NEW;
END $$;
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261130090000_papeis_unificados';
COMMIT;
```
