// Recuperação de uma cópia num servidor novo (deploy/README.md §5), dentro do contentor de teste.
// Regressão da falha encontrada na Etapa 5: os privilégios por omissão do servidor novo
// (deploy/postgres/init/02-app-role.sh) devolviam UPDATE/DELETE ao papel da aplicação nas tabelas
// só de acrescentar, porque o pg_restore só acrescenta GRANTs. deploy/postgres/app-privileges.sql repõe-nos.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

const PRIVILEGES_SQL = readFileSync(fileURLToPath(new URL("../../deploy/postgres/app-privileges.sql", import.meta.url)), "utf8");
const exec = (args: string[], input?: string): string =>
  execFileSync("docker", ["exec", "-i", inject("container"), ...args], { encoding: "utf8", input });
const psql = (db: string, sql: string): string =>
  exec(["psql", "-U", "versaostudio_owner", "-d", db, "-v", "ON_ERROR_STOP=1", "-Atq"], sql);

const ACL_SQL = `SELECT c.relname || '=' || coalesce(c.relacl::text, '') AS acl FROM pg_class c
                 WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'S') ORDER BY c.relname`;
const acls = (db: string): string[] => psql(db, ACL_SQL).split("\n").filter(Boolean);
const canUpdateLedger = (db: string): string =>
  psql(db, `SELECT has_table_privilege('versaostudio_app', '"LedgerEntry"', 'UPDATE')`).trim();

beforeAll(() => {
  // A base de origem fica como em produção depois de um deploy (que corre o mesmo script).
  psql("versaostudio", PRIVILEGES_SQL);
  // Dados próprios, para não depender da ordem dos ficheiros de teste.
  psql("versaostudio", `INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ('org-restore', 'Restauro', 'org-restore', now());
    INSERT INTO "LedgerEntry" (id, "organizationId", "entryType", direction, "amountMinor", description)
      VALUES ('le-restore', 'org-restore', 'PAYMENT_RECEIVED', 'CREDIT', 9223372036854775807, 'Pagamento — Huíla');`);
  exec(["pg_dump", "-U", "versaostudio_owner", "-d", "versaostudio", "-Fc", "-f", "/tmp/restore-test.dump"]);
  // Destino como um servidor novo: base vazia com os privilégios por omissão do 02-app-role.sh.
  psql("postgres", "DROP DATABASE IF EXISTS rt; CREATE DATABASE rt;");
  psql("rt", `GRANT USAGE ON SCHEMA public TO versaostudio_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE versaostudio_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO versaostudio_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE versaostudio_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO versaostudio_app;`);
  exec(["pg_restore", "-U", "versaostudio_owner", "-d", "rt", "--no-owner", "--exit-on-error", "/tmp/restore-test.dump"]);
});
afterAll(() => {
  psql("postgres", "DROP DATABASE IF EXISTS rt;");
  exec(["rm", "-f", "/tmp/restore-test.dump"]);
});

describe("recuperação de uma cópia num servidor novo", () => {
  it("só com pg_restore, o livro-razão ficaria com UPDATE para a aplicação (a falha encontrada)", () => {
    expect(canUpdateLedger("versaostudio")).toBe("f");
    expect(canUpdateLedger("rt")).toBe("t");
  });

  it("com deploy/postgres/app-privileges.sql, os privilégios ficam iguais aos da origem em todas as tabelas", () => {
    psql("rt", PRIVILEGES_SQL);
    expect(canUpdateLedger("rt")).toBe("f");
    expect(acls("rt")).toEqual(acls("versaostudio"));
  });

  it("o script é idempotente", () => {
    const before = acls("rt");
    psql("rt", PRIVILEGES_SQL);
    expect(acls("rt")).toEqual(before);
  });

  it("os dados e os invariantes vêm com a cópia", async () => {
    const counts = (db: string) => psql(db, `SELECT (SELECT count(*) FROM "LedgerEntry") || '/' || (SELECT count(*) FROM "Booking") || '/' || (SELECT count(*) FROM "BookingResource")`).trim();
    expect(counts("rt")).toBe(counts("versaostudio"));
    expect(psql("rt", `SELECT "amountMinor" || ' ' || description FROM "LedgerEntry" WHERE id = 'le-restore'`).trim()).toBe("9223372036854775807 Pagamento — Huíla");
    const url = inject("ownerUrl").replace(/\/versaostudio$/, "/rt");
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      const err = await c.query('UPDATE "LedgerEntry" SET description = description').then(() => null, (e: Error) => e.message);
      expect(err).toMatch(/só de acrescentar/);
      const x = await c.query("SELECT count(*) AS n FROM pg_constraint WHERE contype = 'x'");
      expect(Number(x.rows[0].n)).toBe(1);
    } finally {
      await c.end();
    }
  });
});
