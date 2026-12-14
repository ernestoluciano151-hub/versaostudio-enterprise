// O sinal da Área do Cliente (ADR-048 §3.5, Etapa 3, migração 031): os avisos da base com só «organização:empresa», o
// contador de cada empresa no ouvinte da aplicação (PanelSignalHub) e o rollback documentado. Duas empresas na mesma
// organização: a escrita de uma nunca mexe no sinal da outra (é por isso que o sinal da organização não serve).
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { RequestContext } from "@/application/identity/ports";
import type { ClientScope, PortalStore } from "@/application/portal/ports";
import type { PanelSignalHub } from "@/infra/realtime/panel-signal";
import { connect, freshDatabase, id, inTenant, insert, newUser, seedTenant, type Tenant } from "./helpers";

const CHANNEL = "client_conversation_change";
const REQ: RequestContext = { headers: new Headers(), ip: "198.51.100.31", userAgent: "vitest" };
const SECRET = "O portão do estúdio abre com 4417";

let owner: pg.Client;
let listener: pg.Client;
let portal: PortalStore;
let A: Tenant;
/** Duas empresas clientes da mesma organização (A) e uma de outra organização (B). */
let s1: ClientScope, s2: ClientScope, sB: ClientScope;
const heard: string[] = [];

async function until(ok: () => boolean | Promise<boolean>, ms = 4_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error("não chegou a tempo");
    await new Promise((r) => setTimeout(r, 25));
  }
}
const quiet = () => new Promise((r) => setTimeout(r, 400));
const key = (s: ClientScope) => `${s.organizationId}:${s.clientId}`;
const countFor = (s: ClientScope) => heard.filter((p) => p === key(s)).length;

async function clientUser(organizationId: string, clientId: string, label: string): Promise<string> {
  const userId = await newUser(owner, label);
  await insert(owner, "ClientUser", { id: id(), organizationId, clientId, userId, isPrimary: true });
  return userId;
}

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");
  listener = await connect("owner");
  listener.on("notification", (m) => { if (m.channel === CHANNEL && m.payload) heard.push(m.payload); });
  await listener.query(`LISTEN ${CHANNEL}`);
  const { PrismaPortalStore } = await import("@/infra/portal/store");
  portal = new PrismaPortalStore();

  A = await seedTenant(owner, `sinal-cli-a-${id().slice(0, 6)}`);
  const B = await seedTenant(owner, `sinal-cli-b-${id().slice(0, 6)}`);
  const client2 = id();
  await insert(owner, "Client", { id: client2, organizationId: A.orgId, name: "Segunda empresa", email: `segunda-${client2.slice(0, 6)}@exemplo.ao`, updatedAt: new Date().toISOString() });
  s1 = { organizationId: A.orgId, clientId: A.clientId, userId: await clientUser(A.orgId, A.clientId, "sinal-c1") };
  s2 = { organizationId: A.orgId, clientId: client2, userId: await clientUser(A.orgId, client2, "sinal-c2") };
  sB = { organizationId: B.orgId, clientId: B.clientId, userId: await clientUser(B.orgId, B.clientId, "sinal-cb") };
});

afterAll(async () => {
  for (const c of [owner, listener]) await c?.end();
});

describe("os avisos da base (migração 031)", () => {
  it("as mensagens e os pedidos, e só eles, avisam depois de criar, mudar e apagar; a aplicação não chama a função", async () => {
    const r = await owner.query<{ t: string; name: string; type: number }>(`
      SELECT c.relname AS t, g.tgname AS name, g.tgtype::int AS type FROM pg_trigger g
        JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_proc p ON p.oid = g.tgfoid
       WHERE p.proname = 'client_conversation_notify' AND NOT g.tgisinternal ORDER BY 1`);
    // tgtype 29: linha a linha (1), depois (sem 2), INSERT (4), DELETE (8) e UPDATE (16).
    expect(r.rows).toEqual([
      { t: "ClientProjectMessage", name: "ClientProjectMessage_client_change", type: 29 },
      { t: "ClientServiceRequest", name: "ClientServiceRequest_client_change", type: 29 },
    ]);
    const fn = await owner.query(`SELECT prosecdef, has_function_privilege('versaostudio_app', oid, 'EXECUTE') AS app,
      has_function_privilege('public', oid, 'EXECUTE') AS pub FROM pg_proc WHERE proname = 'client_conversation_notify'`);
    expect(fn.rows).toEqual([{ prosecdef: false, app: false, pub: false }]);
  });

  it("pela aplicação: um pedido, uma mensagem e a leitura da equipa avisam só com «organização:empresa», nunca com o texto", async () => {
    await quiet();
    heard.length = 0;
    const request = await portal.createServiceRequest(s1, { serviceKey: "drone", description: `Imagens do armazém. ${SECRET}`, desiredBy: null, projectId: null }, REQ);
    expect(request).not.toBeNull();
    // O pedido e a sua mensagem na mesma transacção: o Postgres junta os avisos iguais num só.
    await until(() => countFor(s1) >= 1);
    await quiet();
    expect(heard).toEqual([key(s1)]);

    heard.length = 0;
    const message = await portal.postProjectMessage(s1, null, `Ainda falta a data. ${SECRET}`, REQ);
    expect(message).not.toBeNull();
    await until(() => countFor(s1) >= 1);
    // O titular lê a conversa (readAt): o cliente vê o «Visto» sem recarregar.
    await inTenant(owner, A.orgId, A.ownerUserId, () => owner.query(`UPDATE "ClientProjectMessage" SET "readAt" = now() WHERE id = $1`, [message!.id]));
    await until(() => countFor(s1) >= 2);
    await quiet();
    expect(heard).toEqual([key(s1), key(s1)]);
    expect(heard.join(" ")).not.toContain(SECRET.slice(-4));
  });

  it("a escrita de uma empresa não avisa as outras, nem da mesma organização; uma transacção revertida não avisa", async () => {
    await quiet();
    heard.length = 0;
    await portal.postProjectMessage(s2, null, "Olá, é a segunda empresa.", REQ);
    await until(() => countFor(s2) >= 1);
    await quiet();
    expect(heard).toEqual([key(s2)]);
    expect(countFor(s1)).toBe(0);
    expect(countFor(sB)).toBe(0);

    heard.length = 0;
    await owner.query("BEGIN");
    await owner.query(`UPDATE "ClientServiceRequest" SET "updatedAt" = now() WHERE "clientId" = $1`, [s1.clientId]);
    await owner.query("ROLLBACK");
    await quiet();
    expect(heard).toEqual([]);
  });
});

