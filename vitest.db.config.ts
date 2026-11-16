import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Testes da base de dados (npm run test:db). Precisam de Docker: cada execução cria um Postgres 16
// descartável com os scripts de init do repositório, aplica as migrações do zero e testa contra ele.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` impede importar a infra num componente de cliente; nos testes corre em Node.
      "server-only": fileURLToPath(new URL("./tests/db/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/db/**/*.test.ts"],
    environment: "node",
    globalSetup: ["tests/db/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 240_000,
  },
});
