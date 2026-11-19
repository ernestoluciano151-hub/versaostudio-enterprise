// Regras de domínio da fase 4 do armazenamento: política, tamanhos, estado das quotas e
// reconciliação (ST-4.1 a ST-4.4). Sem base nem rede.
import { describe, expect, it } from "vitest";
import { MAX_EXAMPLES, hasDivergence, reconcile, type ReconcileFile } from "@/domain/storage/reconcile";
import {
  ALLOWED_EXTENSIONS, DEFAULT_STORAGE_POLICY, accountAlert, formatBytes, gigabytesInput, mebibytesInput, parseGigabytes, parseMebibytes, policyDiff, policyProblems, quotaStatus,
  type AllowedExtension, type StoragePolicyValues,
} from "@/domain/storage/storage-policy";

const GB = 1_000_000_000n;
const MiB = 1024n * 1024n;

describe("política por omissão (ST-0.4)", () => {
  it("5 GB por ficheiro, 20 GB por projecto, sem limite por cliente e organização, aviso aos 8 GB, 15 tipos", () => {
    expect(DEFAULT_STORAGE_POLICY).toEqual({
      maxFileBytes: 5n * GB, projectQuotaBytes: 20n * GB, clientQuotaBytes: null, organizationQuotaBytes: null, alertBytes: 8n * GB,
      allowedExtensions: ALLOWED_EXTENSIONS, partSizeBytes: 8n * MiB, multipartThresholdBytes: 32n * MiB,
    });
    expect(ALLOWED_EXTENSIONS).toHaveLength(15);
    expect(policyProblems(DEFAULT_STORAGE_POLICY)).toEqual({});
  });

  it("recusa o que a base também recusa, com a razão por campo", () => {
    const bad: StoragePolicyValues = {
      ...DEFAULT_STORAGE_POLICY, maxFileBytes: 5n * GB + 1n, projectQuotaBytes: 0n, alertBytes: 0n, partSizeBytes: 4n * MiB,
      multipartThresholdBytes: 6n * GB, allowedExtensions: ["exe" as AllowedExtension],
    };
    expect(Object.keys(policyProblems(bad)).sort()).toEqual(["alertBytes", "allowedExtensions", "maxFileBytes", "multipartThresholdBytes", "partSizeBytes", "projectQuotaBytes"]);
    expect(policyProblems({ ...DEFAULT_STORAGE_POLICY, allowedExtensions: [] }).allowedExtensions).toMatch(/pelo menos um/);
  });

  it("a auditoria guarda só o que mudou, com os valores em texto", () => {
    const after = { ...DEFAULT_STORAGE_POLICY, projectQuotaBytes: 30n * GB, allowedExtensions: ["mp4", "mov"] as AllowedExtension[] };
    expect(policyDiff(DEFAULT_STORAGE_POLICY, after)).toEqual({
      before: { projectQuotaBytes: "20000000000", allowedExtensions: [...ALLOWED_EXTENSIONS] },
      after: { projectQuotaBytes: "30000000000", allowedExtensions: ["mp4", "mov"] },
    });
    expect(policyDiff(DEFAULT_STORAGE_POLICY, DEFAULT_STORAGE_POLICY)).toEqual({ before: {}, after: {} });
  });
});

