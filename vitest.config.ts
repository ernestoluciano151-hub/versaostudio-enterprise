import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    // tests/db precisa de Docker e corre à parte: npm run test:db
    exclude: ["tests/db/**", "node_modules/**"],
    environment: "node",
  },
});
