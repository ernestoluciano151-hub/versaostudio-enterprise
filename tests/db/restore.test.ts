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

// Privilégios de tabelas, sequências e funções do projecto (as das extensões ficam de fora).
const ACL_SQL = `SELECT c.relname || '=' || coalesce(c.relacl::text, '') AS acl FROM pg_class c
                 WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'S')
                 UNION ALL
                 SELECT p.oid::regprocedure::text || '=' || coalesce(p.proacl::text, '') FROM pg_proc p
                 WHERE p.pronamespace = 'public'::regnamespace
                   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
                 ORDER BY 1`;
// Segurança que tem de vir com a cópia: RLS e políticas, triggers das regras, constraints.
const SECURITY_SQL = `SELECT 'rls=' || string_agg(relname || ':' || relrowsecurity || relforcerowsecurity, ',' ORDER BY relname)
                        FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
                      UNION ALL SELECT 'policies=' || string_agg(tablename || '.' || policyname || ':' || cmd || ':' || array_to_string(roles, '|') || ':' || coalesce(qual, '') || ':' || coalesce(with_check, ''), ',' ORDER BY tablename, policyname)
                        FROM pg_policies WHERE schemaname = 'public'
                      UNION ALL SELECT 'triggers=' || string_agg(tgrelid::regclass || '.' || tgname || ':' || tgdeferrable || tginitdeferred, ',' ORDER BY tgrelid::regclass::text, tgname)
                        FROM pg_trigger WHERE NOT tgisinternal
                      UNION ALL SELECT 'constraints=' || count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace`;
const security = (db: string): string[] => psql(db, SECURITY_SQL).split("\n").filter(Boolean);
const acls = (db: string): string[] => psql(db, ACL_SQL).split("\n").filter(Boolean);
const canUpdateLedger = (db: string): string =>
  psql(db, `SELECT has_table_privilege('versaostudio_app', '"LedgerEntry"', 'UPDATE')`).trim();

beforeAll(() => {
  // A base de origem fica como em produção depois de um deploy (que corre o mesmo script).
  psql("versaostudio", PRIVILEGES_SQL);
  // Dados próprios, para não depender da ordem dos ficheiros de teste.
  // A organização nasce com o seu OWNER na mesma transacção (ADR-013 §3).
  psql("versaostudio", `BEGIN;
    INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('user-restore', 'Dona', 'dona-restore@exemplo.ao', now());
    INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ('org-restore', 'Restauro', 'org-restore', now());
    INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ('m-restore', 'org-restore', 'user-restore', 'OWNER', now());
    INSERT INTO "LedgerEntry" (id, "organizationId", "entryType", direction, "amountMinor", description)
      VALUES ('le-restore', 'org-restore', 'PAYMENT_RECEIVED', 'CREDIT', 9223372036854775807, 'Pagamento — Huíla');
    INSERT INTO "Client" (id, "organizationId", name, email, "updatedAt") VALUES ('cl-restore', 'org-restore', 'Cliente', 'cliente-restore@exemplo.ao', now());
    INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, "updatedAt")
      VALUES ('pr-restore', 'org-restore', 'cl-restore', 'P-RESTORE', 'Projecto', 'AUDIOVISUAL_PRODUCTION', now());
    INSERT INTO "FileObject" (id, "organizationId", "projectId", "clientId", bucket, "storageKey", "fileName", "mimeType", "sizeBytes",
                              status, "checksumSha256", etag, "completedAt", "uploadedById")
      VALUES ('file-restore', 'org-restore', 'pr-restore', 'cl-restore', 'versaostudio-app', 'org/org-restore/files/file-restore',
              'master.mov', 'video/quicktime', 5000000000, 'COMPLETED', repeat('a', 64), '9e107d9d372bb6826bd81d3542a419d6-597', now(), 'user-restore');
    COMMIT;`);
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
      // Regra OWNER restaurada: o único OWNER não se remove.
      const owner = await c.query('DELETE FROM "Membership" WHERE id = $1', ["m-restore"]).then(() => null, (e: Error) => e.message);
      expect(owner).toMatch(/pelo menos um OWNER activo/);
      // Ficheiros (ST-3.1): o registo concluído vem com a cópia e as regras continuam a valer.
      const file = await c.query('SELECT status, "sizeBytes", etag FROM "FileObject" WHERE id = $1', ["file-restore"]);
      expect(file.rows[0]).toEqual({ status: "COMPLETED", sizeBytes: "5000000000", etag: "9e107d9d372bb6826bd81d3542a419d6-597" });
      const reopen = await c.query(`UPDATE "FileObject" SET status = 'UPLOADING' WHERE id = 'file-restore'`).then(() => null, (e: Error) => e.message);
      expect(reopen).toMatch(/transição COMPLETED → UPLOADING recusada/);
      const key = await c.query(`UPDATE "FileObject" SET "projectId" = 'pr-restore', "storageKey" = 'org/outra/files/file-restore' WHERE id = 'file-restore'`).then(() => null, (e: Error) => e.message);
      expect(key).toMatch(/não mudam/);
    } finally {
      await c.end();
    }
  });

  it("RLS, políticas, triggers e constraints vêm iguais com a cópia", () => {
    expect(security("rt")).toEqual(security("versaostudio"));
    expect(security("rt").find((l) => l.startsWith("policies="))?.length ?? 0).toBeGreaterThan(100);
  });

  it("no servidor restaurado a aplicação continua isolada por organização", async () => {
    const url = inject("appUrl").replace(/\/versaostudio$/, "/rt");
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      const noContext = await c.query('SELECT count(*) AS n FROM "LedgerEntry"');
      expect(Number(noContext.rows[0].n)).toBe(0);
      await c.query("BEGIN");
      await c.query("SELECT app_set_tenant('org-restore', 'user-restore')");
      const inContext = await c.query('SELECT id FROM "LedgerEntry"');
      await c.query("COMMIT");
      expect(inContext.rows.map((r: { id: string }) => r.id)).toEqual(["le-restore"]);
    } finally {
      await c.end();
    }
  });
});
