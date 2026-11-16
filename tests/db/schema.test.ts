// Estrutura da base depois de `prisma migrate deploy` do zero, lida do catálogo do Postgres.
// Verifica regras que valem para TODAS as tabelas, para que uma tabela nova que as esqueça falhe aqui.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { connect } from "./helpers";

let owner: pg.Client;
beforeAll(async () => {
  owner = await connect("owner");
});
afterAll(async () => {
  await owner.end();
});

async function rows<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await owner.query<T>(sql, params)).rows;
}

const unquote = (name: string): string => name.replaceAll('"', "");

// Tabelas sem organizationId NOT NULL, de propósito (ADR-012 §3).
const GLOBAL_TABLES = [
  "Account", // identidade (Better Auth): um utilizador pode pertencer a várias organizações
  "AuditLog", // eventos de sistema podem não ter organização
  "AuthEvent",
  "DomainEvent",
  "IdempotencyRecord", // formulários públicos antes de haver organização no contexto
  "Organization",
  "PaymentProviderEvent", // chega do provedor antes de se saber a organização
  "Session",
  "TwoFactor",
  "User",
  "Verification",
].sort();

const APPEND_ONLY = ["AuditLog", "AuthEvent", "FileAccessLog", "LedgerEntry"];

describe("migrações", () => {
  it("aplicam-se do zero numa base vazia", async () => {
    expect(inject("migrateOutput")).toMatch(/All migrations have been successfully applied|applied/);
    const applied = await rows<{ migration_name: string }>(
      "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL",
    );
    expect(applied.map((r) => r.migration_name)).toEqual([expect.stringMatching(/_inicial$/)]);
  });

  it("criam as 61 tabelas do modelo", async () => {
    const tables = await rows<{ n: string }>(
      "SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'",
    );
    expect(Number(tables[0]?.n)).toBe(61);
  });
});

describe("tipos", () => {
  it("todas as datas com hora são timestamptz (nenhuma timestamp sem fuso)", async () => {
    const naive = await rows<{ c: string }>(
      "SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND data_type = 'timestamp without time zone'",
    );
    expect(naive).toEqual([]);
    const tz = await rows<{ n: string }>(
      "SELECT count(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND data_type = 'timestamp with time zone'",
    );
    expect(Number(tz[0]?.n)).toBeGreaterThan(100);
  });

  it("nenhuma coluna de vírgula flutuante ou decimal", async () => {
    const floats = await rows<{ c: string }>(
      "SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND data_type IN ('real', 'double precision', 'numeric')",
    );
    expect(floats).toEqual([]);
  });

  it("todo o dinheiro (*Minor) é bigint e tem CHECK ≥ 0", async () => {
    const money = await rows<{ t: string; c: string; data_type: string; has_check: boolean }>(`
      SELECT col.table_name AS t, col.column_name AS c, col.data_type,
             EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = col.table_name || '_' || col.column_name || '_nonnegative') AS has_check
      FROM information_schema.columns col
      WHERE col.table_schema = 'public' AND col.column_name LIKE '%Minor'`);
    expect(money.length).toBeGreaterThanOrEqual(30);
    expect(money.filter((m) => m.data_type !== "bigint")).toEqual([]);
    expect(money.filter((m) => !m.has_check)).toEqual([]);
  });

  it("toda a coluna de moeda tem CHECK ISO-4217", async () => {
    const currency = await rows<{ t: string; c: string; has_check: boolean }>(`
      SELECT col.table_name AS t, col.column_name AS c,
             EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = col.table_name || '_' || col.column_name || '_iso4217') AS has_check
      FROM information_schema.columns col
      WHERE col.table_schema = 'public' AND col.column_name IN ('currency', 'baseCurrency')`);
    expect(currency.length).toBe(14); // Organization.baseCurrency + 13 tabelas com montantes
    expect(currency.filter((c) => !c.has_check)).toEqual([]);
  });
});

describe("isolamento entre organizações (estrutura)", () => {
  it("todas as tabelas de negócio têm organizationId NOT NULL; as excepções são só as globais", async () => {
    const without = await rows<{ t: string }>(`
      SELECT t.table_name AS t FROM information_schema.tables t
      WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND t.table_name <> '_prisma_migrations'
        AND NOT EXISTS (SELECT 1 FROM information_schema.columns c
                        WHERE c.table_schema = 'public' AND c.table_name = t.table_name
                          AND c.column_name = 'organizationId' AND c.is_nullable = 'NO')
      ORDER BY 1`);
    expect(without.map((r) => r.t)).toEqual(GLOBAL_TABLES);
  });

  it("toda a chave estrangeira entre tabelas de negócio inclui organizationId", async () => {
    const fks = await rows<{ name: string; child: string; parent: string; cols: string[] }>(`
      SELECT c.conname AS name, c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent,
             array(SELECT a.attname::text FROM unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k) AS cols
      FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`);
    const scoped = new Set(
      (await rows<{ t: string }>(
        "SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organizationId'",
      )).map((r) => r.t),
    );
    const crossTenantCapable = fks.filter((fk) => {
      const child = unquote(fk.child);
      const parent = unquote(fk.parent);
      if (parent === "Organization" || parent === "User") return false;
      if (!scoped.has(child) || !scoped.has(parent)) return false;
      if (GLOBAL_TABLES.includes(child)) return false; // organizationId opcional: sem garantia possível
      return !fk.cols.includes("organizationId");
    });
    expect(crossTenantCapable.map((fk) => fk.name)).toEqual([]);
    expect(fks.filter((fk) => fk.cols.includes("organizationId") && fk.cols.length === 2).length).toBeGreaterThanOrEqual(60);
  });
});

describe("reservas", () => {
  it("existe a constraint de exclusão de sobreposição em BookingResource", async () => {
    const x = await rows<{ conname: string; def: string }>(
      `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE contype = 'x' AND conrelid = '"BookingResource"'::regclass`,
    );
    expect(x).toHaveLength(1);
    expect(x[0]?.def).toContain("tstzrange");
    expect(x[0]?.def).toContain("'[)'");
  });
});

describe("papel da aplicação", () => {
  it("não cria tabelas no esquema", async () => {
    const r = await rows<{ can: boolean }>("SELECT has_schema_privilege('versaostudio_app', 'public', 'CREATE') AS can");
    expect(r[0]?.can).toBe(false);
  });

  it("lê e escreve nas tabelas normais", async () => {
    const r = await rows<{ p: string }>(`SELECT string_agg(p, ',' ORDER BY p) AS p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
                                          WHERE has_table_privilege('versaostudio_app', '"Booking"', p)`);
    expect(r[0]?.p).toBe("DELETE,INSERT,SELECT,UPDATE");
  });

  it.each(APPEND_ONLY)("%s: só SELECT e INSERT; trigger contra UPDATE, DELETE e TRUNCATE", async (table) => {
    const r = await rows<{ p: string }>(
      `SELECT string_agg(p, ',' ORDER BY p) AS p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p
       WHERE has_table_privilege('versaostudio_app', $1, p)`,
      [`"${table}"`],
    );
    expect(r[0]?.p).toBe("INSERT,SELECT");
    const triggers = await rows<{ tgname: string }>(
      "SELECT tgname FROM pg_trigger WHERE tgrelid = $1::regclass AND NOT tgisinternal ORDER BY 1",
      [`"${table}"`],
    );
    expect(triggers.map((t) => t.tgname)).toEqual([`${table}_append_only_row`, `${table}_append_only_truncate`]);
  });
});
