import { defineConfig, devices } from "@playwright/test";
import { OWNER_STATE } from "./e2e/support/helpers";

// Testes no browser com sessão (fase 9, D1). Só contra uma pilha local e descartável (Postgres,
// Redis, S3 local e clamd em Docker, como no test:db) e a app em `next dev` nesta máquina ou no CI.
// Nunca contra a produção: o global-setup recusa um APP_URL que não seja localhost.
const PORT = Number(process.env.E2E_PORT ?? 3217);

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  // Uma organização, um OWNER: os testes correm um de cada vez e por ordem.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "pt-AO",
    timezoneId: "Africa/Luanda",
  },
  projects: [
    // Entra com a palavra-passe, activa o TOTP pela página e guarda a sessão para os outros.
    { name: "sessao", testMatch: /auth\.setup\.ts/, use: { ...devices["Desktop Chrome"] } },
    { name: "desktop", dependencies: ["sessao"], use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 }, storageState: OWNER_STATE } },
    { name: "tablet", dependencies: ["sessao"], use: { ...devices["Desktop Chrome"], viewport: { width: 768, height: 1024 }, hasTouch: true, storageState: OWNER_STATE } },
    { name: "telemovel", dependencies: ["sessao"], use: { ...devices["Pixel 7"], storageState: OWNER_STATE } },
  ],
});
