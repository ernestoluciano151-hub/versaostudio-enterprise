// Primeiro OWNER (P-10, secrets-and-owner-bootstrap.md §4.3) numa base própria, vazia como a
// produção antes do bootstrap: init + migrações + privilégios, como o deploy. A lógica é a de
// src/infra/ops/bootstrap-owner.ts; o comando empacotado (dist/ops) é testado no que só ele faz.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Db, Operator } from "@/infra/ops/bootstrap-owner";
import { Browser } from "./auth-helpers";
import { freshDatabase, id } from "./helpers";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OPERATOR: Operator = { osUser: "deploy", host: "teste" };
const PASSWORD = "o primeiro titular do estúdio";
const OWNER = { name: "Titular de Teste", email: "Dono.Principal@Teste.VersaoDigital.test", organization: "Versão Digital (bootstrap)", slug: "versao-digital", password: PASSWORD };

let ownerUrl = "";
let appUrl = "";
let dropDb: () => Promise<void>;
let prisma: import("@/generated/prisma/client").PrismaClient;
const clients: pg.Client[] = [];
let mod: typeof import("@/infra/ops/bootstrap-owner");
let hashPassword: (password: string) => Promise<string>;

async function client(url = ownerUrl): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: url, options: "-c TimeZone=UTC" });
  await c.connect();
  clients.push(c);
  return c;
}

const asDb = (c: pg.Client): Db => ({ query: (text, values) => c.query(text, values) });

async function count(sql: string, values: unknown[] = []): Promise<number> {
  const c = await client();
  return Number((await c.query(sql, values)).rows[0].n);
}

beforeAll(async () => {
  // Base própria, sem organizações, como a produção antes do bootstrap.
  const fresh = await freshDatabase();
  ({ ownerUrl, appUrl, drop: dropDb } = fresh);
  execFileSync("npm", ["run", "build:ops"], { cwd: ROOT, stdio: "ignore" });

  process.env.DATABASE_URL = appUrl;
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("hex");
  mod = await import("@/infra/ops/bootstrap-owner");
  ({ hashPassword } = await import("@/infra/auth/password-hash"));
  const [{ PrismaClient }, { PrismaPg }] = await Promise.all([import("@/generated/prisma/client"), import("@prisma/adapter-pg")]);
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: appUrl, options: "-c TimeZone=UTC" }) });
});

afterAll(async () => {
  for (const c of clients) await c.end().catch(() => {});
  await prisma?.$disconnect();
  await dropDb?.();
  const { redis } = await import("@/infra/cache/redis");
  redis().disconnect();
}, 60_000);

