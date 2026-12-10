// Actualização automática dos painéis (ADR-038, migração 016): os avisos de mudança da base, o ouvinte da aplicação
// (PanelSignalHub) e a sessão lida sem se prolongar.
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { PanelSignalHub } from "@/infra/realtime/panel-signal";
import { Browser } from "./auth-helpers";
import { connect, id, inTenant, seedTenant, type Tenant } from "./helpers";

/** As 33 tabelas da migração 016 (docs/migrations/016-tempo-real.md), StaffSalary (017, ADR-039) e as mensagens e os pedidos do cliente (029, ADR-048). */
const NOTIFYING = [
  "Activity", "Approval", "Booking", "Client", "ClientProjectMessage", "ClientServiceRequest", "DeletionRequest", "EditJob", "EditVersion", "EquipmentRequest", "Expense",
  "FileObject", "Invoice", "Lead", "Membership", "Payable", "Payment", "ProductionNote", "Project", "ProjectStageTransition",
  "Proposal", "Resource", "ReviewComment", "SalesTarget", "Shoot", "ShootCrew", "ShootEquipment", "ShootFile",
  "SocialMediaPost", "StaffSalary", "StoragePolicy", "Task", "TeamActivity", "TeamNotification", "TeamReport", "TimeEntry",
].sort();
/** De fora, de propósito (ADR-038 §2.2): a supervisão escreve na AuditLog ao abrir um painel; StorageUsage segue FileObject. */
const LEFT_OUT = ["AuditLog", "StorageUsage"];

let owner: pg.Client;
let app: pg.Client;
let listener: pg.Client;
const heard: string[] = [];

/** Espera até `ok()` ou falha ao fim de `ms`. Os avisos chegam depois do COMMIT, por outra ligação. */
async function until(ok: () => boolean | Promise<boolean>, ms = 4_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error("não chegou a tempo");
    await new Promise((r) => setTimeout(r, 25));
  }
}
const quiet = () => new Promise((r) => setTimeout(r, 400));
const countFor = (org: string) => heard.filter((p) => p === org).length;

beforeAll(async () => {
  owner = await connect("owner");
  app = await connect("app");
  listener = await connect("owner");
  listener.on("notification", (m) => { if (m.channel === "panel_change" && m.payload) heard.push(m.payload); });
  await listener.query("LISTEN panel_change");
});
afterAll(async () => {
  for (const c of [owner, app, listener]) await c.end();
});

