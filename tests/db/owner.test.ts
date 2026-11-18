// Pelo menos um OWNER activo por organização (ADR-013 §3), imposto pela base no COMMIT.
// Criação, mudança de papel, desactivação de membership e de utilizador, remoção e concorrência.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SQLSTATE, connect, connectTenant, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
const now = () => new Date().toISOString();

beforeAll(async () => {
  app = await connect("app");
  owner = await connect("owner");
});
afterAll(async () => {
  await app.end();
  await owner.end();
});

/** Organização nova com o OWNER e um ADMIN; devolve ids das memberships. */
async function orgWithAdmin(label: string): Promise<Tenant & { ownerMembership: string; admin: string; adminMembership: string }> {
  const c = await connect("app");
  try {
    const t = await seedTenant(c, label);
    const ownerMembership = (await owner.query(`SELECT id FROM "Membership" WHERE "organizationId" = $1`, [t.orgId])).rows[0].id as string;
    const admin = await newUser(c, `admin-${label}`);
    const adminMembership = id();
    await insert(c, "Membership", { id: adminMembership, organizationId: t.orgId, userId: admin, role: "ADMIN", updatedAt: now() });
    return { ...t, ownerMembership, admin, adminMembership };
  } finally {
    await c.end();
  }
}

const asOrg = (t: Tenant, sql: string, params: unknown[] = []) => () => inTenant(app, t.orgId, t.ownerUserId, () => app.query(sql, params));
const activeOwners = async (orgId: string) =>
  Number((await owner.query(`SELECT count(*) AS n FROM "Membership" m JOIN "User" u ON u.id = m."userId"
                              WHERE m."organizationId" = $1 AND m.role = 'OWNER' AND m."isActive" AND u."deletedAt" IS NULL`, [orgId])).rows[0].n);

