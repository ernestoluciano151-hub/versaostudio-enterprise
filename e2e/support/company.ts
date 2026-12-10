// Uma empresa com conta na Área do Cliente e um projecto, para os testes que precisam dos dois lados (pagamentos,
// atendimento). Os dados são de teste, criados aqui na base do e2e; a palavra-passe é gerada a cada corrida.
import { randomBytes } from "node:crypto";
import { hash } from "@node-rs/argon2";
import { type Browser, type TestInfo, expect } from "@playwright/test";
import { env, uid, withDb } from "./helpers";

// Os mesmos parâmetros de src/infra/auth/password-hash.ts (que não se importa aqui por ser «server-only»).
const ARGON2ID = { algorithm: 2, memoryCost: 19 * 1024, timeCost: 2, parallelism: 1, outputLen: 32 } as const;

export interface Company { name: string; email: string; password: string; clientId: string; clientEmail: string; projectId: string; projectCode: string }

/** Uma empresa com um utilizador da Área do Cliente e um projecto em produção, como a equipa os deixaria. */
export async function seedCompany(label: string): Promise<Company> {
  const tag = randomBytes(3).toString("hex");
  const c: Company = {
    name: `Kianda ${label} ${tag}`, email: `${uid("pagador")}@exemplo.ao`, password: `pagar ${randomBytes(9).toString("base64url")} mutamba`,
    clientId: uid("e2ecli"), clientEmail: `contas-${tag}@exemplo.ao`, projectId: uid("e2eprj"), projectCode: `PAG-${tag}`,
  };
  const passwordHash = await hash(c.password, ARGON2ID);
  await withDb(async (db) => {
    const userId = uid("e2eusr");
    await db.query("BEGIN");
    await db.query(`INSERT INTO "Client" (id, "organizationId", type, name, email, "updatedAt") VALUES ($1, $2, 'COMPANY', $3, $4, now())`, [c.clientId, env("E2E_ORG_ID"), c.name, c.clientEmail]);
    await db.query(`INSERT INTO "User" (id, name, email, "emailVerified", "updatedAt") VALUES ($1, 'Contas Kianda', $2, true, now())`, [userId, c.email]);
    await db.query(`INSERT INTO "Account" (id, "userId", "accountId", "providerId", password, "updatedAt") VALUES ($1, $2, $2, 'credential', $3, now())`, [uid("e2eacc"), userId, passwordHash]);
    await db.query(`INSERT INTO "ClientUser" (id, "organizationId", "clientId", "userId", "isPrimary") VALUES ($1, $2, $3, $4, true)`, [uid("e2ecu"), env("E2E_ORG_ID"), c.clientId, userId]);
    await db.query(
      `INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, status, "startDate", "targetDate", "updatedAt")
       VALUES ($1, $2, $3, $4, 'Vídeo institucional', 'AUDIOVISUAL_PRODUCTION', 'PRODUCTION', now() - interval '5 days', now() + interval '20 days', now())`,
      [c.projectId, env("E2E_ORG_ID"), c.clientId, c.projectCode],
    );
    await db.query("COMMIT");
  });
  return c;
}

/** O cliente entra na Área do Cliente, noutro browser. */
export async function clientSession(browser: Browser, info: TestInfo, company: Company, ipOffset: number) {
  const device = ["desktop", "tablet", "telemovel"].indexOf(info.project.name);
  const context = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.setExtraHTTPHeaders({ "X-Real-IP": `198.51.100.${device + ipOffset}` });
  await page.goto("/cliente/entrar");
  await page.getByLabel("E-mail").fill(company.email);
  await page.getByLabel("Palavra-passe", { exact: true }).fill(company.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/cliente$/);
  return { context, page };
}
