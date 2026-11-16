# Papel aplicacional — tornar o append-only real

> ⛔ **Histórico (fase Neon + Vercel, abandonada a 2026-11-06).** Não se aplica à produção na Hetzner; ver [ADR-011](../adr/ADR-011-hetzner-reconstrucao.md) e [ADR-015](../adr/ADR-015-sem-vercel.md).

**Data:** 2026-10-05 · **Estado:** ✅ executado na branch `dev` · ⏳ por executar em `production`
**Motivo:** `npm run db:verificar` mostrou `neondb_owner ainda pode alterar e apagar`
nas três tabelas append-only.

---

## 1. O problema

A migração inicial executa:

```sql
REVOKE UPDATE, DELETE ON "LedgerEntry" FROM PUBLIC;
```

E não tem efeito nenhum. A aplicação liga-se como `neondb_owner`, que é **dono**
das tabelas — e em Postgres um dono não pode revogar privilégios a si próprio.
Os privilégios do dono não vêm de um `GRANT`; vêm da posse.

Consequência prática: o livro-razão e o registo de auditoria são editáveis. A
imutabilidade é hoje uma convenção que o nosso código respeita, não uma garantia
que a base impõe. Um `UPDATE` escrito por engano — ou uma correção "rápida" feita
à mão num momento de pressa — passa sem resistência e sem deixar rasto.

Para um sistema que regista pagamentos, isso é a diferença entre contabilidade e
um conjunto de linhas.

---

## 2. A armadilha a evitar

> **Não crie este papel pela consola do Neon, nem pelo CLI, nem pela API.**

A [documentação do Neon](https://neon.com/docs/manage/roles) é explícita: papéis
criados por essas vias recebem automaticamente membership em `neon_superuser`,
que inclui `pg_write_all_data` — `INSERT`, `UPDATE` e `DELETE` em **todas** as
tabelas.

O papel pareceria restrito no painel e teria escrita total. O verificador
continuaria a acusar falha, e a causa seria invisível.

Papéis criados **por SQL** começam apenas com os privilégios básicos do schema
`public`, e tudo o que tiverem tem de lhes ser dado explicitamente. É isso que
queremos.

---

## 3. Executar

No **SQL Editor do Neon**, uma branch de cada vez (`dev` primeiro, `production`
depois — os papéis são por branch).

Gere a palavra-passe antes, e guarde-a: não é recuperável.

```bash
openssl rand -base64 24
```

```sql
-- 1. O papel. Criado POR SQL de propósito — ver §2.
CREATE ROLE versaostudio_app WITH LOGIN PASSWORD 'COLAR_AQUI';

-- 2. Ligar-se e ver o schema.
GRANT CONNECT ON DATABASE neondb TO versaostudio_app;
GRANT USAGE   ON SCHEMA public  TO versaostudio_app;

-- 3. Trabalhar com os dados. Note o que NÃO está aqui: nada de DDL.
--    A aplicação nunca cria nem altera tabelas — isso é das migrações.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES    IN SCHEMA public TO versaostudio_app;
GRANT USAGE, SELECT                 ON ALL SEQUENCES IN SCHEMA public TO versaostudio_app;

-- 4. E agora retirar o que não pode ter. Isto FUNCIONA, ao contrário do
--    REVOKE da migração inicial, porque este papel não é dono de nada.
REVOKE UPDATE, DELETE ON "LedgerEntry" FROM versaostudio_app;
REVOKE UPDATE, DELETE ON "AuditLog"    FROM versaostudio_app;
REVOKE UPDATE, DELETE ON "AuthEvent"   FROM versaostudio_app;

-- 5. Tabelas futuras. As migrações correm como neondb_owner, e sem isto cada
--    tabela nova nasceria invisível para a aplicação até alguém se lembrar de
--    um GRANT. O sintoma seria "permission denied" em produção, dias depois.
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO versaostudio_app;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO versaostudio_app;
```

> **Contrapartida do passo 5, registada para não ser esquecida:** qualquer tabela
> append-only criada no futuro nasce com `UPDATE` e `DELETE` concedidos. A
> migração que a criar **tem** de incluir o `REVOKE` correspondente, e o nome da
> tabela tem de ser acrescentado à lista em `scripts/verificar-invariantes.mjs`.
> O verificador é a rede de segurança: falha o CI se o `REVOKE` for esquecido.

---

## 4. Quem usa cada ligação

| Variável | Papel | Para quê |
|---|---|---|
| `DATABASE_URL` (pooled) | `versaostudio_app` | Aplicação em runtime |
| `DATABASE_URL_UNPOOLED` (directa) | `neondb_owner` | Migrações do Prisma |

A separação é o ponto todo: quem corre migrações pode alterar estrutura; quem
serve pedidos, não. Hoje era o mesmo papel a fazer as duas coisas.

Para construir a string da aplicação, pegue na pooled que já tem e troque o
utilizador e a palavra-passe:

```
postgresql://versaostudio_app:<palavra-passe>@ep-...-pooler.c-6.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require
```

---

## 5. Verificar

```bash
npm run db:verificar
```

As três linhas de append-only devem passar a `✓`.

---

## 6. Implicação na Vercel — a decidir

A integração Neon↔Vercel injeta `DATABASE_URL` para o papel escolhido na
instalação (`neondb_owner`). Para a aplicação correr como `versaostudio_app` em
produção, essa variável tem de ser definida à mão, sobrepondo-se à injetada.

**Custo:** perde-se a sincronização automática da palavra-passe. Se o papel for
rodado no Neon, a variável na Vercel fica desactualizada e a aplicação deixa de
ligar até alguém a actualizar.

**Benefício:** a imutabilidade da auditoria passa a ser imposta em produção, que
é o único sítio onde isso importa.

A troca parece clara — uma palavra-passe que se roda raramente, contra uma
garantia que sustenta toda a contabilidade — mas fica registada como decisão
explícita, com o modo de falha nomeado, para que a surpresa não chegue sozinha
dali a meses.