describe("criação", () => {
  it("app_create_organization cria a organização já com o OWNER", async () => {
    const user = await newUser(app, "fundadora");
    const r = await owner.query(`SELECT app_create_organization('Estúdio Novo', $1, $2) AS id`, [`novo-${user.slice(0, 8)}`, user]);
    expect(await activeOwners(r.rows[0].id)).toBe(1);
  });

  it("organização sem OWNER não se confirma, nem pelo dono do esquema", async () => {
    const orgId = id();
    const err = await owner.query(`INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ($1, 'Sem dono', $1, now())`, [orgId]).then(() => null, (e: Error & { code?: string }) => e);
    expect(err?.code).toBe(SQLSTATE.check);
    expect(err?.message).toMatch(/pelo menos um OWNER activo/);
    expect((await owner.query(`SELECT 1 FROM "Organization" WHERE id = $1`, [orgId])).rowCount).toBe(0);
  });

  it("organização com OWNER na mesma transacção: aceite", async () => {
    const orgId = id();
    const user = await newUser(owner, "dona");
    await owner.query("BEGIN");
    await owner.query(`INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ($1, 'Com dona', $1, now())`, [orgId]);
    await owner.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'OWNER', now())`, [id(), orgId, user]);
    expect(await sqlState(() => owner.query("COMMIT"))).toBe(SQLSTATE.ok);
  });

  it("o primeiro OWNER tem de ser um utilizador activo", async () => {
    const user = await newUser(owner, "inactiva");
    await owner.query(`UPDATE "User" SET "deletedAt" = now() WHERE id = $1`, [user]);
    expect(await sqlState(() => owner.query(`SELECT app_create_organization('x', $1, $2)`, [`x-${user.slice(0, 8)}`, user]))).toBe(SQLSTATE.check);
  });

  it("um ADMIN ou OWNER acrescentado não altera a regra", async () => {
    const t = await orgWithAdmin("add");
    expect(await activeOwners(t.orgId)).toBe(1);
  });
});

describe("alterar papéis", () => {
  it("o único OWNER não pode ser despromovido", async () => {
    const t = await orgWithAdmin("demote");
    expect(await sqlState(asOrg(t, `UPDATE "Membership" SET role = 'ADMIN' WHERE id = $1`, [t.ownerMembership]))).toBe(SQLSTATE.check);
    expect(await activeOwners(t.orgId)).toBe(1);
  });

  it("trocar de OWNER numa transacção (promover e despromover) é aceite", async () => {
    const t = await orgWithAdmin("swap");
    const swap = () => inTenant(app, t.orgId, t.ownerUserId, async () => {
      await app.query(`UPDATE "Membership" SET role = 'ADMIN' WHERE id = $1`, [t.ownerMembership]);
      await app.query(`UPDATE "Membership" SET role = 'OWNER' WHERE id = $1`, [t.adminMembership]);
    });
    expect(await sqlState(swap)).toBe(SQLSTATE.ok);
    const owners = await owner.query(`SELECT "userId" FROM "Membership" WHERE "organizationId" = $1 AND role = 'OWNER'`, [t.orgId]);
    expect(owners.rows.map((r) => r.userId)).toEqual([t.admin]);
  });

  it("com dois OWNER, despromover um é aceite; o segundo já não", async () => {
    const t = await orgWithAdmin("two");
    await inTenant(app, t.orgId, t.ownerUserId, () => app.query(`UPDATE "Membership" SET role = 'OWNER' WHERE id = $1`, [t.adminMembership]));
    expect(await sqlState(asOrg(t, `UPDATE "Membership" SET role = 'ADMIN' WHERE id = $1`, [t.adminMembership]))).toBe(SQLSTATE.ok);
    expect(await sqlState(asOrg(t, `UPDATE "Membership" SET role = 'ADMIN' WHERE id = $1`, [t.ownerMembership]))).toBe(SQLSTATE.check);
  });
});

describe("desactivar e remover", () => {
  it("desactivar a membership do único OWNER: recusado", async () => {
    const t = await orgWithAdmin("deact");
    expect(await sqlState(asOrg(t, `UPDATE "Membership" SET "isActive" = false WHERE id = $1`, [t.ownerMembership]))).toBe(SQLSTATE.check);
  });

  it("desactivar o utilizador que é o único OWNER: recusado", async () => {
    const t = await orgWithAdmin("user");
    expect(await sqlState(() => app.query(`UPDATE "User" SET "deletedAt" = now() WHERE id = $1`, [t.ownerUserId]))).toBe(SQLSTATE.check);
    // Um utilizador que não é OWNER desactiva-se normalmente.
    expect(await sqlState(() => app.query(`UPDATE "User" SET "deletedAt" = now() WHERE id = $1`, [t.admin]))).toBe(SQLSTATE.ok);
  });

  it("um OWNER de duas organizações: desactivá-lo falha se for o único em qualquer delas", async () => {
    const t = await orgWithAdmin("multi");
    const other = await owner.query(`SELECT app_create_organization('Outra', $1, $2) AS id`, [`outra-${t.orgId.slice(0, 8)}`, t.admin]);
    // admin é OWNER único da outra organização; em t há o OWNER original.
    expect(await sqlState(() => app.query(`UPDATE "User" SET "deletedAt" = now() WHERE id = $1`, [t.admin]))).toBe(SQLSTATE.check);
    expect(await activeOwners(other.rows[0].id)).toBe(1);
  });

  it("remover o único OWNER: recusado; apagar o utilizador dele: recusado", async () => {
    const t = await orgWithAdmin("remove");
    expect(await sqlState(asOrg(t, `DELETE FROM "Membership" WHERE id = $1`, [t.ownerMembership]))).toBe(SQLSTATE.check);
    expect(await sqlState(() => owner.query(`DELETE FROM "User" WHERE id = $1`, [t.ownerUserId]))).toBe(SQLSTATE.check);
  });

  it("apagar a organização inteira não esbarra na regra (sem livro-razão)", async () => {
    const user = await newUser(app, "temporaria");
    const r = await owner.query(`SELECT app_create_organization('Temporária', $1, $2) AS id`, [`tmp-${user.slice(0, 8)}`, user]);
    expect(await sqlState(() => owner.query(`DELETE FROM "Organization" WHERE id = $1`, [r.rows[0].id]))).toBe(SQLSTATE.ok);
  });
});

describe("concorrência", () => {
  it("dois administradores despromovem dois OWNER diferentes ao mesmo tempo: só um confirma", async () => {
    const t = await orgWithAdmin("race");
    await inTenant(app, t.orgId, t.ownerUserId, () => app.query(`UPDATE "Membership" SET role = 'OWNER' WHERE id = $1`, [t.adminMembership]));
    expect(await activeOwners(t.orgId)).toBe(2);

    const c1 = await connectTenant(t.orgId);
    const c2 = await connectTenant(t.orgId);
    try {
      await c1.query("BEGIN");
      await c2.query("BEGIN");
      await c1.query(`UPDATE "Membership" SET role = 'ADMIN' WHERE id = $1`, [t.ownerMembership]);
      await c2.query(`UPDATE "Membership" SET role = 'ADMIN' WHERE id = $1`, [t.adminMembership]);
      const first = sqlState(() => c1.query("COMMIT"));
      const second = sqlState(() => c2.query("COMMIT"));
      const results = (await Promise.all([first, second])).sort();
      expect(results).toEqual([SQLSTATE.ok, SQLSTATE.check].sort());
    } finally {
      await c1.end();
      await c2.end();
    }
    expect(await activeOwners(t.orgId)).toBe(1);
  });
});
