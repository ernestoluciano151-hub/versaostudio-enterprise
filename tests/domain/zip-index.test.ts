// ADR-026 (falha 19): leitura do índice de um ZIP e verificação do que o antivírus não abre por inteiro.
// Em memória, sem clamd: os testes com o clamd real estão em tests/db/scanner.test.ts.
import { describe, expect, it } from "vitest";
import { type InspectionLimits, PRODUCTION_INSPECTION_LIMITS, inspectArchive } from "@/application/storage/archive-inspect";
import { CLAMD_ARCHIVE_LIMITS, NOT_SCANNED_UNOPENED_PREFIX, clientNotScannedNotice, decideScan, notScannedNotice, scanStatusLabel } from "@/domain/storage/scan";
import { ZIP_PROBLEM_TEXT, readZipIndex } from "@/domain/storage/zip-index";
import { buildZip, zip64 } from "../zip-builders";

const KiB = 1024;
const limits: InspectionLimits = { maxFileBytes: 64 * KiB, maxScanBytes: 128 * KiB, maxFiles: 20, maxDepth: 3, tailBytes: 16 * KiB, nestedBufferBytes: 32 * KiB };
const text = (n: number) => Buffer.from("conteudo limpo\n".repeat(Math.ceil(n / 15))).subarray(0, n);

/** O objecto como o verificador o vê: início, fim guardado e uma segunda leitura em blocos pequenos. */
function source(body: Buffer, chunk = 7, opens = { n: 0 }) {
  const tail = body.subarray(Math.max(0, body.length - limits.tailBytes));
  return {
    head: body.subarray(0, 4),
    tail,
    tailStart: body.length - tail.length,
    open: async () => {
      opens.n++;
      return (async function* () { for (let i = 0; i < body.length; i += chunk) yield body.subarray(i, i + chunk); })();
    },
  };
}
const inspect = (body: Buffer, l: InspectionLimits = limits, chunk?: number) => inspectArchive(source(body, chunk), l);

