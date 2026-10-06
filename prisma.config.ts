import 'dotenv/config';
import { defineConfig } from 'prisma/config';

/**
 * Configuração do Prisma CLI.
 *
 * No Prisma 7 as URLs de ligação saíram do `schema.prisma` e vivem aqui. A
 * propriedade `directUrl` foi removida: existe uma única `datasource.url`, e
 * essa é usada por todos os comandos do CLI — `migrate`, `db push`, `studio`.
 *
 * Por isso aponta para a ligação **DIRECTA**, não para a pooled. O Prisma
 * Migrate cria locks de sessão e executa DDL que o PgBouncer em modo transaction
 * não suporta; contra a pooled, as migrações bloqueiam sem explicação útil.
 *
 * A ligação pooled é usada apenas em runtime, pelo adaptador em
 * src/lib/db/prisma.ts. Ver ADR-010 §2.
 */

export default defineConfig({
  schema: 'prisma/schema.prisma',

  migrations: {
    path: 'prisma/migrations',
  },

  datasource: {
    // `process.env` directo em vez do helper `env()` de propósito.
    //
    // O `env()` lança se a variável não existir, e o config é carregado por
    // TODOS os comandos — incluindo `prisma generate`, que só lê o schema e não
    // precisa de base de dados nenhuma. Com `env()`, o passo de geração do CI
    // falharia por falta de uma credencial que não vai usar.
    //
    // Os comandos que precisam mesmo da ligação falham na mesma, com o erro do
    // Postgres, que é mais informativo do que uma variável em falta.
    // Nome ditado pela integração Neon↔Vercel, que injeta `DATABASE_URL` e
    // `DATABASE_URL_UNPOOLED` automaticamente. Adoptamos os nomes dela em vez
    // de inventar os nossos: assim não há tradução entre ambientes nem uma
    // variável manual que alguém se esquece de actualizar.
    url: process.env['DATABASE_URL_UNPOOLED'] ?? '',
  },
});
