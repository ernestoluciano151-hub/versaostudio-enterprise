// Row-Level Security por organização (ADR-013 §2). Duas organizações; a aplicação liga-se como em
// produção (versaostudio_app) e abre o contexto com app_set_tenant numa transacção. O que se prova:
// mesmo uma consulta SEM filtro por organizationId só vê e só escreve a organização do contexto.
import { PrismaPg } from "@prisma/adapter-pg";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { SQLSTATE, connect, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

let seedA: pg.Client;
let seedB: pg.Client;
let app: pg.Client; // sem contexto de sessão: cada teste abre o seu, como a aplicação
let owner: pg.Client;
let A: Tenant;
let B: Tenant;
let prisma: PrismaClient;
const now = () => new Date().toISOString();

beforeAll(async () => {
  seedA = await connect("app");
  seedB = await connect("app");
  app = await connect("app");
  owner = await connect("owner");
  A = await seedTenant(seedA, "rls-a");
  B = await seedTenant(seedB, "rls-b");
  // Os dados de cada tabela verificada abaixo são deste ficheiro: o LedgerEntry vinha de outros
  // ficheiros de teste e o resultado dependia da ordem em que correm (visto a 19/11).
  await insert(seedA, "LedgerEntry", { id: id(), organizationId: A.orgId, entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: "150000", paymentId: A.paymentId, description: "Pagamento RLS" });
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: inject("appUrl"), options: "-c TimeZone=UTC" }) });
});
afterAll(async () => {
  await prisma.$disconnect();
  for (const c of [seedA, seedB, app, owner]) await c.end();
});

const count = async (c: pg.Client, table: string): Promise<number> =>
  Number((await c.query(`SELECT count(*) AS n FROM "${table}"`)).rows[0].n);

describe("sem contexto, a aplicação não vê nem escreve dados de negócio", () => {
  it.each(["Client", "Booking", "Payment", "Project", "Membership", "Organization", "LedgerEntry"])("%s: 0 linhas visíveis", async (table) => {
    expect(await count(app, table)).toBe(0);
    expect(await count(owner, table)).toBeGreaterThan(0); // os dados existem
  });

  it("escrever sem contexto é recusado", async () => {
    expect(await sqlState(() => insert(app, "Client", { id: id(), organizationId: A.orgId, name: "x", email: `x-${id()}@exemplo.ao`, updatedAt: now() }))).toBe(SQLSTATE.rls);
  });

  it("UPDATE e DELETE sem contexto não tocam em nada", async () => {
    const upd = await app.query(`UPDATE "Client" SET name = 'alterado'`);
    const del = await app.query(`DELETE FROM "Resource"`);
    expect(upd.rowCount).toBe(0);
    expect(del.rowCount).toBe(0);
    const still = await owner.query(`SELECT count(*) AS n FROM "Client" WHERE name = 'alterado'`);
    expect(Number(still.rows[0].n)).toBe(0);
  });
});

