import { readFileSync } from "node:fs";
import { defineConfig, env } from "prisma/config";

// O Prisma 7 não lê ficheiros .env. Em desenvolvimento usa-se o .env.local (ignorado pelo Git);
// no servidor as variáveis vêm do ambiente do contentor de migrações.
try {
  process.loadEnvFile(".env.local");
} catch {
  // sem .env.local: usar o ambiente
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Ligação do dono do esquema (MIGRATION_DATABASE_URL). A aplicação usa outra, com menos
  // privilégios (DATABASE_URL), para que os REVOKE do livro-razão e da auditoria tenham efeito.
  // No servidor chega por ficheiro (Docker Compose secret em /run/secrets), não pelo ambiente.
  datasource: {
    url: process.env.MIGRATION_DATABASE_URL_FILE
      ? readFileSync(process.env.MIGRATION_DATABASE_URL_FILE, "utf8").trim()
      : env("MIGRATION_DATABASE_URL"),
  },
});
