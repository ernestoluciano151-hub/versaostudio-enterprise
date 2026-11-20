// Fase 8 (ST-8.5, ST-8.6): o verificador inteiro contra um clamd real (ClamAV 1.4.7, clamd.conf de
// produção com limites pequenos e só a assinatura do EICAR; global-setup.ts), o S3 local e a base
// com o papel versaostudio_scanner. O mesmo código que corre no contentor file-scanner.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { CreateBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ScanDeps } from "@/application/storage/scan";
import { PrismaClient } from "@/generated/prisma/client";
import { connect, id, inTenant, insert, seedTenant, type Tenant } from "./helpers";
import { TEST_CLAMD_LIMITS, eicar } from "./scan-fixtures";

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

/** Um ZIP «stored» (sem compressão) mínimo, com n ficheiros pequenos: passa o MaxFiles dos testes. */
function zipWithFiles(n: number): Buffer {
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
