# Modelo de dados

O schema mudou de sítio.

**SSoT:** [`prisma/schema.prisma`](../../prisma/schema.prisma) na raiz do repositório.

O Prisma CLI procura o schema em `prisma/schema.prisma`. Manter uma segunda cópia
aqui em `docs/` criaria duas versões do modelo de dados que divergiriam à primeira
migração — e a documentação seria a que ficava errada, sem ninguém dar por isso.

Documentos que explicam o modelo, e que continuam aqui:

- [`docs/00-foundation/domain-model.md`](../00-foundation/domain-model.md) — agregados, invariantes e fronteiras
- [`docs/adr/ADR-003-prisma-postgresql.md`](../adr/ADR-003-prisma-postgresql.md) — porquê Prisma e Postgres
- [`docs/adr/ADR-010-infraestrutura.md`](../adr/ADR-010-infraestrutura.md) — onde a base está alojada e porquê
- [`docs/migrations/vol01-precheck.md`](../migrations/vol01-precheck.md) — plano da migração inicial