describe("índice do ZIP", () => {
  it("o que não é ZIP passa sem segunda leitura", async () => {
    const opens = { n: 0 };
    for (const body of [Buffer.from("%PDF-1.7 ..."), Buffer.alloc(0), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])]) {
      expect(await inspectArchive(source(body, 7, opens), limits)).toEqual({ ok: true });
    }
    expect(opens.n).toBe(0);
  });

  it("ZIP normal, com várias entradas, deflate e stored, em blocos de qualquer tamanho → ok", async () => {
    const body = buildZip([{ name: "a.txt", data: text(5000) }, { name: "b.bin", data: text(300), method: 0 }, { name: "vazio/", data: Buffer.alloc(0), method: 0 }]);
    for (const chunk of [1, 7, 4096, 1 << 20]) expect(await inspect(body, limits, chunk)).toEqual({ ok: true });
    const index = readZipIndex(body, 0, true, limits);
    expect(index.kind === "zip" && index.entries.map((e) => e.method)).toEqual([8, 0, 0]);
  });

  it.each([
    ["no cabeçalho local", { local64: true }],
    ["no directório central", { cd64: true }],
    ["no fim do directório", { eocd64: true }],
    ["nos três", { local64: true, cd64: true, eocd64: true }],
  ] as const)("marcador ZIP64 %s → zip64", async (_w, variant) => {
    expect(await inspect(buildZip([{ name: "a.txt", data: text(100) }], variant))).toEqual({ ok: false, problem: "zip64" });
  });

  it("cifrado no índice, ou só no cabeçalho local → encrypted; AES (método 99) também", async () => {
    expect(await inspect(buildZip([{ name: "a.txt", data: text(100), flags: 0x0001 }]))).toEqual({ ok: false, problem: "encrypted" });
    expect(await inspect(buildZip([{ name: "a.txt", data: text(100), method: 99 }]))).toEqual({ ok: false, problem: "encrypted" });
    const body = buildZip([{ name: "a.txt", data: text(100) }]);
    body.writeUInt16LE(0x0001, 6); // só o cabeçalho local diz «cifrado»
    expect(await inspect(body)).toEqual({ ok: false, problem: "encrypted" });
  });

  it("compressão que o verificador não lê (bzip2) → unsupported_method", async () => {
    expect(await inspect(buildZip([{ name: "a.txt", data: text(100), method: 12 }]))).toEqual({ ok: false, problem: "unsupported_method" });
  });

  it("ficheiro interno acima do limite: declarado, ou escondido por um tamanho declarado menor", async () => {
    expect(await inspect(buildZip([{ name: "a.bin", data: Buffer.alloc(64 * KiB + 1) }]))).toEqual({ ok: false, problem: "member_too_large" });
    expect(await inspect(buildZip([{ name: "a.bin", data: Buffer.alloc(64 * KiB + 1), declaredSize: 10 }]))).toEqual({ ok: false, problem: "member_too_large" });
  });

  it("tamanho declarado diferente do real (abaixo do limite) → unreadable", async () => {
    expect(await inspect(buildZip([{ name: "a.txt", data: text(500), declaredSize: 499 }]))).toEqual({ ok: false, problem: "unreadable" });
  });

  it("total acima do limite, contando os ZIPs internos → total_too_large", async () => {
    const part = Buffer.alloc(50 * KiB);
    expect(await inspect(buildZip([{ name: "a", data: part }, { name: "b", data: part }, { name: "c", data: part }]))).toEqual({ ok: false, problem: "total_too_large" });
    const inner = buildZip([{ name: "x", data: part }, { name: "y", data: part }]);
    expect(await inspect(buildZip([{ name: "a", data: part }, { name: "in.zip", data: inner }]))).toEqual({ ok: false, problem: "total_too_large" });
  });

  it("ficheiros internos a mais (contando os de dentro) → too_many_entries", async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `f${i}`, data: Buffer.from(`${i}`), method: 0 }));
    expect(await inspect(buildZip(many(21)))).toEqual({ ok: false, problem: "too_many_entries" });
    expect(await inspect(buildZip([...many(10), { name: "in.zip", data: buildZip(many(10)) }]))).toEqual({ ok: false, problem: "too_many_entries" });
  });

  it("ZIP dentro de ZIP: ZIP64 lá dentro → zip64; níveis a mais → too_deep; grande demais → nested_too_large", async () => {
    expect(await inspect(buildZip([{ name: "fotos.txt", data: zip64([{ name: "a", data: text(10) }]) }]))).toEqual({ ok: false, problem: "zip64" });
    let deep = buildZip([{ name: "a.txt", data: text(10) }]);
    for (let i = 0; i < 3; i++) deep = buildZip([{ name: `n${i}.zip`, data: deep }]);
    expect(await inspect(deep)).toEqual({ ok: true }); // 3 níveis dentro do de fora
    expect(await inspect(buildZip([{ name: "n.zip", data: deep }]))).toEqual({ ok: false, problem: "too_deep" });
    const big = buildZip([{ name: "a.bin", data: randomish(33 * KiB), method: 0 }]);
    expect(await inspect(buildZip([{ name: "in.zip", data: big }]))).toEqual({ ok: false, problem: "nested_too_large" });
  });

  it("entradas sobrepostas (zip bomb) → unreadable", async () => {
    const one = buildZip([{ name: "a.txt", data: text(200) }]);
    const cdAt = one.readUInt32LE(one.length - 6);
    const cd = one.subarray(cdAt, one.length - 22);
    const end = Buffer.from(one.subarray(one.length - 22));
    end.writeUInt16LE(2, 8); end.writeUInt16LE(2, 10); end.writeUInt32LE(cd.length * 2, 12);
    expect(await inspect(Buffer.concat([one.subarray(0, cdAt), cd, cd, end]))).toEqual({ ok: false, problem: "unreadable" });
  });

  it("truncado (começa como ZIP, sem índice) ou com dados comprimidos inválidos → unreadable", async () => {
    const whole = buildZip([{ name: "a.txt", data: text(3000) }]);
    expect(await inspect(whole.subarray(0, whole.length - 10))).toEqual({ ok: false, problem: "unreadable" });
    const broken = Buffer.from(whole);
    broken.fill(0xff, 40, 60);
    expect(await inspect(broken)).toEqual({ ok: false, problem: "unreadable" });
  });

  it("bytes à frente (auto-extraível) → os offsets acertam; com ZIP64 → zip64", async () => {
    const prefix = Buffer.alloc(3000, 0x4d);
    expect(await inspect(buildZip([{ name: "a.txt", data: text(800) }], { prefix }))).toEqual({ ok: true });
    expect(await inspect(zip64([{ name: "a.txt", data: text(800) }], prefix))).toEqual({ ok: false, problem: "zip64" });
  });

  it("índice maior que o fim guardado → index_too_large (nunca «ok» por não o ver)", async () => {
    const many = Array.from({ length: 19 }, (_, i) => ({ name: `${"n".repeat(1000)}${i}`, data: Buffer.from("x"), method: 0 }));
    expect(await inspect(buildZip(many))).toEqual({ ok: false, problem: "index_too_large" });
  });

  it("uma falha na segunda leitura sobe (o ficheiro volta à fila), não decide", async () => {
    const body = buildZip([{ name: "a.txt", data: text(3000) }]);
    const failing = { ...source(body), open: async () => (async function* () { yield body.subarray(0, 50); throw Object.assign(new Error("rede"), { code: "ECONNRESET" }); })() };
    await expect(inspectArchive(failing, limits)).rejects.toMatchObject({ code: "ECONNRESET" });
  });

  it("os limites de produção são os do clamd.conf, com folga para o contentor de 256 MiB", () => {
    expect(PRODUCTION_INSPECTION_LIMITS).toMatchObject(CLAMD_ARCHIVE_LIMITS);
    expect(PRODUCTION_INSPECTION_LIMITS.tailBytes + PRODUCTION_INSPECTION_LIMITS.nestedBufferBytes).toBeLessThanOrEqual(64 * 1024 * 1024);
  });
});

