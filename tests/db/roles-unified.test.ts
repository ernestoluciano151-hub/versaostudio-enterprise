// ADR-040 (migração 20261130090000_papeis_unificados) contra a base dos testes: os membros com papéis retirados
// passam ao papel unificado com registo no AuditLog, os convites abertos também, e dois CHECK impedem os
// papéis retirados daí em diante. A migração corre de novo numa base descartável, depois do rollback documentado.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RETIRED_ROLES, UNIFIED_ROLE } from "@/domain/identity/permissions";
import { SQLSTATE, connect, freshDatabase, id, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

const MIGRATION = "prisma/migrations/20261130090000_papeis_unificados/migration.sql";
const now = () => new Date().toISOString();

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;

beforeAll(async () => {
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `uni-${id().slice(0, 6)}`);
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
});

describe("CHECK dos papéis activos", () => {
  it("nenhum membro com um papel retirado, nem ao criar nem ao mudar", async () => {
    for (const role of RETIRED_ROLES) {
      const userId = await newUser(owner, role.toLowerCase());
      expect(await sqlState(() => insert(owner, "Membership", { id: id(), organizationId: T.orgId, userId, role, updatedAt: now() })), role).toBe(SQLSTATE.check);
    }
    const userId = await newUser(owner, "conteudo");
    const membership = id();
    await insert(owner, "Membership", { id: membership, organizationId: T.orgId, userId, role: "CONTENT_MANAGER", updatedAt: now() });
    for (const role of RETIRED_ROLES) {
      expect(await sqlState(() => owner.query(`UPDATE "Membership" SET role = $1 WHERE id = $2`, [role, membership])), role).toBe(SQLSTATE.check);
    }
  });

  it("depois de todas as migrações, nenhum membro da base tem um papel retirado", async () => {
    const rows = await owner.query<{ r: string }>(`SELECT DISTINCT role::text AS r FROM "Membership"`);
    for (const { r } of rows.rows) expect(RETIRED_ROLES as readonly string[], r).not.toContain(r);
  });
});

describe("a migração, aplicada sobre dados antigos", () => {
  it("passa cada membro ao papel unificado, regista no AuditLog e muda só os convites abertos", async () => {
    const down = /```sql\n([\s\S]*?)```/.exec(readFileSync("docs/migrations/018-papeis-unificados.md", "utf8"))?.[1] ?? "";
    expect(down).toMatch(/^BEGIN;/);
    const fresh = await freshDatabase();
    const c = new pg.Client({ connectionString: fresh.ownerUrl });
    await c.connect();
    try {
      await c.query("BEGIN");
      // Volta ao estado antes da 018 (sem os CHECK), com os dados que a produção pode ter.
      await c.query(down.replace(/^BEGIN;\n/, "").replace(/COMMIT;\n?$/, ""));
      await c.query(`INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ('org-u', 'U', 'u-uni', now())`);
      const people = ["OWNER", ...RETIRED_ROLES, "PRODUCER"];
      for (const [i, role] of people.entries()) {
        await c.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, $2, $3, now())`, [`u${i}`, role, `u${i}@exemplo.invalid`]);
        await c.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, 'org-u', $2, $3, now())`, [`m${i}`, `u${i}`, role]);
      }
      const invite = (key: string, role: string, extra: string) => c.query(
        `INSERT INTO "Invitation" (id, "organizationId", email, role, "tokenHash", "expiresAt", "invitedById", "acceptedAt", "revokedAt")
         VALUES ($1, 'org-u', $2, $3, $1, now() + interval '1 day', 'u0', ${extra})`, [key, `${key}@exemplo.invalid`, role]);
      await invite("open-sales", "SALES", "NULL, NULL");
      await invite("open-editor", "EDITOR", "NULL, NULL");
      await invite("revoked-photo", "PHOTOGRAPHER", "NULL, now()");
      const auditBefore = Number((await c.query(`SELECT count(*) AS n FROM "AuditLog"`)).rows[0].n);

      await c.query(readFileSync(MIGRATION, "utf8"));

      const roles = new Map((await c.query<{ id: string; r: string }>(`SELECT id, role::text AS r FROM "Membership" WHERE "organizationId" = 'org-u'`)).rows.map((x) => [x.id, x.r]));
      people.forEach((role, i) => {
        const expected = (RETIRED_ROLES as readonly string[]).includes(role) ? UNIFIED_ROLE[role as (typeof RETIRED_ROLES)[number]] : role;
        expect(roles.get(`m${i}`), role).toBe(expected);
      });
      const audit = await c.query<{ entityId: string; before: { role: string }; after: { role: string }; actorType: string; actorId: string | null }>(
        `SELECT "entityId", before, after, "actorType"::text AS "actorType", "actorId" FROM "AuditLog" WHERE action = 'membership.role_unified' ORDER BY "entityId"`);
      expect(audit.rows).toHaveLength(RETIRED_ROLES.length);
      for (const row of audit.rows) {
        expect(row).toMatchObject({ actorType: "SYSTEM", actorId: null });
        expect(UNIFIED_ROLE[row.before.role as (typeof RETIRED_ROLES)[number]]).toBe(row.after.role);
      }
      expect(Number((await c.query(`SELECT count(*) AS n FROM "AuditLog"`)).rows[0].n)).toBe(auditBefore + RETIRED_ROLES.length);
      const invites = new Map((await c.query<{ id: string; r: string }>(`SELECT id, role::text AS r FROM "Invitation"`)).rows.map((x) => [x.id, x.r]));
      expect(Object.fromEntries(invites)).toEqual({ "open-sales": "FINANCE_MANAGER", "open-editor": "PRODUCER", "revoked-photo": "PHOTOGRAPHER" });

      // Os triggers ficam com o papel novo.
      expect((await c.query(`SELECT prosrc FROM pg_proc WHERE proname = 'project_guard'`)).rows[0].prosrc).toContain("ARRAY['OWNER', 'ADMIN', 'FINANCE_MANAGER']");
      expect((await c.query(`SELECT prosrc FROM pg_proc WHERE proname = 'sales_target_guard'`)).rows[0].prosrc).toContain("IS DISTINCT FROM 'FINANCE_MANAGER'");
      // Os privilégios das funções continuam os da 014 e da 015 (CREATE OR REPLACE não os muda).
      const exec = await c.query<{ ok: boolean }>(`SELECT has_function_privilege('versaostudio_app', 'project_guard()', 'EXECUTE') AS ok`);
      expect(exec.rows[0]!.ok).toBe(false);
      await c.query("ROLLBACK");
    } finally {
      await c.end();
      await fresh.drop();
    }
  });
});