describe("tamanhos", () => {
  it.each([
    ["20", 20n * GB], ["0,5", 500_000_000n], ["2.25", 2_250_000_000n], [" 8 ", 8n * GB], ["", null],
    ["-1", "invalid"], ["1,2345", "invalid"], ["abc", "invalid"], ["1e9", "invalid"],
  ] as const)("GB «%s» → %s", (input, expected) => {
    expect(parseGigabytes(input)).toBe(expected);
  });

  it.each([[20n * GB, "20"], [500_000_000n, "0,5"], [2_250_000_000n, "2,25"], [8_001_000_000n, "8,001"], [null, ""]] as const)(
    "o campo mostra %s bytes como «%s» e volta ao mesmo valor",
    (bytes, text) => {
      expect(gigabytesInput(bytes)).toBe(text);
      expect(parseGigabytes(text)).toBe(bytes);
    },
  );

  it("o campo de MiB volta ao mesmo valor", () => {
    expect(mebibytesInput(8n * MiB)).toBe("8");
    expect(parseMebibytes(mebibytesInput(64n * MiB))).toBe(64n * MiB);
  });

  it("MiB inteiros", () => {
    expect(parseMebibytes("8")).toBe(8n * MiB);
    expect(parseMebibytes("8.5")).toBe("invalid");
  });

  it.each([
    [0n, "0 B"], [999n, "999 B"], [1_500n, "1,5 KB"], [820_000_000n, "820 MB"], [1_500_000_000n, "1,5 GB"], [20n * GB, "20 GB"], [1_050n * GB, "1,1 TB"],
  ] as const)("%s bytes → «%s»", (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});

describe("estado da quota", () => {
  it("conta o usado e o reservado", () => {
    expect(quotaStatus(10n * GB, 2n * GB, 20n * GB)).toEqual({ occupiedBytes: 12n * GB, quotaBytes: 20n * GB, percent: 60, level: "ok" });
  });
  it("atenção a partir de 80 %; cheia a partir de 100 %", () => {
    expect(quotaStatus(16n * GB, 0n, 20n * GB).level).toBe("attention");
    expect(quotaStatus(20n * GB, 0n, 20n * GB).level).toBe("full");
    expect(quotaStatus(21n * GB, 0n, 20n * GB)).toMatchObject({ percent: 105, level: "full" });
  });
  it("sem limite: sem percentagem, nunca cheia", () => {
    expect(quotaStatus(999n * GB, 0n, null)).toEqual({ occupiedBytes: 999n * GB, quotaBytes: null, percent: null, level: "ok" });
  });
  it("o aviso da conta dispara no limite (8 GB) e não antes", () => {
    expect(accountAlert(8n * GB - 1n, 8n * GB)).toBe(false);
    expect(accountAlert(8n * GB, 8n * GB)).toBe(true);
  });
});

describe("reconciliação base ↔ R2 (ST-4.4)", () => {
  const now = new Date("2026-11-19T12:00:00Z");
  const recent = new Date("2026-11-19T10:00:00Z");
  const old = new Date("2026-11-18T10:00:00Z");
  const file = (n: number, over: Partial<ReconcileFile> = {}): ReconcileFile => ({
    id: `f${n}`, storageKey: `org/o/files/f${n}`, status: "COMPLETED", sizeBytes: 100n, uploadedAt: recent, completedAt: recent, purged: false, ...over,
  });

  it("tudo certo: nenhuma divergência", () => {
    const r = reconcile([file(1), file(2, { status: "PENDING" })], [{ key: "org/o/files/f1", sizeBytes: 100n }], 0, now);
    expect(r).toMatchObject({ objectCount: 1, objectBytes: 100n, orphanObjects: 0, missingObjects: 0, sizeMismatches: 0, staleUploads: 0, counterDrift: 0 });
    expect(hasDivergence(r)).toBe(false);
  });

  it("encontra cada tipo de divergência provocada", () => {
    const files = [
      file(1), // certo
      file(2), // sem objecto
      file(3, { sizeBytes: 200n }), // tamanho diferente
      file(4, { status: "ABORTED" }), // cancelado, mas o objecto ficou
      file(5, { purged: true }), // eliminado segundo a base, mas o objecto ficou
      file(6, { status: "UPLOADING", uploadedAt: old }), // abandonado há mais de 24 h
      file(7, { status: "PENDING", uploadedAt: recent }), // em curso: normal
      file(8, { purged: true }), // eliminado e sem objecto: certo
    ];
    const objects = [
      { key: "org/o/files/f1", sizeBytes: 100n }, { key: "org/o/files/f3", sizeBytes: 150n }, { key: "org/o/files/f4", sizeBytes: 100n },
      { key: "org/o/files/f5", sizeBytes: 100n }, { key: "org/o/files/f7", sizeBytes: 100n }, { key: "org/o/files/sem-registo", sizeBytes: 9n },
    ];
    const r = reconcile(files, objects, 2, now);
    expect(r).toMatchObject({ objectCount: 6, objectBytes: 559n, orphanObjects: 3, missingObjects: 1, sizeMismatches: 1, staleUploads: 1, counterDrift: 2 });
    expect(r.examples.missingObjects).toEqual([{ fileId: "f2", key: "org/o/files/f2", expectedBytes: "100" }]);
    expect(r.examples.sizeMismatches).toEqual([{ fileId: "f3", key: "org/o/files/f3", expectedBytes: "200", actualBytes: "150" }]);
    expect(r.examples.orphanObjects.map((e) => e.key)).toEqual(["org/o/files/f4", "org/o/files/f5", "org/o/files/sem-registo"]);
    expect(r.examples.staleUploads).toEqual([{ fileId: "f6", key: "org/o/files/f6" }]);
    expect(hasDivergence(r)).toBe(true);
  });

  it("um ficheiro concluído depois da listagem do R2 não conta como em falta", () => {
    const later = new Date(now.getTime() + 1000);
    expect(reconcile([file(1, { completedAt: later }), file(2, { completedAt: now }), file(3, { completedAt: recent })], [], 0, now)).toMatchObject({ missingObjects: 1 });
  });

  it("os exemplos param em 20 por tipo; as contagens não", () => {
    const objects = Array.from({ length: 30 }, (_, i) => ({ key: `org/o/files/x${i}`, sizeBytes: 1n }));
    const r = reconcile([], objects, 0, now);
    expect(r.orphanObjects).toBe(30);
    expect(r.examples.orphanObjects).toHaveLength(MAX_EXAMPLES);
  });
});
