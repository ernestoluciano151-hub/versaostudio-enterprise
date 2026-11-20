// Ajuste à fase 8 (20/11): um rollback pelo deploy.sh corre os scripts da base das migrações
// APLICADAS, não os do código anterior (deploy/lib/db-scripts.sh). Antes, voltar a f2b87b3 corria o
// app-privileges.sql dessa versão, que devolvia à app o UPDATE nas colunas da verificação, e parava no
// scanner-login.sh, que não existia. Estes testes correm a biblioteca do deploy em bash, com as
// migrações da base dos testes, e aplicam o script escolhido à base.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect } from "./helpers";

const ROOT = new URL("../../", import.meta.url).pathname;
/** A raiz sem a barra final, como o deploy.sh passa o $APP_DIR. */
const CODE = ROOT.replace(/\/$/, "");
const PHASE8 = "20261121090000_seguranca_st8";
let owner: pg.Client;
let applied: string;
let latest: string;
let tmp: string;
let oldCode: string;

/** Corre uma linha de bash com a biblioteca do deploy carregada. */
function lib(script: string, input = "") {
  const r = spawnSync("bash", ["-c", `set -euo pipefail; . "${ROOT}deploy/lib/db-scripts.sh"; ${script}`], { input, encoding: "utf8" });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

const canUpdate = async (column: string) =>
  (await owner.query(`SELECT has_column_privilege('versaostudio_app', '"FileObject"', $1, 'UPDATE') AS ok`, [column])).rows[0].ok as boolean;

/** Aplica um script à base dentro de uma transacção desfeita no fim (os GRANT são transaccionais). */
async function withScript<T>(file: string, check: () => Promise<T>): Promise<T> {
  await owner.query("BEGIN");
  try {
    await owner.query(readFileSync(file, "utf8"));
    return await check();
  } finally {
    await owner.query("ROLLBACK");
  }
}

beforeAll(async () => {
  owner = await connect("owner");
  applied = (await owner.query(`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY 1`))
    .rows.map((r) => r.migration_name as string).join("\n");
  latest = applied.split("\n").at(-1)!;
  tmp = mkdtempSync(join(tmpdir(), "vs-rollback-"));
  // O código de f2b87b3, tal como o deploy o vê: as migrações até à fase 7 e o app-privileges.sql dela;
  // sem scanner-login.sh.
  oldCode = join(tmp, "old");
  for (const m of readdirSync(`${ROOT}prisma/migrations`).filter((d) => /^\d{14}_/.test(d) && d < PHASE8)) {
    mkdirSync(join(oldCode, "prisma/migrations", m), { recursive: true });
    writeFileSync(join(oldCode, "prisma/migrations", m, "migration.sql"), "");
  }
  mkdirSync(join(oldCode, "deploy/postgres"), { recursive: true });
  cpSync(`${ROOT}tests/db/fixtures/app-privileges-f2b87b3.sql`, join(oldCode, "deploy/postgres/app-privileges.sql"));
});
afterAll(async () => {
  await owner.end();
  rmSync(tmp, { recursive: true, force: true });
});

describe("rollback: scripts da base das migrações aplicadas (ajuste de 20/11)", () => {
  it("a base dos testes tem a migração da fase 8 (a que o código anterior não conhece)", () => {
    expect(applied.split("\n")).toContain(PHASE8);
    expect(latest >= PHASE8).toBe(true);
  });

  it("deploy normal: os scripts do código, e a cópia guardada com a última migração aplicada", () => {
    const saved = join(tmp, "normal/db-scripts");
    mkdirSync(join(tmp, "normal"));
    const dir = lib(`db_scripts_dir "${CODE}" "${saved}"`, applied);
    expect(dir).toMatchObject({ code: 0, out: `${CODE}/deploy/postgres` });
    expect(lib(`db_scripts_save "${dir.out}" "${saved}" "${latest}"`)).toMatchObject({ code: 0 });
    expect(readFileSync(join(saved, "migration"), "utf8")).toBe(`${latest}\n`);
    for (const f of ["app-privileges.sql", "scanner-login.sh"]) {
      expect(readFileSync(join(saved, f), "utf8")).toBe(readFileSync(`${ROOT}deploy/postgres/${f}`, "utf8"));
    }
    // Repetir não deixa pastas temporárias para trás.
    expect(lib(`db_scripts_save "${dir.out}" "${saved}" "${latest}"`)).toMatchObject({ code: 0 });
    expect(readdirSync(join(tmp, "normal"))).toEqual(["db-scripts"]);
  });

  it("rollback para f2b87b3: usa a cópia guardada; a app continua sem UPDATE nas colunas da verificação", async () => {
    const saved = join(tmp, "rollback/db-scripts");
    mkdirSync(join(tmp, "rollback"));
    expect(lib(`db_scripts_save "${ROOT}deploy/postgres" "${saved}" "${latest}"`)).toMatchObject({ code: 0 });

    const dir = lib(`db_scripts_dir "${oldCode}" "${saved}"`, applied);
    expect(dir).toMatchObject({ code: 0, out: saved });

    // O que o rollback fazia antes: o app-privileges.sql de f2b87b3 dá à app UPDATE no resultado da verificação.
    expect(await withScript(join(oldCode, "deploy/postgres/app-privileges.sql"), () => canUpdate("scanStatus"))).toBe(true);
    // Com o escolhido: sem UPDATE nas seis colunas da verificação, e com UPDATE nas outras.
    const after = await withScript(join(dir.out, "app-privileges.sql"), async () => ({
      scan: await Promise.all(["scanStatus", "scanAttempts", "scanStartedAt", "scannedAt", "scanResult", "sha256VerifiedAt"].map(canUpdate)),
      fileName: await canUpdate("fileName"),
    }));
    expect(after).toEqual({ scan: [false, false, false, false, false, false], fileName: true });
    // E o scanner-login.sh, que o código anterior não tem, vem da cópia.
    expect(readFileSync(join(dir.out, "scanner-login.sh"), "utf8")).toBe(readFileSync(`${ROOT}deploy/postgres/scanner-login.sh`, "utf8"));
  });

  it("rollback sem cópia, ou com a cópia de outra migração: recusa (o deploy pára antes de tocar na app)", () => {
    const none = lib(`db_scripts_dir "${oldCode}" "${join(tmp, "nada")}"`, applied);
    expect(none.code).toBe(1);
    expect(none.out).toBe("");
    expect(none.err).toContain(PHASE8);

    const stale = join(tmp, "stale/db-scripts");
    mkdirSync(join(tmp, "stale"));
    expect(lib(`db_scripts_save "${ROOT}deploy/postgres" "${stale}" "20261120090000_biblioteca_st7"`)).toMatchObject({ code: 0 });
    const r = lib(`db_scripts_dir "${oldCode}" "${stale}"`, applied);
    expect(r).toMatchObject({ code: 1, out: "" });
    expect(r.err).toContain(`da migração ${latest}`);
  });

  it("sem migrações aplicadas: recusa", () => {
    expect(lib(`db_scripts_dir "${CODE}" "${join(tmp, "x")}"`, "")).toMatchObject({ code: 1, out: "" });
  });
});
