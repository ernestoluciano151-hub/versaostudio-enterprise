import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Prova no bucket real do R2 (tests/r2). Corre no servidor, num contentor descartável:
// docs/operations/r2-real-bucket-proof.md. Nunca no CI nem com credenciais no portátil.
export default defineConfig({
  // A imagem «migrate» corre como «node» e não pode escrever em node_modules.
  cacheDir: "/tmp/vitest-r2-cache",
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/r2/**/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Um ficheiro, por ordem: os testes partilham a lista de objectos a apagar no fim.
    fileParallelism: false,
  },
});
