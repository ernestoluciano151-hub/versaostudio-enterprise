// Tarefa horária de limpeza do armazenamento (deploy/storage-cleanup.sh → dist/ops/storage-cleanup.mjs).
// Fase 7 (D1): além dos uploads abandonados, conclui as eliminações definitivas — os ficheiros
// eliminados há mais de 30 dias e os pedidos à mão que ficaram a meio. Os testes de base provam a
// regra (tests/db/library.test.ts); estes prendem a ligação da tarefa a ela.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const ops = read("scripts/ops/storage-cleanup.ts");
const shell = read("deploy/storage-cleanup.sh");

describe("scripts/ops/storage-cleanup.ts", () => {
  it("corre a limpeza dos abandonados e a eliminação definitiva automática, como tarefa de sistema", () => {
    expect(ops).toMatch(/cleanupAbandonedUploads\(/);
    expect(ops).toMatch(/purgeDueFiles\(\{ store: new PrismaPurgeStore\(\(\) => prisma\), storage/);
  });

  it("uma eliminação por concluir (R2 em falha) é aviso (saída 1), não sucesso", () => {
    expect(ops).toMatch(/const purgeFailed = purged\.reduce\(\(a, r\) => a \+ r\.failed, 0\)/);
    expect(ops).toMatch(/process\.exit\(failed \+ purgeFailed > 0 \? 1 : 0\)/);
  });

  it("só imprime ids abreviados e contagens (nunca chaves do R2 nem nomes de ficheiros)", () => {
    for (const line of ops.split("\n").filter((l) => /console\.log|stderr\.write/.test(l))) {
      expect(line).not.toMatch(/storageKey|fileName|R2_FILES_SECRET/);
    }
    expect(ops).toMatch(/organizationId\.slice\(0, 8\)/);
  });
});

describe("deploy/storage-cleanup.sh", () => {
  it("o aviso da saída 1 fala dos dois trabalhos", () => {
    expect(shell).toMatch(/AVISO armazenamento: .*eliminações definitivas/);
  });
});

describe("deploy/monitor.sh", () => {
  it("avisa se a limpeza horária ficar 3 h sem concluir (só com os ficheiros configurados)", () => {
    const monitor = read("deploy/monitor.sh");
    expect(monitor).toMatch(/if grep -qE '\^R2_FILES_BUCKET=\.' "\$BASE\/shared\/app\.env"[\s\S]*last_storage_cleanup[\s\S]*-ge 3 \] && alert "AVISO limpeza do armazenamento/);
  });
});
