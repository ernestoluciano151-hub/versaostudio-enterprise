// Migração 20261117090000_auth_etapa6 (ADR-014): o que a base garante sozinha.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SQLSTATE, connect, id, inTenant, newUser, sqlState } from "./helpers";

let owner: pg.Client;
let app: pg.Client;
let orgId: string;
let ownerUserId: string;

beforeAll(async () => {
  owner = await connect("owner");
  app = await connect("app");
  ownerUserId = await newUser(app, "auth-schema");
  orgId = (await owner.query<{ id: string }>("SELECT app_create_organization('Org Auth', $1, $2) AS id", [`org-auth-${ownerUserId.slice(0, 8)}`, ownerUserId])).rows[0]!.id;
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
});

const setGrants = (grants: (string | null)[]) =>
  inTenant(app, orgId, ownerUserId, () => app.query(`UPDATE "Membership" SET "grantedPermissions" = $1 WHERE "organizationId" = $2`, [grants, orgId]));

describe("concessões pontuais (Membership.grantedPermissions)", () => {
  it("aceita permissões do catálogo", async () => {
    expect(await sqlState(() => setGrants(["ledger:read", "audit:read"]))).toBe(SQLSTATE.ok);
  });
  it("recusa permissões fora do catálogo e NULL", async () => {
    expect(await sqlState(() => setGrants(["delivery:download"]))).toBe(SQLSTATE.check);
    expect(await sqlState(() => setGrants(["ledger:read", null]))).toBe(SQLSTATE.check);
    expect(await sqlState(() => setGrants(["*"]))).toBe(SQLSTATE.check);
  });
});

describe("convites", () => {
  const invite = (row: Record<string, unknown>) => inTenant(app, orgId, ownerUserId, () => app.query(
    `INSERT INTO "Invitation" (id, "organizationId", email, role, "tokenHash", "expiresAt", "acceptedAt", "revokedAt", "invitedById")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id(), orgId, row.email ?? "a@exemplo.ao", row.role ?? "CONTENT_MANAGER", row.tokenHash ?? id(), row.expiresAt ?? new Date(Date.now() + 86_400_000), row.acceptedAt ?? null, row.revokedAt ?? null, ownerUserId],
  ));

  it("só papéis da equipa; nunca aceite e revogado; expira depois de criado", async () => {
    expect(await sqlState(() => invite({ role: "CLIENT" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => invite({ acceptedAt: new Date(), revokedAt: new Date() }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => invite({ expiresAt: new Date(Date.now() - 1000) }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => invite({}))).toBe(SQLSTATE.ok);
  });

  it("ADR-040: um convite aberto não leva um papel retirado; os revogados guardam o papel com que foram feitos", async () => {
    for (const role of ["PHOTOGRAPHER", "VIDEOGRAPHER", "EDITOR", "SALES", "STAFF"]) {
      expect(await sqlState(() => invite({ role })), role).toBe(SQLSTATE.check);
      expect(await sqlState(() => invite({ role, revokedAt: new Date() })), `${role} revogado`).toBe(SQLSTATE.ok);
    }
  });

  it("app_find_invitation encontra só pelo hash exacto, sem contexto de organização", async () => {
    const hash = `hash-${id()}`;
    await invite({ tokenHash: hash, email: "convidado@exemplo.ao" });
    const found = await app.query(`SELECT * FROM app_find_invitation($1)`, [hash]);
    expect(found.rows).toHaveLength(1);
    expect(found.rows[0]).toMatchObject({ organizationId: orgId, organizationName: "Org Auth", email: "convidado@exemplo.ao", role: "CONTENT_MANAGER" });
    expect((await app.query(`SELECT * FROM app_find_invitation($1)`, [hash.slice(0, -1)])).rows).toHaveLength(0);
    expect((await app.query(`SELECT * FROM app_find_invitation($1)`, ["%"])).rows).toHaveLength(0);
    // Sem contexto, a tabela continua invisível ao papel da aplicação (RLS).
    expect((await app.query(`SELECT count(*)::int AS n FROM "Invitation"`)).rows[0].n).toBe(0);
  });
});

describe("sessões", () => {
  it("app_user_memberships devolve nome da organização e concessões", async () => {
    const r = await app.query(`SELECT * FROM app_user_memberships($1)`, [ownerUserId]);
    expect(r.rows[0]).toMatchObject({ organizationId: orgId, organizationName: "Org Auth", role: "OWNER", isActive: true });
    expect(Array.isArray(r.rows[0].grantedPermissions)).toBe(true);
  });

  it("a organização activa de uma sessão aponta para uma organização real", async () => {
    const sessionId = id();
    expect(await sqlState(() => app.query(`INSERT INTO "Session" (id, "expiresAt", token, "updatedAt", "userId", "activeOrganizationId") VALUES ($1, now() + interval '1 hour', $2, now(), $3, $4)`, [id(), id(), ownerUserId, "nao-existe"]))).toBe(SQLSTATE.foreignKey);
    await app.query(`INSERT INTO "Session" (id, "expiresAt", token, "updatedAt", "userId", "activeOrganizationId") VALUES ($1, now() + interval '1 hour', $2, now(), $3, $4)`, [sessionId, id(), ownerUserId, orgId]);
    const fk = await owner.query(`SELECT confdeltype FROM pg_constraint WHERE conname = 'Session_activeOrganizationId_fkey'`);
    expect(fk.rows[0].confdeltype).toBe("n"); // ON DELETE SET NULL
  });
});