describe("decisão e textos (ADR-026)", () => {
  const facts = { sizeBytes: 10n, declaredSha256: "a".repeat(64), computedSha256: "a".repeat(64), bytesRead: 10n, verdict: { kind: "clean" } as const };

  it("«OK» do clamd num arquivo que ele não abre → NOT_SCANNED com o motivo; sem problema → CLEAN", () => {
    expect(decideScan({ ...facts, archive: { ok: false, problem: "zip64" } })).toEqual({
      status: "NOT_SCANNED", result: `${NOT_SCANNED_UNOPENED_PREFIX}: ${ZIP_PROBLEM_TEXT.zip64}`, sha256Verified: true,
    });
    expect(decideScan({ ...facts, archive: { ok: true } })).toMatchObject({ status: "CLEAN" });
    expect(decideScan({ ...facts, archive: null })).toMatchObject({ status: "CLEAN" });
  });

  it("um SHA-256 diferente ganha ao «não analisado»", () => {
    expect(decideScan({ ...facts, computedSha256: "b".repeat(64), archive: { ok: false, problem: "zip64" } })).toMatchObject({ status: "CHECKSUM_MISMATCH" });
  });

  it("todos os motivos cabem no resultado gravado (≤ 200, sem URL) e têm rótulo, aviso e aviso do cliente", () => {
    for (const why of Object.values(ZIP_PROBLEM_TEXT)) {
      const result = `${NOT_SCANNED_UNOPENED_PREFIX}: ${why}`;
      expect(result.length).toBeLessThanOrEqual(200);
      expect(scanStatusLabel("NOT_SCANNED", result)).toBe("Não analisado: arquivo que o antivírus não abre por inteiro");
      expect(notScannedNotice(result).startsWith(`Não analisado pelo antivírus: é um arquivo que o ClamAV não consegue abrir por inteiro (${why}). O SHA-256 foi verificado.`)).toBe(true);
      expect(clientNotScannedNotice(result)).toMatch(/^Não analisado pelo antivírus: é um arquivo que o antivírus não consegue abrir por inteiro\./);
    }
  });
});

/** Bytes que o deflate não comprime (para um ZIP interno grande). */
function randomish(n: number): Buffer {
  const out = Buffer.alloc(n);
  let x = 2463534242;
  for (let i = 0; i < n; i++) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}
