import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Testes da base de dados (npm run test:db). Precisam de Docker: cada execução cria um Postgres 16
// descartável com os scripts de init do repositório, aplica as migrações do zero e testa contra ele.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` impede importar a infra num componente de cliente; nos testes corre em Node.
      "server-only": fileURLToPath(new URL("./tests/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/db/**/*.test.ts"],
    environment: "node",
    globalSetup: ["tests/db/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 240_000,
    // Cobertura (fase 9, D2): com `--coverage`. Os casos de uso correm aqui contra a base real: mínimo
    // de 80 % das linhas em src/application/. O domínio tem o seu mínimo nos unitários.
    coverage: {
      provider: "v8",
      include: ["src/domain/**", "src/application/**"],
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage/db",
      thresholds: { "src/application/**": { lines: 80 } },
    },
  },
});
