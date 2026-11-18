import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { inject } from "vitest";

export type Role = "owner" | "app";

export async function connect(role: Role): Promise<pg.Client> {
  const client = new pg.Client({
    connectionString: inject(role === "owner" ? "ownerUrl" : "appUrl"),
    options: "-c TimeZone=UTC",
  });
  await client.connect();
  return client;
}

export const id = (): string => randomUUID();

type Value = string | number | boolean | null;

/** INSERT com identificadores entre aspas e valores parametrizados. */
export async function insert(c: pg.Client, table: string, row: Record<string, Value>): Promise<void> {
  const cols = Object.keys(row);
  const sql = `INSERT INTO "${table}" (${cols.map((k) => `"${k}"`).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`;
  await c.query(sql, Object.values(row));
}

/** Corre a operação e devolve o SQLSTATE do erro do Postgres, ou "OK" se passou. */
export async function sqlState(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "OK";
  } catch (error) {
    if (error instanceof pg.DatabaseError && error.code) return error.code;
    throw error;
  }
}

export const SQLSTATE = {
  ok: "OK",
  foreignKey: "23503",
  check: "23514",
  exclusion: "23P01",
  unique: "23505",
  insufficientPrivilege: "42501",
  invalidEnum: "22P02",
  integrity: "23000",
  rls: "42501", // new row violates row-level security policy
} as const;

export interface Tenant {
  orgId: string;
  ownerUserId: string;
  clientId: string;
  resourceId: string;
  projectId: string;
  bookingId: string;
  paymentId: string;
}

/** Utilizador activo (identidade: sem RLS). */
export async function newUser(c: pg.Client, label: string): Promise<string> {
  const userId = id();
  await insert(c, "User", { id: userId, name: `Pessoa ${label}`, email: `${label}-${userId}@exemplo.ao`, updatedAt: new Date().toISOString() });
  return userId;
}

/**
 * Contexto da organização para toda a sessão desta ligação de teste. Em produção o contexto é
 * por transacção (app_set_tenant em src/infra/db/tenant.ts); aqui cada ligação de teste serve uma
 * só organização, o que mantém os testes de constraints legíveis.
 */
export async function setSessionTenant(c: pg.Client, orgId: string | null): Promise<void> {
  await c.query("SELECT set_config('app.organization_id', $1, false)", [orgId ?? ""]);
}

/** Corre `work` numa transacção com o contexto validado pela base (o mesmo caminho da aplicação). */
export async function inTenant<T>(c: pg.Client, orgId: string, userId: string | null, work: () => Promise<T>): Promise<T> {
  await c.query("BEGIN");
  try {
    await c.query("SELECT app_set_tenant($1, $2)", [orgId, userId]);
    const result = await work();
    await c.query("COMMIT");
    return result;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  }
}

/** Ligação da aplicação já no contexto da organização. */
export async function connectTenant(orgId: string): Promise<pg.Client> {
  const c = await connect("app");
  await setSessionTenant(c, orgId);
  return c;
}

/**
 * Uma organização com o mínimo para os testes: OWNER, cliente, recurso, projecto, reserva e
 * pagamento. A organização nasce por app_create_organization, pelo dono do esquema (como o
 * bootstrap: o papel da aplicação não a executa), e o resto entra pelo papel da aplicação no
 * contexto da organização. Deixa `c` nesse contexto.
 */
export async function seedTenant(c: pg.Client, label: string): Promise<Tenant> {
  const now = new Date().toISOString();
  const ownerUserId = await newUser(c, `owner-${label}`);
  const admin = await connect("owner");
  let orgId: string;
  try {
    const created = await admin.query<{ id: string }>("SELECT app_create_organization($1, $2, $3) AS id", [`Org ${label}`, `org-${label}-${ownerUserId.slice(0, 8)}`, ownerUserId]);
    orgId = created.rows[0]!.id;
  } finally {
    await admin.end();
  }
  await setSessionTenant(c, orgId);
  const t: Tenant = { orgId, ownerUserId, clientId: id(), resourceId: id(), projectId: id(), bookingId: id(), paymentId: id() };
  await insert(c, "Client", { id: t.clientId, organizationId: t.orgId, name: `Cliente ${label}`, email: `cliente-${label}@exemplo.ao`, updatedAt: now });
  await insert(c, "Resource", { id: t.resourceId, organizationId: t.orgId, type: "STUDIO", name: `Estúdio ${label}` });
  await insert(c, "Project", { id: t.projectId, organizationId: t.orgId, clientId: t.clientId, code: `P-${label}`, name: `Projecto ${label}`, type: "AUDIOVISUAL_PRODUCTION", updatedAt: now });
  await insert(c, "Booking", { id: t.bookingId, organizationId: t.orgId, clientId: t.clientId, reference: `VD-${label}`, scheduledStart: "2026-03-02T08:00:00+01:00", scheduledEnd: "2026-03-02T18:00:00+01:00", updatedAt: now });
  await insert(c, "Payment", { id: t.paymentId, organizationId: t.orgId, provider: "EMIS", method: "MULTICAIXA_EXPRESS", amountMinor: "150000", updatedAt: now });
  return t;
}

/**
 * Uma base nova no Postgres dos testes, preparada como a produção (init 01 e 02, migrações do zero,
 * privilégios da aplicação), para testes que precisam de uma base vazia ou só deles: o bootstrap
 * (nenhuma organização) e a rotação do segredo (todos os 2FA cifrados com as mesmas chaves).
 */
export async function freshDatabase(): Promise<{ ownerUrl: string; appUrl: string; drop: () => Promise<void> }> {
  const root = new URL("../..", import.meta.url).pathname;
  const name = `vs_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const withDb = (url: string) => {
    const u = new URL(url);
    u.pathname = `/${name}`;
    return u.toString();
  };
  const admin = await connect("owner");
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const ownerUrl = withDb(inject("ownerUrl"));
  const fresh = new pg.Client({ connectionString: ownerUrl });
  await fresh.connect();
  try {
    await fresh.query(readFileSync(`${root}deploy/postgres/init/01-postgres-init.sql`, "utf8").replaceAll("DATABASE versaostudio", `DATABASE ${name}`));
    await fresh.query(`
      GRANT CONNECT ON DATABASE ${name} TO versaostudio_app, versaostudio_owner;
      GRANT USAGE ON SCHEMA public TO versaostudio_app;
      ALTER DEFAULT PRIVILEGES FOR ROLE versaostudio_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO versaostudio_app;
      ALTER DEFAULT PRIVILEGES FOR ROLE versaostudio_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO versaostudio_app;`);
    execFileSync("npx", ["prisma", "migrate", "deploy"], { cwd: root, stdio: "ignore", env: { ...process.env, MIGRATION_DATABASE_URL: ownerUrl } });
    await fresh.query(readFileSync(`${root}deploy/postgres/app-privileges.sql`, "utf8"));
  } finally {
    await fresh.end();
  }
  return {
    ownerUrl,
    appUrl: withDb(inject("appUrl")),
    drop: async () => {
      const c = await connect("owner");
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}