describe("o ouvinte da aplicação: um contador por empresa", () => {
  let hub: PanelSignalHub;
  beforeAll(async () => {
    const { PanelSignalHub } = await import("@/infra/realtime/panel-signal");
    hub = new PanelSignalHub({ connectionString: inject("appUrl") });
  });
  afterAll(async () => {
    await hub.close();
  });

  it("o sinal da empresa muda com uma mensagem dela; o da outra empresa da mesma organização não", async () => {
    const one = await hub.clientSignal(s1.organizationId, s1.clientId);
    const two = await hub.clientSignal(s2.organizationId, s2.clientId);
    const org = await hub.signal(A.orgId);
    expect(one.live).toBe(true);
    await portal.postProjectMessage(s1, null, "Mais uma pergunta.", REQ);
    await until(async () => (await hub.clientSignal(s1.organizationId, s1.clientId)).token !== one.token);
    // A equipa (sinal da organização) também sabe; a outra empresa não.
    await until(async () => (await hub.signal(A.orgId)).token !== org.token);
    await quiet();
    expect(await hub.clientSignal(s2.organizationId, s2.clientId)).toEqual(two);
  });

  it("um aviso de painel não mexe no sinal das empresas, e o contador da empresa não é o da organização", async () => {
    const one = await hub.clientSignal(s1.organizationId, s1.clientId);
    await owner.query(`UPDATE "Client" SET phone = '923000000' WHERE id = $1`, [s1.clientId]);
    await quiet();
    expect(await hub.clientSignal(s1.organizationId, s1.clientId)).toEqual(one);
    // Avisos mal formados são ignorados (só identificadores «a:b»).
    await owner.query(`SELECT pg_notify('${CHANNEL}', 'sem-dois-pontos'), pg_notify('${CHANNEL}', 'a:b:c'), pg_notify('${CHANNEL}', ' ${s1.organizationId}:${s1.clientId}')`);
    await quiet();
    expect(await hub.clientSignal(s1.organizationId, s1.clientId)).toEqual(one);
  });
});

describe("rollback da base (docs/migrations/031)", () => {
  const down = () => /```sql\n([\s\S]*?)```/.exec(readFileSync("docs/migrations/031-sinal-do-cliente.md", "utf8"))?.[1] ?? "";

  it("o SQL documentado tira a função e os dois avisos numa base descartável, e não toca nos dados", async () => {
    expect(down()).toMatch(/^BEGIN;/);
    const fresh = await freshDatabase();
    const c = new pg.Client({ connectionString: fresh.ownerUrl });
    await c.connect();
    try {
      const count = async (sql: string) => Number((await c.query<{ n: string }>(sql)).rows[0]!.n);
      expect(await count(`SELECT count(*) AS n FROM pg_trigger WHERE tgname LIKE '%\\_client\\_change'`)).toBe(2);
      await c.query(down());
      expect(await count(`SELECT count(*) AS n FROM pg_trigger WHERE tgname LIKE '%\\_client\\_change'`)).toBe(0);
      expect(await count(`SELECT count(*) AS n FROM pg_proc WHERE proname = 'client_conversation_notify'`)).toBe(0);
      expect(await count(`SELECT count(*) AS n FROM "_prisma_migrations" WHERE migration_name = '20261214090000_sinal_do_cliente'`)).toBe(0);
      // Os avisos da equipa (029) continuam.
      expect(await count(`SELECT count(*) AS n FROM pg_trigger WHERE tgname IN ('ClientProjectMessage_panel_change', 'ClientServiceRequest_panel_change')`)).toBe(2);
    } finally {
      await c.end();
      await fresh.drop();
    }
  });
});