describe("com o contexto de A, só A existe — mesmo sem filtro na consulta", () => {
  it("consultas sem WHERE devolvem só linhas de A", async () => {
    const rows = await inTenant(app, A.orgId, A.ownerUserId, async () => ({
      clients: (await app.query(`SELECT "organizationId" FROM "Client"`)).rows,
      orgs: (await app.query(`SELECT id FROM "Organization"`)).rows,
      bookings: (await app.query(`SELECT "organizationId" FROM "Booking"`)).rows,
    }));
    expect(rows.clients.length).toBeGreaterThan(0);
    expect(new Set(rows.clients.map((r) => r.organizationId))).toEqual(new Set([A.orgId]));
    expect(rows.orgs.map((r) => r.id)).toEqual([A.orgId]);
    expect(new Set(rows.bookings.map((r) => r.organizationId))).toEqual(new Set([A.orgId]));
  });

  it("pedir explicitamente um registo de B devolve vazio (não revela que existe)", async () => {
    const r = await inTenant(app, A.orgId, A.ownerUserId, () => app.query(`SELECT * FROM "Client" WHERE id = $1`, [B.clientId]));
    expect(r.rows).toEqual([]);
  });

  it("escrever uma linha de B a partir do contexto de A é recusado", async () => {
    const write = () => inTenant(app, A.orgId, A.ownerUserId, () =>
      insert(app, "Client", { id: id(), organizationId: B.orgId, name: "intruso", email: `i-${id()}@exemplo.ao`, updatedAt: now() }));
    expect(await sqlState(write)).toBe(SQLSTATE.rls);
  });

  it("UPDATE e DELETE de linhas de B a partir de A não tocam em nada", async () => {
    const result = await inTenant(app, A.orgId, A.ownerUserId, async () => ({
      upd: (await app.query(`UPDATE "Client" SET name = 'alterado' WHERE id = $1`, [B.clientId])).rowCount,
      del: (await app.query(`DELETE FROM "Booking" WHERE id = $1`, [B.bookingId])).rowCount,
    }));
    expect(result).toEqual({ upd: 0, del: 0 });
    const b = await owner.query(`SELECT name FROM "Client" WHERE id = $1`, [B.clientId]);
    expect(b.rows[0].name).toBe("Cliente rls-b");
  });

  it("mover uma linha de A para B (UPDATE organizationId) é recusado", async () => {
    const move = () => inTenant(app, A.orgId, A.ownerUserId, () =>
      app.query(`UPDATE "Resource" SET "organizationId" = $2 WHERE id = $1`, [A.resourceId, B.orgId]));
    // A FK composta ou a política recusam; em qualquer caso a linha não muda de organização.
    expect([SQLSTATE.rls, SQLSTATE.foreignKey]).toContain(await sqlState(move));
    const r = await owner.query(`SELECT "organizationId" FROM "Resource" WHERE id = $1`, [A.resourceId]);
    expect(r.rows[0].organizationId).toBe(A.orgId);
  });

  it("a organização B não se altera a partir de A", async () => {
    const r = await inTenant(app, A.orgId, A.ownerUserId, () => app.query(`UPDATE "Organization" SET name = 'x' WHERE id = $1`, [B.orgId]));
    expect(r.rowCount).toBe(0);
  });

  it("com o contexto de B, o simétrico", async () => {
    const orgs = await inTenant(app, B.orgId, B.ownerUserId, () => app.query(`SELECT id FROM "Organization"`));
    expect(orgs.rows.map((r) => r.id)).toEqual([B.orgId]);
  });
});

