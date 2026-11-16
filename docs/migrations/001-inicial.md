# Migração inicial — runbook

> ⛔ **Histórico (fase Neon + Vercel, abandonada a 2026-11-06).** Não se aplica à produção na Hetzner; ver [ADR-011](../adr/ADR-011-hetzner-reconstrucao.md) e [ADR-015](../adr/ADR-015-sem-vercel.md).

**Data:** 2026-08-17 · **Estado:** por executar
**Depende de:** [ADR-010](../adr/ADR-010-infraestrutura.md)

O Prisma gera as tabelas. Três coisas que ele **não** sabe gerar têm de ser
acrescentadas à mão, e a ordem importa.

---

## 1. Preparar o `.env`

Copiar `.env.example` para `.env` e preencher as duas ligações do painel do Neon
(**Connect**), com a branch **`dev`** selecionada. Confirmar que `DATABASE_URL`
tem `-pooler` no host e `DATABASE_URL_UNPOOLED` não tem.

Quem usa cada uma, no Prisma 7:

| Ligação | Quem usa | Onde está configurada |
|---|---|---|
| `DATABASE_URL_UNPOOLED` | CLI: `migrate`, `studio`, `db push` | `prisma.config.ts` |
| `DATABASE_URL` (pooled) | Aplicação em runtime | `src/lib/db/prisma.ts` |

Os nomes são os que a integração Neon↔Vercel injeta sozinha em produção — ver
[ADR-010 §2](../adr/ADR-010-infraestrutura.md).

```bash
npm install
npx prisma format
npx prisma validate
```

`format` corrige o alinhamento das 146 anotações `@db.Timestamptz(3)` acrescentadas
em massa; `validate` confirma que o schema continua coerente.

---

## 2. Gerar a migração SEM aplicar

```bash
npx prisma migrate dev --create-only --name inicial
```

Isto escreve `prisma/migrations/<timestamp>_inicial/migration.sql` e **pára**.
Nada foi aplicado à base de dados.

---

## 3. Editar o SQL gerado

### 3.1 No topo do ficheiro — extensões

Têm de existir **antes** da constraint que depende delas:

```sql
-- Invariante #2: sem btree_gist não há constraint de exclusão.
CREATE EXTENSION IF NOT EXISTS btree_gist;
-- Pesquisa em português: "sessao" tem de encontrar "sessão".
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

### 3.2 No fim do ficheiro — invariantes

```sql
-- =========================================================================
-- INVARIANTE #2 — duplo agendamento é IMPOSSÍVEL, não improvável.
--
-- Uma linha em BookingResource É a ocupação. Cancelar apaga a linha.
-- Sem WHERE de propósito: a cláusula só pode referir colunas desta tabela e
-- o estado vive no Booking. Ver o comentário do modelo no schema.
--
-- tstzrange é [) — fechado à esquerda, aberto à direita. Uma sessão que
-- começa às 12:00 a seguir a uma que acaba às 12:00 NÃO é sobreposição.
-- =========================================================================
ALTER TABLE "BookingResource"
  ADD CONSTRAINT "BookingResource_sem_sobreposicao"
  EXCLUDE USING gist (
    "resourceId" WITH =,
    tstzrange("periodStart", "periodEnd") WITH &&
  );

-- =========================================================================
-- APPEND-ONLY — imposto pela base, não por disciplina.
--
-- Um livro-razão que se pode editar não é um livro-razão. Um registo de
-- auditoria que se pode apagar não prova nada. Correções fazem-se com uma
-- nova entrada (LedgerEntry.reversalOfId), nunca com UPDATE.
--
-- Isto revoga para o utilizador da aplicação. O owner da base mantém os
-- privilégios — é a saída de emergência, e usá-la deixa rasto no Neon.
-- =========================================================================
REVOKE UPDATE, DELETE ON "LedgerEntry" FROM PUBLIC;
REVOKE UPDATE, DELETE ON "AuditLog"    FROM PUBLIC;
REVOKE UPDATE, DELETE ON "AuthEvent"   FROM PUBLIC;

DO $$
DECLARE app_user text := current_user;
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE ON "LedgerEntry" FROM %I', app_user);
  EXECUTE format('REVOKE UPDATE, DELETE ON "AuditLog"    FROM %I', app_user);
  EXECUTE format('REVOKE UPDATE, DELETE ON "AuthEvent"   FROM %I', app_user);
END $$;
```

---

## 4. Aplicar

```bash
npx prisma migrate dev
```

---

## 5. Verificar — não confiar, comprovar

Correr no SQL Editor do Neon:

```sql
-- 5.1 A constraint existe e é do tipo certo?
SELECT conname, contype
FROM pg_constraint
WHERE conname = 'BookingResource_sem_sobreposicao';
-- Esperado: 1 linha, contype = 'x'

-- 5.2 As extensões ficaram instaladas?
SELECT extname, extversion FROM pg_extension
WHERE extname IN ('btree_gist','unaccent','pg_trgm','pgcrypto')
ORDER BY extname;
-- Esperado: 4 linhas

-- 5.3 As tabelas append-only recusam mesmo UPDATE?
SELECT relname, has_table_privilege(current_user, oid, 'UPDATE') AS pode_update,
       has_table_privilege(current_user, oid, 'DELETE') AS pode_delete
FROM pg_class
WHERE relname IN ('LedgerEntry','AuditLog','AuthEvent');
-- Esperado: false em ambas as colunas, nas três tabelas
```

> **Se 5.3 devolver `true`**, o utilizador da ligação é o owner da base de dados
> e o REVOKE não tem efeito sobre ele — um owner não pode revogar privilégios a
> si próprio. Nesse caso o append-only não está imposto e é preciso criar um
> papel aplicacional separado antes de haver dados reais. **Não é um detalhe
> adiável:** é a diferença entre um livro-razão auditável e um conjunto de linhas
> editáveis.

---

## 6. Registo da execução — branch `dev`

| Passo | Resultado | Data |
|---|---|---|
| 2 — migração gerada | `20261004070329_inicial`, 1877 linhas | 2026-10-04 |
| 4 — migração aplicada | sem erros | 2026-10-04 |
| 5.1 — constraint de exclusão | ✅ `contype = x` | 2026-10-05 |
| 5.2 — extensões | ✅ btree_gist 1.8 · pg_trgm 1.6 · pgcrypto 1.4 · unaccent 1.1 | 2026-10-05 |
| 5.3 — append-only | ❌ → ✅ após [002](002-papel-aplicacional.md) | 2026-10-05 |
| Conversão timestamptz | ✅ 148 colunas `TIMESTAMPTZ(3)`, zero `TIMESTAMP(3)` | 2026-10-04 |

O passo 5.3 falhou como previsto: a ligação era feita como `neondb_owner` e um
dono não pode revogar privilégios a si próprio. Resolvido em
[002-papel-aplicacional.md](002-papel-aplicacional.md).

A verificação deixou de ser manual — está em `npm run db:verificar`, que além de
confirmar que a constraint *existe* testa o que ela *faz*, incluindo o caso das
sessões encostadas.

> **Falta aplicar em `production`.** Quando chegar a altura:
> `npx prisma migrate deploy` (não gera nada de novo, só executa o que já foi
> validado), seguido do SQL do documento 002 nessa branch — os papéis são por
> branch e não transitam.