describe("bootstrap do primeiro OWNER", () => {
  it("recusa entrada inválida e palavras-passe fracas antes de tocar na base", async () => {
    const db = asDb(await client());
    await expect(mod.bootstrapOwner(db, { ...OWNER, email: "sem-arroba" }, OPERATOR, hashPassword)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(mod.bootstrapOwner(db, { ...OWNER, slug: "Slug Errado" }, OPERATOR, hashPassword)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(mod.bootstrapOwner(db, { ...OWNER, password: "Password12345!" }, OPERATOR, hashPassword)).rejects.toMatchObject({ code: "weak_password" });
    await expect(mod.bootstrapOwner(db, { ...OWNER, password: "curta" }, OPERATOR, hashPassword)).rejects.toMatchObject({ code: "weak_password" });
    expect(await count(`SELECT count(*)::int AS n FROM "User"`)).toBe(0);
  });

  it("uma falha a meio não deixa utilizador, conta, organização nem auditoria", async () => {
    const real = await client();
    const failing: Db = {
      query: (text, values) => (text.includes("app_create_organization") ? Promise.reject(new Error("falha simulada")) : real.query(text, values)),
    };
    await expect(mod.bootstrapOwner(failing, OWNER, OPERATOR, hashPassword)).rejects.toThrow(/falha simulada/);
    expect(await count(`SELECT count(*)::int AS n FROM "User"`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM "Account"`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM "Organization"`)).toBe(0);
  });

  it("duas execuções em simultâneo: só uma cria; a outra recusa por já estar inicializado", async () => {
    const [a, b] = [asDb(await client()), asDb(await client())];
    const results = await Promise.allSettled([
      mod.bootstrapOwner(a, OWNER, OPERATOR, hashPassword),
      // O mesmo titular nas duas: qualquer que ganhe, os testes seguintes encontram o OWNER esperado.
      mod.bootstrapOwner(b, OWNER, OPERATOR, hashPassword),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toMatchObject({ code: expect.stringMatching(/already_initialized|email_exists/) });
    expect(await count(`SELECT count(*)::int AS n FROM "Organization"`)).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM "Membership" WHERE role = 'OWNER'`)).toBe(1);
  });

  it("criou utilizador, conta argon2id, organização e OWNER activo, com auditoria de quem correu", async () => {
    const c = await client();
    const owners = await c.query(`SELECT u.email, u.name, m.role, m."isActive", o.slug FROM "Membership" m JOIN "User" u ON u.id = m."userId" JOIN "Organization" o ON o.id = m."organizationId"`);
    expect(owners.rows).toHaveLength(1);
    expect(owners.rows[0]).toMatchObject({ role: "OWNER", isActive: true, name: expect.any(String) });
    const hash = await c.query(`SELECT password FROM "Account" WHERE "providerId" = 'credential'`);
    expect(hash.rows[0].password).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    await c.query("BEGIN");
    await c.query(`SELECT set_config('app.organization_id', (SELECT id FROM "Organization" LIMIT 1), true)`);
    const audit = await c.query(`SELECT severity, "actorType", after FROM "AuditLog" WHERE action = 'bootstrap.owner'`);
    await c.query("COMMIT");
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ severity: "CRITICAL", actorType: "SYSTEM" });
    expect(audit.rows[0].after.operator).toEqual(OPERATOR);
    expect(JSON.stringify(audit.rows[0].after)).not.toContain(PASSWORD);
  });

  it("uma segunda execução recusa e explica que a inicialização está concluída", async () => {
    const db = asDb(await client());
    await expect(mod.bootstrapOwner(db, { ...OWNER, email: "terceiro@teste.versaodigital.test", slug: "terceira" }, OPERATOR, hashPassword))
      .rejects.toThrow(/inicialização já foi concluída.*convite/);
    expect(await count(`SELECT count(*)::int AS n FROM "User"`)).toBe(1);
  });

  it("o Better Auth entra com a palavra-passe definida, e o OWNER é obrigado a configurar o 2FA", async () => {
    const [{ createAuth }, { parseServerEnv }, gw, resolve, store] = await Promise.all([
      import("@/infra/auth/auth"), import("@/infra/config/env"), import("@/infra/identity/auth-gateway"),
      import("@/application/identity/resolve-actor"), import("@/infra/identity/identity-store"),
    ]);
    const auth = createAuth(parseServerEnv(process.env), prisma);
    const browser = new Browser("10.8.0.1");
    const gateway = new gw.BetterAuthGateway(() => auth, browser.absorb);
    expect(await gateway.signInWithPassword(OWNER.email.toLowerCase(), "palavra-passe errada de todo", browser.request().headers)).toEqual({ status: "invalid" });
    expect(await gateway.signInWithPassword(OWNER.email.toLowerCase(), PASSWORD, browser.request().headers)).toMatchObject({ status: "signed_in" });
    const actor = await resolve.resolveActor({ gateway, store: new store.PrismaIdentityStore(() => prisma), clock: { now: () => new Date() } }, browser.request().headers);
    expect(actor.status).toBe("mfa_setup");
  });

  it("--reset-password: só para um OWNER activo; termina as sessões e fica auditado", async () => {
    const db = asDb(await client());
    await expect(mod.resetOwnerPassword(db, "ninguem@teste.versaodigital.test", "uma nova frase bem comprida", OPERATOR, hashPassword)).rejects.toMatchObject({ code: "not_owner" });
    await expect(mod.resetOwnerPassword(db, OWNER.email, "Password12345!", OPERATOR, hashPassword)).rejects.toMatchObject({ code: "weak_password" });
    expect(await count(`SELECT count(*)::int AS n FROM "Session"`)).toBeGreaterThan(0);
    await mod.resetOwnerPassword(db, OWNER.email, "uma nova frase bem comprida", OPERATOR, hashPassword);
    expect(await count(`SELECT count(*)::int AS n FROM "Session"`)).toBe(0);
    const c = await client();
    await c.query("BEGIN");
    await c.query(`SELECT set_config('app.organization_id', (SELECT id FROM "Organization" LIMIT 1), true)`);
    expect((await c.query(`SELECT severity FROM "AuditLog" WHERE action = 'bootstrap.reset_owner_password'`)).rows).toEqual([{ severity: "CRITICAL" }]);
    await c.query("COMMIT");
  });

  it("o papel da app não pode criar organizações nem OWNERs (sem EXECUTE em app_create_organization)", async () => {
    const app = await client(appUrl);
    const user = id();
    await expect(app.query(`SELECT app_create_organization('Intrusa', 'intrusa', $1)`, [user])).rejects.toMatchObject({ code: "42501" });
  });

  it("o comando recusa correr sem terminal, e não aceita a palavra-passe por argumento", () => {
    const script = `${ROOT}dist/ops/bootstrap-owner.mjs`;
    const env = { ...process.env, MIGRATION_DATABASE_URL: ownerUrl };
    const noTty = spawnSync("node", [script], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], input: "x\n", env });
    expect(noTty.status).toBe(1);
    expect(noTty.stderr).toMatch(/terminal interactivo/);
    const withArg = spawnSync("node", [script, "--password", PASSWORD], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], env });
    expect(withArg.status).toBe(2);
    expect(withArg.stderr).toMatch(/opção não aceite: --password.*pedida no terminal/s);
    expect(withArg.stderr).not.toContain(PASSWORD);
    expect(withArg.stderr).not.toMatch(/\bat \w+ \(/); // sem stack trace
    expect(withArg.stdout + withArg.stderr).not.toContain("criada");
    // A palavra-passe escrita como argumento solto, ou colada a uma opção, nunca é repetida no ecrã.
    for (const args of [[PASSWORD], [`--password=${PASSWORD}`], ["--reset-password", PASSWORD]]) {
      const r = spawnSync("node", [script, ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], env });
      expect(r.status).toBe(2);
      expect(r.stdout + r.stderr).not.toContain(PASSWORD);
    }
  });
});
