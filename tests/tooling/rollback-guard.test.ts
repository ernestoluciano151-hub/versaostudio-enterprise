// ADR-025 §2.4 (ajuste do responsável, 20/11): «deploy.sh: avisar e pedir confirmação quando um
// rollback vai para uma versão anterior à migração 008». deploy/lib/rollback-guard.sh corrido pelo
// bash (comportamento) e a posição das chamadas no deploy.sh (antes de construir e antes das migrações).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");
const M007 = "20261121090000_seguranca_st8";
const M008 = "20261122090000_nao_analisado_origem";
const M009 = "20261123090000_partilha_nao_analisado";
const hasBash = spawnSync("bash", ["-c", "true"]).status === 0;
const tmp = mkdtempSync(join(tmpdir(), "rollback-guard-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** Um «clone» com estas migrações. */
function code(migrations: string[]): string {
  const dir = mkdtempSync(join(tmp, "code-"));
  for (const m of migrations) {
    mkdirSync(join(dir, "prisma/migrations", m), { recursive: true });
    writeFileSync(join(dir, "prisma/migrations", m, "migration.sql"), "-- x\n");
  }
  return dir;
}

function run(script: string, o: { input?: string; env?: Record<string, string> } = {}) {
  const r = spawnSync("bash", ["-c", `set -euo pipefail; . "${ROOT}/deploy/lib/rollback-guard.sh"; ${script}`], {
    input: o.input ?? "", encoding: "utf8",
    // Sem terminal por omissão (o dos testes nunca é lido).
    env: { PATH: process.env.PATH ?? "", ROLLBACK_TTY: join(tmp, "sem-terminal"), ...o.env } as unknown as NodeJS.ProcessEnv,
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

const applied = [M007, M008, M009].join("\n");

describe.skipIf(!hasBash)("rollback-guard.sh: que regras se perdem", () => {
  it("deploy normal (o código conhece todas): nada", () => {
    expect(run(`rollback_lost_rules "${code([M007, M008, M009])}"`, { input: applied }).out).toBe("");
  });

  it("rollback para antes da 008: perde a 008 e a 009, com a regra de cada uma", () => {
    const r = run(`rollback_lost_rules "${code([M007])}"`, { input: applied });
    expect(r.out.trim().split("\n").map((l) => l.split("|")[0])).toEqual([M008, M009]);
    expect(r.out).toContain("ADR-024");
    expect(r.out).toContain("ADR-025");
  });

  it("rollback para entre a 008 e a 009: perde só a 009", () => {
    expect(run(`rollback_lost_rules "${code([M007, M008])}"`, { input: applied }).out.trim().split("|")[0]).toBe(M009);
  });

  it("uma migração protegida que a base ainda não tem não conta (primeiro deploy, base antiga)", () => {
    expect(run(`rollback_lost_rules "${code([M007])}"`, { input: M007 }).out).toBe("");
    expect(run(`rollback_lost_rules "${code([])}"`, { input: "" }).out).toBe("");
  });

  it("as migrações protegidas existem no repositório (a lista não aponta para nomes errados)", () => {
    const repo = new Set(readdirSync(join(ROOT, "prisma/migrations")));
    const listed = run(`printf '%s\\n' "$ROLLBACK_PROTECTED_MIGRATIONS" | cut -d'|' -f1`).out.trim().split("\n");
    expect(listed).toEqual([M008, M009]);
    for (const m of listed) expect(repo.has(m), m).toBe(true);
  });
});

describe.skipIf(!hasBash)("rollback-guard.sh: confirmação", () => {
  const lost = `$(rollback_lost_rules "${code([M007])}" <<< "${applied}")`;

  it("sem terminal e sem CONFIRMAR_ROLLBACK: recusa, avisa as regras e diz como confirmar", () => {
    const r = run(`rollback_confirm "${lost}"`);
    expect(r.status).toBe(1);
    expect(r.err).toContain("AVISO: esta versão é anterior a migrações que protegem regras de segurança");
    expect(r.err).toContain("ADR-024: um ficheiro «não analisado» enviado por um cliente");
    expect(r.err).toContain(`repetir com CONFIRMAR_ROLLBACK=${M008}`);
  });

  it("CONFIRMAR_ROLLBACK com a migração mais antiga perdida: confirma; outro valor: recusa", () => {
    expect(run(`rollback_confirm "${lost}"`, { env: { CONFIRMAR_ROLLBACK: M008 } }).status).toBe(0);
    expect(run(`rollback_confirm "${lost}"`, { env: { CONFIRMAR_ROLLBACK: M009 } }).status).toBe(1);
    expect(run(`rollback_confirm "${lost}"`, { env: { CONFIRMAR_ROLLBACK: "sim" } }).status).toBe(1);
  });

  it("no terminal: escrever o nome da migração confirma; outra resposta recusa", () => {
    const tty = join(tmp, "terminal");
    writeFileSync(tty, `${M008}\n`);
    expect(run(`rollback_confirm "${lost}"`, { env: { ROLLBACK_TTY: tty } }).status).toBe(0);
    writeFileSync(tty, "sim\n");
    const r = run(`rollback_confirm "${lost}"`, { env: { ROLLBACK_TTY: tty } });
    expect(r.status).toBe(1);
    expect(r.err).toContain(`Para confirmar, escreva ${M008}`);
  });
});

describe("deploy.sh: a guarda do rollback está no sítio certo", () => {
  const lines = readFileSync(join(ROOT, "deploy/deploy.sh"), "utf8").split("\n");
  const at = (re: RegExp) => lines.findIndex((l) => re.test(l) && !l.trimStart().startsWith("#"));
  const all = (re: RegExp) => lines.flatMap((l, i) => (re.test(l) && !l.trimStart().startsWith("#") ? [i] : []));

  it("lê a biblioteca antes do git checkout (o código anterior não a tem)", () => {
    const lib = at(/\. "\$APP_DIR\/deploy\/lib\/rollback-guard\.sh"/);
    expect(lib).toBeGreaterThan(0);
    expect(lib).toBeLessThan(at(/git checkout --quiet --detach "\$SHA"/));
  });

  it("verifica depois do checkout e antes de construir, e outra vez, obrigatória, antes das migrações", () => {
    const checkout = at(/git checkout --quiet --detach "\$SHA"/);
    const calls = all(/check_rollback_rules( \|\||$)/);
    expect(calls).toHaveLength(2);
    const [early = -1, mandatory = -1] = calls;
    expect(early).toBeGreaterThan(checkout);
    expect(early).toBeLessThan(at(/docker build --target runtime/));
    expect(lines[early]).toMatch(/check_rollback_rules \|\| true$/);
    const db = at(/compose up -d --wait postgres redis/);
    expect(mandatory).toBeGreaterThan(db);
    expect(mandatory).toBeLessThan(at(/"\$APP_DIR\/deploy\/backup\.sh" pre-deploy/));
    expect(mandatory).toBeLessThan(at(/compose --profile tools run --rm -T migrate/));
    expect(lines[mandatory]).toMatch(/check_rollback_rules \|\| die /);
  });

  it("sem confirmação: o clone volta à versão em funcionamento e o deploy pára", () => {
    const fn = at(/^check_rollback_rules\(\) \{/);
    const body = lines.slice(fn, lines.indexOf("}", fn) + 1).join("\n");
    expect(body).toMatch(/rollback_confirm "\$lost" && return 0\n\s+\[ -z "\$PREV_SHA" \] \|\| git checkout --quiet --detach "\$PREV_SHA"\n\s+die "rollback não confirmado/);
  });

  it("o rollback automático não pede confirmação mas avisa as regras perdidas", () => {
    const auto = at(/log "Rollback para \$PREV_TAG"/);
    const lostAuto = at(/LOST_AUTO="\$\(rollback_lost_rules /);
    expect(lostAuto).toBeGreaterThan(auto);
    expect(lostAuto).toBeLessThan(at(/APP_TAG="\$PREV_TAG" compose up -d --no-deps app/));
    expect(lines.slice(auto, auto + 12).join("\n")).not.toMatch(/rollback_confirm/);
  });
});
