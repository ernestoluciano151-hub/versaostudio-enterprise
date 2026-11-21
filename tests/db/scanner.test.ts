// Fase 8 (ST-8.5, ST-8.6): o verificador inteiro contra um clamd real (ClamAV 1.4.7, clamd.conf de
// produção com limites pequenos e só a assinatura do EICAR; global-setup.ts), o S3 local e a base
// com o papel versaostudio_scanner. O mesmo código que corre no contentor file-scanner.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { deflateRawSync, gzipSync } from "node:zlib";
import { CreateBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ScanDeps } from "@/application/storage/scan";
import { PrismaClient } from "@/generated/prisma/client";
import { connect, id, inTenant, insert, seedTenant, type Tenant } from "./helpers";
import { NOT_SCANNED_ARCHIVE_PREFIX, NOT_SCANNED_FILE_RESULT, NOT_SCANNED_UNOPENED_PREFIX, SCAN_MAX_BYTES, scanStatusLabel } from "@/domain/storage/scan";
import { TEST_CLAMD_LIMITS, TEST_INSPECTION_LIMITS, eicar } from "./scan-fixtures";
import { buildZip, zip64 } from "../zip-builders";

const bucket = "versaostudio-scanner";
let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let s3: S3Client;
let prisma: PrismaClient;
let deps: ScanDeps;
let scan: typeof import("@/application/storage/scan");
let ClamdClientCtor: typeof import("@/infra/storage/clamd").ClamdClient;

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

beforeAll(async () => {
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `scn-${id().slice(0, 6)}`);
  // A fila é partilhada: o que outros testes deixaram por verificar fica tratado pelo dono.
  await owner.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN', "scannedAt" = now(), "sha256VerifiedAt" = now()
                      WHERE "scanStatus" = 'PENDING' AND status = 'COMPLETED'`);
  const endpoint = inject("s3Endpoint");
  const credentials = { accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") };
  s3 = new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials });
  await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => undefined);
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: inject("scannerUrl"), options: "-c TimeZone=UTC" }) });
  scan = await import("@/application/storage/scan");
  const { PrismaScanStore } = await import("@/infra/storage/scan-store");
  const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
  ({ ClamdClient: ClamdClientCtor } = await import("@/infra/storage/clamd"));
  deps = {
    store: new PrismaScanStore(() => prisma),
    reader: new R2ObjectStorage({ endpoint, bucket, ...credentials }),
    scanner: new ClamdClientCtor({ host: inject("clamdHost"), port: inject("clamdPort") }),
    clock: { now: () => Date.now() },
    archive: TEST_INSPECTION_LIMITS,
  };
});
afterAll(async () => {
  await prisma.$disconnect();
  for (const c of [app, owner]) await c.end();
  s3.destroy();
});

/** Um ficheiro concluído: o objecto no S3 e a linha na base, com o SHA-256 declarado. */
async function uploaded(body: Uint8Array, declaredSha = sha(body), name = "ficheiro.bin"): Promise<string> {
  const fileId = id();
  const key = `org/${T.orgId}/files/${fileId}`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body }));
  await inTenant(app, T.orgId, T.ownerUserId, () => insert(app, "FileObject", {
    id: fileId, organizationId: T.orgId, projectId: T.projectId, clientId: T.clientId, bucket, storageKey: key, fileName: name,
    mimeType: "application/zip", sizeBytes: String(body.byteLength), uploadedById: T.ownerUserId, status: "COMPLETED",
    checksumSha256: declaredSha, etag: createHash("md5").update(body).digest("hex"), completedAt: new Date().toISOString(),
  }));
  return fileId;
}
const state = async (fileId: string) =>
  (await owner.query(`SELECT "scanStatus", "scanResult", "scanAttempts", "deletedAt", "sha256VerifiedAt" FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];

/** Corre o verificador até este ficheiro sair da fila (ou voltar a ela). */
async function scanUntil(fileId: string, d: ScanDeps = deps) {
  for (let i = 0; i < 20; i++) {
    const step = await scan.scanNextFile(d);
    if (step.kind === "idle") throw new Error("fila vazia antes do ficheiro");
    if (step.job.fileId === fileId) return step;
  }
  throw new Error("ficheiro não verificado");
}

