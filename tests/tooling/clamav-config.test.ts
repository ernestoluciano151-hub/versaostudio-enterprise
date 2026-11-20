// Falha de 20/11 (QUALITY-ASSURANCE.md): o contentor do ClamAV ficou com o clamd.conf de antes do
// ADR-023 depois de dois deploys (bind mount de ficheiro + o clamd só lê a configuração ao arrancar).
// deploy/lib/clamav-config.sh decide quando recriar o contentor; o deploy.sh recria-o; o verify.sh
// prova o que o clamd em funcionamento usa. Aqui: a decisão (bash, com o docker e o `date -d`
// substituídos: o `date -d` do servidor foi provado lá) e a posição das chamadas.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");
const hasTools = ["bash", "sha256sum"].every((t) => spawnSync("bash", ["-c", `command -v ${t}`]).status === 0);
const tmp = mkdtempSync(join(tmpdir(), "clamav-config-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const STARTED = 1_795_174_680; // arranque do contentor (segundos)

/** O clone (deploy/clamav/*) e o que o contentor vê (/etc/clamav/*), com a data de cada ficheiro do clone. */
function setup(o: { clone: Record<string, string>; inside: Record<string, string>; changedAt?: number }) {
  const dir = mkdtempSync(join(tmp, "case-"));
  mkdirSync(join(dir, "clone/deploy/clamav"), { recursive: true });
  mkdirSync(join(dir, "inside"));
  for (const [f, body] of Object.entries(o.clone)) {
    const p = join(dir, "clone/deploy/clamav", f);
    writeFileSync(p, body);
    const t = o.changedAt ?? STARTED - 3600;
    utimesSync(p, t, t);
  }
  for (const [f, body] of Object.entries(o.inside)) writeFileSync(join(dir, "inside", f), body);
  return dir;
}

function stale(dir: string, container: "existe" | "nao-existe" = "existe") {
  const stubs = `
    docker() {
      case "$1" in
        inspect) [ "$4" = "existe" ] && echo "2026-11-20T11:38:00.123456789Z" || return 1 ;;
        exec) [ -f "${dir}/inside/$(basename "$4")" ] && sha256sum "${dir}/inside/$(basename "$4")" ;;
      esac
    }
    date() { if [ "$1" = "-d" ]; then echo ${STARTED}; else command date "$@"; fi; }`;
  const r = spawnSync("bash", ["-c", `set -euo pipefail; ${stubs}; . "${ROOT}/deploy/lib/clamav-config.sh"; clamav_config_stale "${dir}/clone" ${container}`], {
    encoding: "utf8", env: { PATH: process.env.PATH ?? "" } as unknown as NodeJS.ProcessEnv,
  });
  return { status: r.status, out: r.stdout.trim(), err: r.stderr };
}

const NEW = "MaxFileSize 2000M\nMaxScanSize 2000M\n";
const OLD = "MaxFileSize 2000M\nMaxScanSize 4000M\n";
const FRESH = "DatabaseMirror database.clamav.net\n";

describe.skipIf(!hasTools)("clamav-config.sh: quando recriar o contentor do ClamAV", () => {
  it("em dia: o contentor vê o que está no clone, e o clone não mudou depois do arranque", () => {
    expect(stale(setup({ clone: { "clamd.conf": NEW, "freshclam.conf": FRESH }, inside: { "clamd.conf": NEW, "freshclam.conf": FRESH } }))).toMatchObject({ status: 1, out: "" });
  });

  it("o caso de 20/11: o contentor vê o clamd.conf antigo (inode antigo) → recriar", () => {
    const r = stale(setup({ clone: { "clamd.conf": NEW, "freshclam.conf": FRESH }, inside: { "clamd.conf": OLD, "freshclam.conf": FRESH } }));
    expect(r).toMatchObject({ status: 0, out: "clamd.conf" });
  });

  it("só o freshclam.conf diferente → recriar", () => {
    expect(stale(setup({ clone: { "clamd.conf": NEW, "freshclam.conf": FRESH }, inside: { "clamd.conf": NEW, "freshclam.conf": "x\n" } }))).toMatchObject({ status: 0, out: "freshclam.conf" });
  });

  it("o mesmo conteúdo, mas o ficheiro mudou depois do arranque (o clamd leu o anterior) → recriar", () => {
    const dir = setup({ clone: { "clamd.conf": NEW, "freshclam.conf": FRESH }, inside: { "clamd.conf": NEW, "freshclam.conf": FRESH }, changedAt: STARTED + 60 });
    expect(stale(dir)).toMatchObject({ status: 0, out: "clamd.conf" });
  });

  it("o contentor não existe: nada a recriar (o compose up cria-o com a configuração actual)", () => {
    expect(stale(setup({ clone: { "clamd.conf": NEW, "freshclam.conf": FRESH }, inside: {} }), "nao-existe")).toMatchObject({ status: 1, out: "" });
  });

  it("o contentor não consegue ler o ficheiro: recriar (na dúvida, recria)", () => {
    expect(stale(setup({ clone: { "clamd.conf": NEW, "freshclam.conf": FRESH }, inside: {} }))).toMatchObject({ status: 0, out: "clamd.conf" });
  });
});

describe("deploy.sh e verify.sh: a configuração do ClamAV em uso", () => {
  const deploy = readFileSync(join(ROOT, "deploy/deploy.sh"), "utf8").split("\n");
  const at = (re: RegExp) => deploy.findIndex((l) => re.test(l) && !l.trimStart().startsWith("#"));

  it("o deploy.sh lê a biblioteca antes do git checkout", () => {
    const lib = at(/\. "\$APP_DIR\/deploy\/lib\/clamav-config\.sh"/);
    expect(lib).toBeGreaterThan(0);
    expect(lib).toBeLessThan(at(/git checkout --quiet --detach "\$SHA"/));
  });

  it("depois do compose up do clamav: se a configuração em uso não é a do clone, recria; antes do verificador", () => {
    const up = at(/^\s+APP_TAG="\$TAG" compose up -d clamav$/);
    const check = at(/clamav_config_stale "\$APP_DIR" versaostudio-clamav-1/);
    const recreate = at(/compose up -d --force-recreate --wait --wait-timeout \d+ clamav/);
    const scanner = at(/compose up -d --no-deps file-scanner/);
    expect(up).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(up);
    expect(recreate).toBeGreaterThan(check);
    expect(scanner).toBeGreaterThan(recreate);
  });

  it("o verify.sh verifica o que o contentor lê e o efeito no clamd em uso (arquivo acima do limite)", () => {
    const verify = readFileSync(join(ROOT, "deploy/checks/verify.sh"), "utf8");
    expect(verify).toMatch(/clamav_config_stale "\$PWD" versaostudio-clamav-1 \|\| echo em-dia/);
    expect(verify).toMatch(/ok "ClamAV com a configuração do clone \(clamd\.conf, freshclam\.conf\)" "\$CLAMCFG" "em-dia"/);
    expect(verify).toMatch(/clamd-check\.mjs --limits/);
    expect(verify).toMatch(/ok "clamd em uso: arquivo acima do limite → não analisado" "\$LIMITS_RC" "0"/);
  });

  it("a lista de ficheiros cobre todos os bind mounts de ficheiro do clamav no compose", () => {
    const compose = readFileSync(join(ROOT, "docker-compose.yml"), "utf8");
    const mounted = [...compose.matchAll(/\.\/deploy\/clamav\/([\w.]+):\/etc\/clamav\/\1:ro/g)].map((m) => m[1]).sort();
    const listed = /CLAMAV_CONFIG_FILES="([^"]+)"/.exec(readFileSync(join(ROOT, "deploy/lib/clamav-config.sh"), "utf8"))?.[1]?.split(" ").sort();
    expect(mounted.length).toBeGreaterThan(0);
    expect(listed).toEqual(mounted);
  });
});
