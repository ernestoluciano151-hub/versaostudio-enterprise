// Espera por uma transacção (src/infra/db/prisma.ts e tenant.ts). O Prisma dá, por omissão, 2 s para abrir a
// transacção (ir buscar uma ligação ao pool e fazer BEGIN). Numa máquina lenta esse limite esgota-se sem que a
// base esteja em baixo, e a página responde 500 («Unable to start a transaction in the given time», P2028): foi o
// que aconteceu nos testes no browser do CI a 02/12/2026. Aqui os dois atrasos são provocados de propósito, ambos
// acima de 2 s e abaixo do limite da aplicação: uma ligação nova que demora a abrir e um pool todo ocupado.
import { randomBytes } from "node:crypto";
import net from "node:net";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { connect, id, seedTenant, type Tenant } from "./helpers";

// Acima dos 2 s por omissão do Prisma, com folga para o relógio; abaixo do limite fixado em prisma.ts.
const DELAY_MS = 2_600;
// O pool do `pg` tem 10 ligações por omissão (não é alterado em prisma.ts).
const POOL_SIZE = 10;

let app: pg.Client;
let T: Tenant;
let proxy: net.Server;
let slowConnections = false;
let tenant: typeof import("@/infra/db/tenant");

/** Um intermediário TCP até ao Postgres dos testes: com `slowConnections`, cada ligação nova fica parada antes de passar. */
async function startProxy(target: URL): Promise<number> {
  proxy = net.createServer((client) => {
    const upstream = net.connect(Number(target.port), target.hostname);
    const close = () => { client.destroy(); upstream.destroy(); };
    client.on("error", close);
    upstream.on("error", close);
    client.on("close", close);
    upstream.on("close", close);
    setTimeout(() => { client.pipe(upstream); upstream.pipe(client); }, slowConnections ? DELAY_MS : 0);
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  return (proxy.address() as net.AddressInfo).port;
}

beforeAll(async () => {
  const target = new URL(inject("appUrl"));
  const viaProxy = new URL(target.href);
  viaProxy.hostname = "127.0.0.1";
  viaProxy.port = String(await startProxy(target));
  process.env.DATABASE_URL = viaProxy.href;
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  T = await seedTenant(app, `tw-${id().slice(0, 6)}`);
  tenant = await import("@/infra/db/tenant");
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  await app.end();
  await new Promise((resolve) => proxy.close(resolve));
});

const context = () => ({ organizationId: T.orgId, userId: T.ownerUserId });
const countClients = () =>
  tenant.withTenant(context(), (tx) => tx.client.count({ where: { organizationId: T.orgId } }));

describe("espera por uma transacção", () => {
  it("uma ligação nova que demora mais de 2 s a abrir não deita a leitura abaixo", async () => {
    // O pool ainda está vazio: esta é a primeira transacção do processo e tem de abrir a ligação.
    slowConnections = true;
    try {
      expect(await countClients()).toBe(1);
    } finally {
      slowConnections = false;
    }
  });

  it("com o pool todo ocupado durante mais de 2 s, a transacção seguinte espera pela vez", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let holding = 0;
    let allHolding = () => {};
    const full = new Promise<void>((resolve) => { allHolding = resolve; });
    const holders = Array.from({ length: POOL_SIZE }, () =>
      tenant.withTenant(context(), async () => {
        holding += 1;
        if (holding === POOL_SIZE) allHolding();
        await gate;
      }));
    await full;
    const timer = setTimeout(release, DELAY_MS);
    try {
      expect(await countClients()).toBe(1);
    } finally {
      clearTimeout(timer);
      release();
      await Promise.all(holders);
    }
  });
});