const crcTable = Array.from({ length: 256 }, (_, k) => {
  let c = k;
  for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** Um ZIP com compressão (deflate), com os ficheiros dados: o conteúdo pode passar muito o tamanho do ZIP. */
function zipDeflated(entries: readonly { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const packed = deflateRawSync(e.data);
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(e.data.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** Um ZIP «stored» (sem compressão) mínimo, com n ficheiros pequenos: passa o MaxFiles dos testes. */
function zipWithFiles(n: number): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (let i = 0; i < n; i++) {
    const name = Buffer.from(`f${i}.txt`);
    const data = Buffer.from(`conteudo ${i}\n`);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

describe("verificador com clamd real", () => {
  it("o clamd de teste usa o clamd.conf de produção com os limites dos testes", () => {
    expect(TEST_CLAMD_LIMITS.StreamMaxLength).toBe("10M");
  });

  it("ficheiro limpo de vários blocos → CLEAN, SHA-256 verificado, histórico", async () => {
    const body = Buffer.alloc(3 * 1024 * 1024 + 17, 0x61);
    const f = await uploaded(body);
    const step = await scanUntil(f);
    expect(step).toMatchObject({ kind: "done", status: "CLEAN" });
    const s = await state(f);
    expect(s.scanStatus).toBe("CLEAN");
    expect(s.sha256VerifiedAt).not.toBeNull();
    const log = await owner.query(`SELECT action FROM "FileAccessLog" WHERE "fileId" = $1 AND action::text LIKE 'SCAN_%'`, [f]);
    expect(log.rows).toEqual([{ action: "SCAN_CLEAN" }]);
  });

  it("EICAR → BLOCKED com a assinatura, eliminado logicamente, AuditLog CRITICAL", async () => {
    const f = await uploaded(eicar(), undefined, "fatura.pdf");
    expect(await scanUntil(f)).toMatchObject({ kind: "done", status: "BLOCKED" });
    const s = await state(f);
    expect(s.scanStatus).toBe("BLOCKED");
    expect(s.scanResult).toMatch(/^Eicar-Test-Signature/);
    expect(s.deletedAt).not.toBeNull();
    const audit = await owner.query(`SELECT severity FROM "AuditLog" WHERE "entityId" = $1 AND action = 'file.scan.blocked'`, [f]);
    expect(audit.rows).toEqual([{ severity: "CRITICAL" }]);
  });

  it("SHA-256 declarado errado → CHECKSUM_MISMATCH (o objecto não é o que o browser disse)", async () => {
    const body = Buffer.from("conteúdo verdadeiro");
    const f = await uploaded(body, sha(Buffer.from("conteúdo declarado")));
    expect(await scanUntil(f)).toMatchObject({ kind: "done", status: "CHECKSUM_MISMATCH" });
    expect(await state(f)).toMatchObject({ scanStatus: "CHECKSUM_MISMATCH", deletedAt: null });
  });

  it("ZIP acima dos limites do antivírus (MaxFiles) → BLOCKED «Heuristics.Limits.Exceeded»", async () => {
    const f = await uploaded(zipWithFiles(Number(TEST_CLAMD_LIMITS.MaxFiles) + 10));
    expect(await scanUntil(f)).toMatchObject({ kind: "done", status: "BLOCKED" });
    expect((await state(f)).scanResult).toMatch(/^Heuristics\.Limits\.Exceeded/);
  });

  it("acima do StreamMaxLength do clamd (e abaixo de 2 GB) → repetir, nunca CLEAN", async () => {
    const body = Buffer.alloc(11 * 1024 * 1024, 0x62);
    const f = await uploaded(body);
    // O clamd responde «INSTREAM size limit exceeded» e fecha a ligação com dados por ler: o TCP pode
    // descartar a resposta (RST). O motivo varia; o que importa é repetir e nunca dar CLEAN. Em
    // produção não acontece: SCAN_MAX_BYTES (2 000 000 000) fica abaixo do StreamMaxLength (2000 MiB).
    expect(await scanUntil(f)).toMatchObject({ kind: "retry", reason: expect.stringMatching(/limite do stream do clamd excedido|antivírus indisponível/) });
    expect(await state(f)).toMatchObject({ scanStatus: "PENDING", scanAttempts: 1 });
  });

  it("clamd indisponível → repetir, sem decidir", async () => {
    const body = Buffer.from("limpo");
    const f = await uploaded(body);
    const down = { ...deps, scanner: new ClamdClientCtor({ host: "127.0.0.1", port: 1 }) };
    expect(await scanUntil(f, down)).toMatchObject({ kind: "retry" });
    expect((await state(f)).scanStatus).toBe("PENDING");
    const reason = (await state(f)).scanResult as string;
    expect(reason).toMatch(/^R2 ou antivírus indisponível/);
  });

  it("objecto em falta no R2 → repetir, sem decidir", async () => {
    const fileId = id();
    await inTenant(app, T.orgId, T.ownerUserId, () => insert(app, "FileObject", {
      id: fileId, organizationId: T.orgId, projectId: T.projectId, clientId: T.clientId, bucket, storageKey: `org/${T.orgId}/files/${fileId}`,
      fileName: "x.bin", mimeType: "application/zip", sizeBytes: "5", uploadedById: T.ownerUserId, status: "COMPLETED",
      checksumSha256: "c".repeat(64), etag: "d".repeat(32), completedAt: new Date().toISOString(),
    }));
    expect(await scanUntil(fileId)).toMatchObject({ kind: "retry" });
  });

  it("nenhum ficheiro temporário fica no clamd depois das análises", () => {
    const left = execFileSync("docker", ["exec", inject("clamdContainer"), "sh", "-c", "ls -A /scantmp | wc -l"], { encoding: "utf8" }).trim();
    expect(left).toBe("0");
  });

  it("PING, VERSION e o EICAR directo (o que o verify.sh usa)", async () => {
    const clamd = new ClamdClientCtor({ host: inject("clamdHost"), port: inject("clamdPort") });
    expect(await clamd.ping()).toBe("PONG");
    expect(await clamd.version()).toMatch(/^ClamAV 1\.4\.7/);
    const reply = await clamd.scan((async function* () { yield eicar(); })());
    expect(reply).toMatch(/Eicar-Test-Signature.* FOUND$/);
  });
});

// Ajuste à fase 8 (20/11): o que o antivírus não analisou até ao fim fica NOT_SCANNED, visível na
// biblioteca e no registo, e nunca CLEAN. Com MaxFileSize < MaxScanSize (o clamd.conf anterior), o
// primeiro caso dava «OK» (CLEAN): o ficheiro dentro do ZIP era cortado no MaxFileSize sem alerta. Com
// uma assinatura do corpo do EICAR, um EICAR depois do corte passava (provado à parte com a imagem de
// produção a 20/11; aqui a base só conhece o EICAR inteiro, pelo MD5).
describe("não analisado: nunca CLEAN (ajuste de 20/11)", () => {
  const MiB = 1024 * 1024;
  const limit = Number.parseInt(TEST_CLAMD_LIMITS.MaxFileSize, 10) * MiB;
  /** Um ficheiro acima do limite do clamd dos testes (o EICAR no fim não conta: só o EICAR inteiro é assinatura). */
  const oversized = () => Buffer.concat([Buffer.alloc(limit + 2 * MiB), eicar()]);

  const logs = async (f: string) =>
    (await owner.query(`SELECT action::text, reason FROM "FileAccessLog" WHERE "fileId" = $1 ORDER BY at`, [f])).rows;
  const audits = async (f: string) =>
    (await owner.query(`SELECT action, severity::text, "after" FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at`, [f])).rows;

  /** O estado, o registo e a auditoria de um ficheiro não analisado; nada diz «limpo». */
  async function expectNotScanned(f: string, reason: "archive" | "file") {
    const s = await state(f);
    expect(s).toMatchObject({ scanStatus: "NOT_SCANNED", deletedAt: null });
    expect(s.sha256VerifiedAt).not.toBeNull();
    if (reason === "archive") expect(s.scanResult).toMatch(new RegExp(`^${NOT_SCANNED_ARCHIVE_PREFIX} \\(2000 MiB\\): não analisado \\(Heuristics\\.Limits\\.Exceeded\\.Max(Scan|File)Size\\)$`));
    else expect(s.scanResult).toBe(NOT_SCANNED_FILE_RESULT);
    expect(await logs(f)).toEqual([{ action: "SCAN_SKIPPED", reason: s.scanResult }]);
    expect(await audits(f)).toEqual([{ action: "file.scan.not_scanned", severity: "INFO", after: { scanStatus: "NOT_SCANNED" } }]);
    expect(scanStatusLabel(s.scanStatus, s.scanResult)).toBe(reason === "archive" ? "Não analisado: arquivo acima do limite do antivírus" : "Não analisado: maior que 2 GB");
  }

  it("ZIP com um ficheiro interno acima do limite → NOT_SCANNED com o motivo (antes: CLEAN)", async () => {
    const f = await uploaded(zipDeflated([{ name: "bruto.bin", data: oversized() }]));
    expect(await scanUntil(f)).toMatchObject({ kind: "done", status: "NOT_SCANNED" });
    await expectNotScanned(f, "archive");
  });

  it("ZIP só com conteúdo limpo acima do limite → NOT_SCANNED (não analisado não é limpo)", async () => {
    const f = await uploaded(zipDeflated([{ name: "a.bin", data: Buffer.alloc(limit + MiB, 1) }]));
    expect(await scanUntil(f)).toMatchObject({ kind: "done", status: "NOT_SCANNED" });
    await expectNotScanned(f, "archive");
  });

  it("vários ficheiros internos abaixo do limite mas acima dele no total → NOT_SCANNED", async () => {
    const part = Buffer.alloc(Math.ceil(limit / 2) + MiB, 1);
    const f = await uploaded(zipDeflated([{ name: "a.bin", data: part }, { name: "b.bin", data: part }]));
    expect(await scanUntil(f)).toMatchObject({ kind: "done", status: "NOT_SCANNED" });
    await expectNotScanned(f, "archive");
  });

  it("ZIP dentro de ZIP, com o ficheiro grande no de dentro → NOT_SCANNED", async () => {
    const inner = zipDeflated([{ name: "bruto.bin", data: oversized() }]);
    const f = await uploaded(zipDeflated([{ name: "interno.zip", data: inner }]));
    expect(await scanUntil(f)).toMatchObject({ kind: "done", status: "NOT_SCANNED" });
    await expectNotScanned(f, "archive");
  });

  it("gzip com conteúdo acima do limite → NOT_SCANNED", async () => {
    const f = await uploaded(gzipSync(oversized()), undefined, "bruto.bin.gz");
    expect(await scanUntil(f)).toMatchObject({ kind: "done", status: "NOT_SCANNED" });
    await expectNotScanned(f, "archive");
  });

  // A prova do verify.sh (clamd-check.mjs --limits) no clamd dos testes: é o que distingue um clamd a
  // correr com os limites do clamd.conf de um com o anterior (falha de 20/11: «OK» em produção).
  it("prova dos limites do clamd em uso: ZIP com um ficheiro interno acima do limite → alerta de tamanho; abaixo → OK", async () => {
    const { probeSizeLimit } = await import("@/infra/storage/clamd-limits");
    const clamd = new ClamdClientCtor({ host: inject("clamdHost"), port: inject("clamdPort") });
    const above = await probeSizeLimit(clamd, limit + 2 * MiB);
    expect(above).toMatchObject({ kind: "too_large" });
    expect(above.kind === "too_large" && above.signature).toMatch(/^Heuristics\.Limits\.Exceeded\.Max(File|Scan)Size$/);
    expect(await probeSizeLimit(clamd, limit - 2 * MiB)).toEqual({ kind: "clean" });
  });

  it("o que cabe no limite é analisado: EICAR depois de um ficheiro interno grande, tudo abaixo do limite → BLOCKED", async () => {
    const f = await uploaded(zipDeflated([{ name: "a.bin", data: Buffer.alloc(limit - 2 * MiB) }, { name: "b.txt", data: eicar() }]));
    expect(await scanUntil(f)).toMatchObject({ kind: "done", status: "BLOCKED" });
  });

  it("um vírus encontrado antes do limite ganha ao «não analisado» → BLOCKED", async () => {
    const f = await uploaded(zipDeflated([{ name: "a.txt", data: eicar() }, { name: "b.bin", data: Buffer.alloc(limit + MiB, 1) }]));
    expect(await scanUntil(f)).toMatchObject({ kind: "done", status: "BLOCKED" });
  });

  it("ficheiro da equipa acima de 2 GB → NOT_SCANNED com o SHA-256 verificado, sem passar pelo clamd", async () => {
    const size = SCAN_MAX_BYTES + 1n;
    const block = Buffer.alloc(1 << 20, 7);
    const blocks = Number(size / BigInt(block.length));
    const tail = Number(size % BigInt(block.length));
    const h = createHash("sha256");
    for (let i = 0; i < blocks; i++) h.update(block);
    h.update(block.subarray(0, tail));
    const fileId = id();
    await inTenant(app, T.orgId, T.ownerUserId, () => insert(app, "FileObject", {
      id: fileId, organizationId: T.orgId, projectId: T.projectId, clientId: T.clientId, bucket, storageKey: `org/${T.orgId}/files/${fileId}`,
      fileName: "bruto.mov", mimeType: "video/quicktime", sizeBytes: size.toString(), uploadedById: T.ownerUserId, status: "COMPLETED",
      checksumSha256: h.digest("hex"), etag: "0".repeat(32), completedAt: new Date().toISOString(),
    }));
    const big: ScanDeps = {
      ...deps,
      reader: { openStream: async () => (async function* () { for (let i = 0; i < blocks; i++) yield block; yield block.subarray(0, tail); })() },
      scanner: { scan: async () => { throw new Error("o clamd não devia ser chamado acima de 2 GB"); } },
    };
    expect(await scanUntil(fileId, big)).toMatchObject({ kind: "done", status: "NOT_SCANNED" });
    await expectNotScanned(fileId, "file");
  }, 120_000);
});

// ADR-026 (falha 19): o que o antivírus não consegue abrir por inteiro fica «não analisado», nunca CLEAN.
// O clamd dá «OK» a um ZIP64 com um ficheiro interno acima do limite e a um ZIP cifrado.
describe("arquivos que o antivírus não abre por inteiro → não analisado (ADR-026, falha 19)", () => {
  const MiB = 1024 * 1024;
  const limit = Number.parseInt(TEST_CLAMD_LIMITS.MaxFileSize, 10) * MiB;
  const clamd = () => new ClamdClientCtor({ host: inject("clamdHost"), port: inject("clamdPort") });
  const unopened = async (f: string, why: RegExp) => {
    const s = await state(f);
    expect(s).toMatchObject({ scanStatus: "NOT_SCANNED", deletedAt: null });
    expect(s.sha256VerifiedAt).not.toBeNull();
    expect(s.scanResult).toMatch(new RegExp(`^${NOT_SCANNED_UNOPENED_PREFIX}: `));
    expect(s.scanResult).toMatch(why);
    expect(scanStatusLabel(s.scanStatus, s.scanResult)).toBe("Não analisado: arquivo que o antivírus não abre por inteiro");
  };
  const scanned = async (body: Buffer, name?: string) => {
    const f = await uploaded(body, undefined, name);
    const step = await scanUntil(f);
    return { f, status: step.kind === "done" ? step.status : step.kind };
  };

  it("a causa: o clamd responde «OK» a um ZIP64 com o EICAR lá dentro (qualquer marcador ZIP64)", async () => {
    const reply = async (b: Buffer) => clamd().scan((async function* () { yield b; })());
    const virus = [{ name: "eicar.txt", data: eicar() }];
    expect(await reply(buildZip(virus))).toMatch(/Eicar-Test-Signature.* FOUND/);
    for (const variant of [{ local64: true }, { cd64: true }, { eocd64: true }, { local64: true, cd64: true, eocd64: true }]) {
      expect(await reply(buildZip(virus, variant)), JSON.stringify(variant)).toMatch(/^stream: OK/);
    }
  });

  it("ZIP64 com o EICAR → NOT_SCANNED, nunca CLEAN (antes: CLEAN)", async () => {
    const { f, status } = await scanned(zip64([{ name: "eicar.txt", data: eicar() }]));
    expect(status).toBe("NOT_SCANNED");
    await unopened(f, /ZIP64/);
  });

  it("ZIP64 com um ficheiro interno acima do limite → NOT_SCANNED (a falha 19 em produção)", async () => {
    const { f, status } = await scanned(zip64([{ name: "bruto.bin", data: Buffer.alloc(limit + 2 * MiB) }]));
    expect(status).toBe("NOT_SCANNED");
    await unopened(f, /ZIP64/);
  });

  it.each([
    ["só no cabeçalho local (índice normal)", { local64: true }],
    ["só no directório central", { cd64: true }],
    ["só no fim do directório", { eocd64: true }],
  ] as const)("marcador ZIP64 %s → NOT_SCANNED", async (_what, variant) => {
    const { f, status } = await scanned(buildZip([{ name: "a.txt", data: Buffer.from("conteudo\n".repeat(100)) }], variant));
    expect(status).toBe("NOT_SCANNED");
    await unopened(f, /ZIP64/);
  });

  it("ZIP64 dentro de um ZIP normal, com outro nome → NOT_SCANNED", async () => {
    const inner = zip64([{ name: "eicar.txt", data: eicar() }]);
    const { f, status } = await scanned(buildZip([{ name: "fotos.txt", data: inner }]));
    expect(status).toBe("NOT_SCANNED");
    await unopened(f, /ZIP64/);
  });

  it("ZIP64 com bytes à frente (auto-extraível) → NOT_SCANNED", async () => {
    const { f, status } = await scanned(zip64([{ name: "eicar.txt", data: eicar() }], Buffer.alloc(5000, 0x4d)), "instalador.exe");
    expect(status).toBe("NOT_SCANNED");
    await unopened(f, /ZIP64/);
  });

  it("ZIP cifrado (o antivírus não o decifra) → NOT_SCANNED", async () => {
    const { f, status } = await scanned(buildZip([{ name: "a.txt", data: eicar(), flags: 0x0001 }]));
    expect(status).toBe("NOT_SCANNED");
    await unopened(f, /cifrado/);
  });

  it("ZIP truncado (começa como ZIP, sem índice) → NOT_SCANNED", async () => {
    const whole = buildZip([{ name: "a.txt", data: Buffer.from("conteudo\n".repeat(500)) }]);
    const { f, status } = await scanned(whole.subarray(0, whole.length - 40));
    expect(status).toBe("NOT_SCANNED");
    await unopened(f, /estrutura/);
  });

  it("ZIP normal com bytes à frente → CLEAN; com o EICAR → BLOCKED", async () => {
    expect((await scanned(buildZip([{ name: "a.txt", data: Buffer.from("ok\n") }], { prefix: Buffer.alloc(5000, 0x4d) }))).status).toBe("CLEAN");
    expect((await scanned(buildZip([{ name: "eicar.txt", data: eicar() }], { prefix: Buffer.alloc(5000, 0x4d) }))).status).toBe("BLOCKED");
  });

  it("documento do Office limpo (é um ZIP) → CLEAN; ZIP dentro de ZIP limpo → CLEAN", async () => {
    const docx = buildZip([{ name: "[Content_Types].xml", data: Buffer.from("<Types/>") }, { name: "word/document.xml", data: Buffer.from("<w:document/>".repeat(200)) }]);
    expect((await scanned(docx, "relatorio.docx")).status).toBe("CLEAN");
    expect((await scanned(buildZip([{ name: "relatorio.docx", data: docx }, { name: "notas.txt", data: Buffer.from("ok") }]))).status).toBe("CLEAN");
  });
});
