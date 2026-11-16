// scripts/bootstrap-owner.mjs (ADR-014 §2.8): cria o primeiro OWNER e um link que o Better Auth aceita.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { connect, id } from "./helpers";

const SCRIPT = fileURLToPath(new URL("../../scripts/bootstrap-owner.mjs", import.meta.url));
let owner: pg.Client;

function run(args: string[]): { code: number; out: string } {
  try {
    const out = execFileSync("node", [SCRIPT, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, MIGRATION_DATABASE_URL: inject("ownerUrl"), APP_URL: "http://localhost:3000" } });
    return { code: 0, out };
  } catch (error) {
    const e = error as { status: number; stderr: string; stdout: string };
    return { code: e.status, out: `${e.stdout}${e.stderr}` };
  }
}

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");
});

afterAll(async () => {
  await owner?.end();
  const { redis } = await import("@/infra/cache/redis");
  redis().disconnect();
});

describe("bootstrap-owner.mjs", () => {
  const email = `titular-${id().slice(0, 8)}@teste.versaodigital.test`;
  const slug = `vd-${id().slice(0, 8)}`;
  let token = "";

  it("recusa argumentos inválidos e correr de novo quando já há organizações", async () => {
    expect(run(["--email", "sem-arroba", "--name", "X Y", "--organization", "Org", "--slug", "org"]).code).toBe(1);
    // Garante uma organização anterior, para o teste não depender da ordem dos ficheiros.
    const firstUser = id();
    await owner.query(`INSERT INTO "User" (id, name, email, "emailVerified", "updatedAt") VALUES ($1, 'Anterior', $2, false, now())`, [firstUser, `anterior-${firstUser.slice(0, 8)}@teste.versaodigital.test`]);
    await owner.query(`SELECT app_create_organization('Anterior', $1, $2)`, [`anterior-${firstUser.slice(0, 8)}`, firstUser]);
    const refused = run(["--email", email, "--name", "Titular", "--organization", "Org", "--slug", slug]);
    // Já há organizações: sem --allow-additional, recusa.
    expect(refused.code).toBe(1);
    expect(refused.out).toMatch(/já existem organizações/);
  });

  it("cria utilizador, organização e OWNER, e imprime o link só no terminal", async () => {
    const r = run(["--email", email.toUpperCase(), "--name", "Titular de Teste", "--organization", "Versão Digital (bootstrap)", "--slug", slug, "--allow-additional"]);
    expect(r.code).toBe(0);
    const match = /redefinir-palavra-passe\?token=([A-Za-z0-9_-]+)/.exec(r.out);
    expect(match).not.toBeNull();
    token = match![1]!;
    const m = await owner.query(`SELECT m.role, m."isActive", u.email FROM "Membership" m JOIN "User" u ON u.id = m."userId" JOIN "Organization" o ON o.id = m."organizationId" WHERE o.slug = $1`, [slug]);
    expect(m.rows).toEqual([{ role: "OWNER", isActive: true, email }]);
    const v = await owner.query(`SELECT identifier FROM "Verification" WHERE identifier LIKE '%' || $1 || '%'`, [token]);
    expect(v.rows).toHaveLength(0); // o token não fica na base
    const audit = await owner.query(`SELECT severity FROM "AuditLog" WHERE action = 'bootstrap.owner' AND after->>'slug' = $1`, [slug]);
    expect(audit.rows).toEqual([{ severity: "CRITICAL" }]);
    expect(run(["--email", email, "--name", "Outro", "--organization", "Outra", "--slug", `${slug}-2`, "--allow-additional"]).code).toBe(1); // e-mail repetido
  });

  it("o link é aceite pelo Better Auth (mesmo formato de token) e só uma vez", async () => {
    const [{ auth }, gw] = await Promise.all([import("@/infra/auth/auth"), import("@/infra/identity/auth-gateway")]);
    const gateway = new gw.BetterAuthGateway(auth);
    expect(await gateway.resetPassword(token, "o primeiro titular do estúdio")).not.toBeNull();
    expect(await gateway.resetPassword(token, "o primeiro titular do estúdio")).toBeNull();
    const hash = await owner.query(`SELECT a.password FROM "Account" a JOIN "User" u ON u.id = a."userId" WHERE u.email = $1 AND a."providerId" = 'credential'`, [email]);
    expect(hash.rows[0].password).toMatch(/^\$argon2id\$/);
  });

  it("--reissue dá um novo link só a um OWNER activo, e fica AuditLog", async () => {
    expect(run(["--reissue", "--email", `ninguem-${id().slice(0, 8)}@teste.versaodigital.test`]).out).toMatch(/não há um OWNER activo/);
    const r = run(["--reissue", "--email", email]);
    expect(r.code).toBe(0);
    const fresh = /redefinir-palavra-passe\?token=([A-Za-z0-9_-]+)/.exec(r.out)![1]!;
    expect(fresh).not.toBe(token);
    const [{ auth }, gw] = await Promise.all([import("@/infra/auth/auth"), import("@/infra/identity/auth-gateway")]);
    const gateway = new gw.BetterAuthGateway(auth);
    expect(await gateway.resetPassword(fresh, "segunda definicao do titular")).not.toBeNull();
    expect(await gateway.resetPassword(fresh, "segunda definicao do titular")).toBeNull();
    const audit = await owner.query(`SELECT a.severity FROM "AuditLog" a JOIN "User" u ON u.id = a."entityId" WHERE a.action = 'bootstrap.reissue_link' AND u.email = $1`, [email]);
    expect(audit.rows).toEqual([{ severity: "CRITICAL" }]);
  });

  it("--reissue recusa quem não é OWNER", async () => {
    const other = `membro-${id().slice(0, 8)}@teste.versaodigital.test`;
    const userId = id();
    await owner.query(`INSERT INTO "User" (id, name, email, "emailVerified", "updatedAt") VALUES ($1, 'Sem papel', $2, false, now())`, [userId, other]);
    const r = run(["--reissue", "--email", other]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/não há um OWNER activo/);
  });
});