describe("os avisos da base (migração 016)", () => {
  it("as 36 tabelas, e só elas, avisam depois de criar, mudar e apagar cada linha", async () => {
    const r = await owner.query<{ t: string; name: string; type: number }>(`
      SELECT c.relname AS t, g.tgname AS name, g.tgtype::int AS type FROM pg_trigger g
        JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_proc p ON p.oid = g.tgfoid
       WHERE p.proname = 'panel_change_notify' AND NOT g.tgisinternal ORDER BY 1`);
    expect(r.rows.map((x) => x.t)).toEqual(NOTIFYING);
    // tgtype: ROW (1) + INSERT (4) + DELETE (8) + UPDATE (16), sem BEFORE (2): depois da escrita, linha a linha.
    for (const row of r.rows) expect(row).toEqual({ t: row.t, name: `${row.t}_panel_change`, type: 29 });
    const fn = await owner.query(`SELECT prosecdef, has_function_privilege('versaostudio_app', oid, 'EXECUTE') AS app FROM pg_proc WHERE proname = 'panel_change_notify'`);
    expect(fn.rows).toEqual([{ prosecdef: false, app: false }]);
  });

  it("cobrem todas as tabelas com organizationId que os stores dos painéis lêem (lidas do código)", async () => {
    const dir = "src/infra/panels";
    const source = readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(`${dir}/${f}`, "utf8")).join("\n");
    const models = new Set<string>();
    for (const m of source.matchAll(/\b(?:tx|prisma\(\)|db\(\))\.([a-z][A-Za-z]+)\./g)) models.add(m[1]![0]!.toUpperCase() + m[1]!.slice(1));
    for (const m of source.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+"([A-Z][A-Za-z]+)"/g)) models.add(m[1]!);
    expect(models.size).toBeGreaterThan(25); // a leitura do código ainda apanha os stores
    const withOrg = await owner.query<{ t: string }>(
      `SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organizationId' AND table_name = ANY($1)`,
      [[...models]]);
    const needed = withOrg.rows.map((r) => r.t).filter((t) => !LEFT_OUT.includes(t)).sort();
    expect(needed.filter((t) => !NOTIFYING.includes(t))).toEqual([]);
  });

  it("a AuditLog não avisa: abrir o painel de outro membro escreve nela e daria actualizações em ciclo", async () => {
    const r = await owner.query(`SELECT 1 FROM pg_trigger WHERE tgrelid IN ('"AuditLog"'::regclass, '"StorageUsage"'::regclass) AND tgname LIKE '%panel_change'`);
    expect(r.rowCount).toBe(0);
  });

  it("pelo papel da aplicação: criar, mudar e apagar avisam com o id da organização, e só com ele", async () => {
    heard.length = 0;
    const A = await seedTenant(app, `live-a-${id().slice(0, 6)}`);
    await until(() => countFor(A.orgId) > 0);
    // O seed faz cinco escritas, cada uma com o seu aviso: esperar que cheguem todos antes de contar.
    await quiet();
    heard.length = 0;
    await app.query(`UPDATE "Client" SET name = 'Cliente mudado' WHERE id = $1`, [A.clientId]);
    await until(() => countFor(A.orgId) >= 1);
    await app.query(`DELETE FROM "Booking" WHERE id = $1`, [A.bookingId]);
    await until(() => countFor(A.orgId) >= 2);
    await quiet();
    expect(heard).toEqual([A.orgId, A.orgId]);
    const B = await seedTenant(app, `live-b-${id().slice(0, 6)}`);
    await until(() => countFor(B.orgId) > 0);
    expect(heard.every((p) => p === A.orgId || p === B.orgId)).toBe(true);
  });

  it("uma transacção revertida não avisa; 200 linhas numa transacção dão um aviso", async () => {
    const A: Tenant = await seedTenant(app, `live-r-${id().slice(0, 6)}`);
    await quiet();
    heard.length = 0;
    await app.query("BEGIN");
    await app.query("SELECT app_set_tenant($1, $2)", [A.orgId, A.ownerUserId]);
    await app.query(`UPDATE "Client" SET name = 'Nunca' WHERE id = $1`, [A.clientId]);
    await app.query("ROLLBACK");
    await quiet();
    expect(heard).toEqual([]);

    await inTenant(app, A.orgId, A.ownerUserId, async () => {
      for (let i = 0; i < 200; i++) {
        await app.query(`INSERT INTO "Client" (id, "organizationId", name, email, "updatedAt") VALUES ($1, $2, $3, $4, now())`,
          [id(), A.orgId, `Lote ${i}`, `lote-${i}-${id().slice(0, 6)}@exemplo.ao`]);
      }
    });
    await until(() => countFor(A.orgId) === 1);
    await quiet();
    expect(heard).toEqual([A.orgId]);
  });

  it("custo: 2000 escritas numa transacção, com e sem o aviso, dentro da base (o número vai para o ADR-038 §5)", async () => {
    const A: Tenant = await seedTenant(app, `live-c-${id().slice(0, 6)}`);
    // Um ciclo dentro da base: mede o trigger, sem o ruído da ida e volta pela rede. O id é nosso (randomUUID).
    const loop = `DO $$ BEGIN FOR i IN 1..2000 LOOP UPDATE "Client" SET phone = i::text WHERE id = '${A.clientId}'; END LOOP; END $$`;
    const run = async () => {
      const t0 = performance.now();
      await inTenant(app, A.orgId, A.ownerUserId, () => app.query(loop));
      return performance.now() - t0;
    };
    const best = async () => Math.min(await run(), await run(), await run());
    const withTrigger = await best();
    await owner.query(`ALTER TABLE "Client" DISABLE TRIGGER "Client_panel_change"`);
    let without: number;
    try {
      without = await best();
    } finally {
      await owner.query(`ALTER TABLE "Client" ENABLE TRIGGER "Client_panel_change"`);
    }
    const perWriteMs = (withTrigger - without) / 2000;
    console.info(`[ADR-038] 2000 UPDATE numa transacção: ${withTrigger.toFixed(1)} ms com aviso, ${without.toFixed(1)} ms sem (${(perWriteMs * 1000).toFixed(1)} µs por escrita)`);
    // A medida varia com a máquina; o teste só recusa um custo absurdo (mais de 0,5 ms por escrita).
    expect(perWriteMs).toBeLessThan(0.5);
  });
});