describe("o contexto é validado na base", () => {
  it("organização inexistente: recusado", async () => {
    expect(await sqlState(() => inTenant(app, "nao-existe", null, async () => undefined))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("utilizador de A não abre o contexto de B", async () => {
    expect(await sqlState(() => inTenant(app, B.orgId, A.ownerUserId, async () => undefined))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("membro desactivado ou utilizador desactivado: recusado; activo: aceite", async () => {
    const staff = await newUser(owner, "staff");
    const membership = id();
    await insert(owner, "Membership", { id: membership, organizationId: A.orgId, userId: staff, role: "FINANCE_MANAGER", updatedAt: now() });
    expect(await sqlState(() => inTenant(app, A.orgId, staff, async () => undefined))).toBe(SQLSTATE.ok);
    await owner.query(`UPDATE "Membership" SET "isActive" = false WHERE id = $1`, [membership]);
    expect(await sqlState(() => inTenant(app, A.orgId, staff, async () => undefined))).toBe(SQLSTATE.insufficientPrivilege);
    await owner.query(`UPDATE "Membership" SET "isActive" = true WHERE id = $1`, [membership]);
    await owner.query(`UPDATE "User" SET "deletedAt" = now() WHERE id = $1`, [staff]);
    expect(await sqlState(() => inTenant(app, A.orgId, staff, async () => undefined))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("utilizador do portal de cliente abre o contexto da sua organização", async () => {
    const portal = await newUser(owner, "portal");
    await insert(owner, "ClientUser", { id: id(), organizationId: B.orgId, clientId: B.clientId, userId: portal });
    expect(await sqlState(() => inTenant(app, B.orgId, portal, async () => undefined))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => inTenant(app, A.orgId, portal, async () => undefined))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("o contexto acaba com a transacção: a ligação devolvida ao pool não o leva", async () => {
    await inTenant(app, A.orgId, A.ownerUserId, async () => {
      expect(await count(app, "Organization")).toBe(1);
    });
    expect(await count(app, "Organization")).toBe(0);
    const s = await app.query(`SELECT app_current_org() AS o`);
    expect(s.rows[0].o).toBeNull();
  });

  it("um ROLLBACK também apaga o contexto", async () => {
    await app.query("BEGIN");
    await app.query("SELECT app_set_tenant($1, $2)", [A.orgId, A.ownerUserId]);
    await app.query("ROLLBACK");
    expect(await count(app, "Client")).toBe(0);
  });
});

describe("consultas que atravessam organizações só pelas funções previstas", () => {
  it("a que organizações pertence um utilizador (antes de haver contexto)", async () => {
    const r = await app.query(`SELECT "organizationId", role FROM app_user_memberships($1)`, [A.ownerUserId]);
    expect(r.rows).toEqual([{ organizationId: A.orgId, role: "OWNER" }]);
  });

  it("acessos de portal de um utilizador", async () => {
    const portal = await newUser(owner, "portal2");
    await insert(owner, "ClientUser", { id: id(), organizationId: A.orgId, clientId: A.clientId, userId: portal });
    const r = await app.query(`SELECT "organizationId", "clientId" FROM app_user_client_links($1)`, [portal]);
    expect(r.rows).toEqual([{ organizationId: A.orgId, clientId: A.clientId }]);
  });

  it("a aplicação não executa as funções internas", async () => {
    expect(await sqlState(() => app.query(`SELECT assert_org_has_active_owner($1)`, [A.orgId]))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => app.query(`SELECT assert_invoice_consistent('x')`))).toBe(SQLSTATE.insufficientPrivilege);
  });
});

describe("tabelas com organização opcional (AuditLog e afins)", () => {
  it("dentro de A vê só A; sem contexto vê só as linhas globais", async () => {
    const globalId = id();
    const aId = id();
    await insert(owner, "AuditLog", { id: globalId, action: "system.start", entityType: "System", entityId: "x" });
    await inTenant(app, A.orgId, A.ownerUserId, () => insert(app, "AuditLog", { id: aId, organizationId: A.orgId, action: "booking.confirm", entityType: "Booking", entityId: A.bookingId }));
    const inA = await inTenant(app, A.orgId, A.ownerUserId, () => app.query(`SELECT id FROM "AuditLog" WHERE id = ANY($1)`, [[globalId, aId]]));
    expect(inA.rows.map((r) => r.id)).toEqual([aId]);
    const none = await app.query(`SELECT id FROM "AuditLog" WHERE id = ANY($1)`, [[globalId, aId]]);
    expect(none.rows.map((r) => r.id)).toEqual([globalId]);
    // De A não se escreve auditoria de B nem global.
    expect(await sqlState(() => inTenant(app, A.orgId, A.ownerUserId, () => insert(app, "AuditLog", { id: id(), organizationId: B.orgId, action: "x", entityType: "x", entityId: "x" })))).toBe(SQLSTATE.rls);
    expect(await sqlState(() => inTenant(app, A.orgId, A.ownerUserId, () => insert(app, "AuditLog", { id: id(), action: "x", entityType: "x", entityId: "x" })))).toBe(SQLSTATE.rls);
  });
});

describe("pela aplicação real (Prisma): o mesmo isolamento", () => {
  it("findMany sem filtro devolve só a organização do contexto", async () => {
    const [inA, inB] = await Promise.all([A, B].map((t) =>
      prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT app_set_tenant(${t.orgId}, ${t.ownerUserId})::text`;
        return tx.client.findMany({ select: { organizationId: true } });
      })));
    expect(new Set(inA!.map((c) => c.organizationId))).toEqual(new Set([A.orgId]));
    expect(new Set(inB!.map((c) => c.organizationId))).toEqual(new Set([B.orgId]));
  });

  it("fora de uma transacção com contexto, nada", async () => {
    expect(await prisma.client.count()).toBe(0);
  });

  it("muitos pedidos em paralelo de A e B pelo mesmo pool nunca se misturam", async () => {
    const runs = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? A : B)).map((t) =>
      prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT app_set_tenant(${t.orgId}, ${t.ownerUserId})::text`;
        const rows = await tx.booking.findMany({ select: { organizationId: true } });
        return rows.every((r) => r.organizationId === t.orgId) && rows.length > 0;
      }));
    expect((await Promise.all(runs)).every(Boolean)).toBe(true);
  });
});

describe("credenciais que contornam a RLS", () => {
  it("o papel da aplicação não é superutilizador nem tem BYPASSRLS", async () => {
    const r = await owner.query(`SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'versaostudio_app'`);
    expect(r.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false });
  });

  it("só o dono do esquema contorna a RLS (por ser superutilizador) — e é ele que tem de ficar fora da aplicação", async () => {
    const r = await owner.query(`SELECT rolname FROM pg_roles WHERE (rolsuper OR rolbypassrls) AND rolname LIKE 'versaostudio%' ORDER BY 1`);
    expect(r.rows.map((x) => x.rolname)).toEqual(["versaostudio_owner"]);
  });

  it("a aplicação não consegue desligar a RLS nem dar-se privilégios", async () => {
    expect(await sqlState(() => app.query(`ALTER TABLE "Client" DISABLE ROW LEVEL SECURITY`))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => app.query(`ALTER ROLE versaostudio_app BYPASSRLS`))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => app.query(`SET row_security = off; SELECT 1 FROM "Client"`))).not.toBe(SQLSTATE.ok);
  });
});
