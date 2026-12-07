// P-25 (05/12): o verify.sh do deploy de 3783330 deu «cache de build até 5 GB» como falha com 5,144 GB de cache,
// dos quais só 3,028 GB eram próprios (2,116 GB partilhados com as imagens guardadas). O deploy.sh cortava com
// «--keep-storage 3GB», que no buildx recente quer dizer o mínimo a guardar, e o verify.sh contava o total.
// deploy/lib/build-cache.sh corrido pelo bash (comportamento) e as duas chamadas (estrutura).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");
const hasBash = spawnSync("bash", ["-c", "true"]).status === 0;

function check(dfOutput: string): string {
  const r = spawnSync("bash", ["-c", `set -euo pipefail; . "${ROOT}/deploy/lib/build-cache.sh"; build_cache_within_5gb`], {
    input: dfOutput,
    encoding: "utf8",
  });
  expect(r.status).toBe(0);
  return r.stdout.trim();
}

const df = (buildCache: string) => `Images|551.4MB (16%)\nContainers|0B (0%)\nLocal Volumes|0B (0%)\nBuild Cache|${buildCache}\n`;

describe.runIf(hasBash)("cache de build no verify.sh (deploy/lib/build-cache.sh)", () => {
  it("o caso de 05/12: 3,028 GB próprios passam", () => {
    expect(check(df("3.028GB"))).toBe("sim");
  });

  it("acima de 5 GB falha, com o limite incluído", () => {
    expect(check(df("5GB"))).toBe("sim");
    expect(check(df("5.001GB"))).toBe("nao");
    expect(check(df("5.144GB"))).toBe("nao");
    expect(check(df("1.2TB"))).toBe("nao");
  });

  it("aceita as outras unidades do Docker e a percentagem entre parênteses", () => {
    expect(check(df("0B"))).toBe("sim");
    expect(check(df("912.4kB"))).toBe("sim");
    expect(check(df("4999MB"))).toBe("sim");
    expect(check(df("5001MB"))).toBe("nao");
    expect(check(df("3.028GB (58%)"))).toBe("sim");
  });

  it("sem a linha da cache, ou com um tamanho que não se percebe, não diz «sim»", () => {
    expect(check("Images|1GB\n")).toBe("sem-dados");
    expect(check(df("n/a"))).toBe("sem-dados");
    expect(check(df("3PB"))).toBe("sem-dados");
  });
});

describe("chamadas no deploy", () => {
  const verify = readFileSync(`${ROOT}/deploy/checks/verify.sh`, "utf8");
  const deploy = readFileSync(`${ROOT}/deploy/deploy.sh`, "utf8");

  it("o verify.sh mede só a cache própria («Reclaimable»), pelo build-cache.sh", () => {
    const line = verify.split("\n").find((l) => l.includes("cache de build própria até 5 GB"));
    expect(line).toBeDefined();
    expect(line).toContain("{{.Reclaimable}}");
    expect(line).toContain("deploy/lib/build-cache.sh");
    expect(line).not.toContain("{{.Size}}");
  });

  it("o deploy.sh corta com um tecto (--max-used-space), não com o mínimo (--keep-storage), e avisa se falhar", () => {
    expect(deploy).toMatch(/docker builder prune -f --max-used-space 3GB/);
    expect(deploy).not.toMatch(/^[^#\n]*builder prune[^\n]*--keep-storage/m);
    expect(deploy).toMatch(/AVISO: o corte da cache de build falhou/);
  });
});