describe("o ouvinte da aplicação (PanelSignalHub)", () => {
  let hub: PanelSignalHub;
  beforeAll(async () => {
    const { PanelSignalHub } = await import("@/infra/realtime/panel-signal");
    hub = new PanelSignalHub({ connectionString: inject("appUrl") });
  });
  afterAll(async () => {
    await hub.close();
  });

  it("o sinal muda depois de uma escrita confirmada na organização, e só nela", async () => {
    const t = await seedTenant(app, `live-h-${id().slice(0, 6)}`);
    const other = await seedTenant(app, `live-o-${id().slice(0, 6)}`);
    const first = await hub.signal(t.orgId);
    expect(first.live).toBe(true);
    // A outra organização também já mudou (tem contador): uma escrita em t não lhe pode mexer.
    const otherStart = await hub.signal(other.orgId);
    await inTenant(app, other.orgId, other.ownerUserId, () => app.query(`UPDATE "Client" SET name = 'Da outra' WHERE id = $1`, [other.clientId]));
    await until(async () => (await hub.signal(other.orgId)).token !== otherStart.token);
    const otherBefore = await hub.signal(other.orgId);
    expect(await hub.signal(t.orgId)).toEqual(first);
    await inTenant(app, t.orgId, t.ownerUserId, () => app.query(`UPDATE "Client" SET name = 'Outro nome' WHERE id = $1`, [t.clientId]));
    await until(async () => (await hub.signal(t.orgId)).token !== first.token);
    expect((await hub.signal(other.orgId)).token).toBe(otherBefore.token);
    // Revertida: o sinal não mexe.
    const after = await hub.signal(t.orgId);
    await app.query("BEGIN");
    await app.query("SELECT app_set_tenant($1, $2)", [t.orgId, t.ownerUserId]);
    await app.query(`UPDATE "Client" SET name = 'Nunca' WHERE id = $1`, [t.clientId]);
    await app.query("ROLLBACK");
    await quiet();
    expect(await hub.signal(t.orgId)).toEqual(after);
  });

  it("a ligação cai: responde «em baixo» (muda a cada minuto) e volta a ligar com outra época", async () => {
    const org = "org-sem-escritas";
    const before = await hub.signal(org);
    expect(before).toMatchObject({ live: true });
    await owner.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'versaostudio-panel-signal'`);
    await until(() => !hub.live);
    const down = await hub.signal(org);
    expect(down.live).toBe(false);
    expect(down.token).toMatch(/^off\.\d+$/);
    await until(() => hub.live, 8_000);
    const back = await hub.signal(org);
    expect(back.live).toBe(true);
    expect(back.token).not.toBe(before.token);
    expect(back.token).toMatch(/\.0$/);
  });
});

describe("a sessão lida sem se prolongar (o sinal não conta como actividade)", () => {
  it("getSession com refresh: false não muda a expiração; sem ele, prolonga-a", async () => {
    process.env.DATABASE_URL = inject("appUrl");
    process.env.REDIS_URL = inject("redisUrl");
    process.env.APP_URL = "http://localhost:3000";
    process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
    const [{ createAuth }, { parseServerEnv }, { BetterAuthGateway }, { hashPassword }, { PrismaClient }, { PrismaPg }] = await Promise.all([
      import("@/infra/auth/auth"), import("@/infra/config/env"), import("@/infra/identity/auth-gateway"),
      import("@/infra/auth/password-hash"), import("@/generated/prisma/client"), import("@prisma/adapter-pg"),
    ]);
    const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: inject("appUrl"), options: "-c TimeZone=UTC" }) });
    try {
      const auth = createAuth(parseServerEnv(process.env), client);
      const userId = id();
      const email = `sinal-${userId.slice(0, 8)}@teste.versaodigital.test`;
      const password = "perguntar não é actividade no Kilamba";
      await owner.query(`INSERT INTO "User" (id, name, email, "emailVerified", "updatedAt") VALUES ($1, 'Sinal', $2, true, now())`, [userId, email]);
      await owner.query(`INSERT INTO "Account" (id, "userId", "accountId", "providerId", password, "updatedAt") VALUES ($1, $2, $2, 'credential', $3, now())`,
        [id(), userId, await hashPassword(password)]);
      const browser = new Browser("10.9.0.38");
      const gw = new BetterAuthGateway(() => auth, browser.absorb);
      expect(await gw.signInWithPassword(email, password, browser.request().headers)).toMatchObject({ status: "signed_in" });

      // A sessão foi prolongada há 2 h (mais do que o intervalo de 1 h): o próximo pedido normal prolonga-a.
      await owner.query(`UPDATE "Session" SET "expiresAt" = now() + interval '6 hours', "updatedAt" = now() - interval '2 hours' WHERE "userId" = $1`, [userId]);
      const expires = async () => (await owner.query<{ h: number }>(
        `SELECT round(extract(epoch FROM "expiresAt" - now()) / 3600)::int AS h FROM "Session" WHERE "userId" = $1`, [userId])).rows[0]!.h;
      expect(await expires()).toBe(6);
      expect(await gw.getSession(browser.request().headers, { refresh: false })).toMatchObject({ userId });
      expect(await expires()).toBe(6);
      expect(await gw.getSession(browser.request().headers)).toMatchObject({ userId });
      expect(await expires()).toBe(8);
    } finally {
      await client.$disconnect();
    }
  });
});
