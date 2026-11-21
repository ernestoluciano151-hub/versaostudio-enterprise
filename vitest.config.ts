import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` impede importar a infra num componente de cliente; nos testes corre em Node.
      "server-only": fileURLToPath(new URL("./tests/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    // tests/db precisa de Docker e corre à parte (npm run test:db); tests/r2 só no servidor (r2-real-proof.sh)
    exclude: ["tests/db/**", "tests/r2/**", "node_modules/**"],
    environment: "node",
    // Cobertura (fase 9, D2): com `--coverage`. O domínio é testado aqui, sem base: mínimo de 90 % das
    // linhas. A aplicação mede-se no test:db, onde os casos de uso correm contra a base real.
    coverage: {
      provider: "v8",
      include: ["src/domain/**", "src/application/**"],
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage/unit",
      thresholds: { "src/domain/**": { lines: 90 } },
    },
  },
});
