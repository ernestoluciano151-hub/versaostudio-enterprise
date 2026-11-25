// Fase 8 (ST-8.2): nenhum URL assinado nem credencial nos registos. Corre envio, verificação (limpo e
// EICAR), download, eliminação e eliminação definitiva pelos casos de uso, e o verificador empacotado
// (dist/ops/file-scanner.mjs) como processo, contra a base, o S3 local e o clamd dos testes. Captura a
// saída (consola e stdout/stderr deste processo e do verificador) e lê AuditLog e FileAccessLog
// inteiros da organização: falha com X-Amz-Signature, X-Amz-Credential, X-Amz-Security-Token, a
// chave secreta do S3 ou a palavra-passe de um papel da base.
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { CreateBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PrismaPg } from "@prisma/adapter-pg";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { PurgeDeps } from "@/application/storage/library";
import type { ScanDeps } from "@/application/storage/scan";
import type { UploadDeps, UploadResult } from "@/application/storage/upload";
import type { Actor } from "@/domain/identity/authorization";
import { PrismaClient } from "@/generated/prisma/client";
import { connect, id, insert, seedTenant, type Tenant } from "./helpers";
import { TEST_INSPECTION_LIMITS, eicar } from "./scan-fixtures";

// ADR-033: cada eliminação leva um motivo.
const DEL_REASON = { reason: "TEST" } as const;

const ROOT = new URL("../../", import.meta.url).pathname;
const bucket = "versaostudio-nosecrets";
const request = { ip: "10.4.4.4", userAgent: "vitest" };
const openLimiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let actor: Actor;
let s3: S3Client;
let endpoint: string;
let scannerPrisma: PrismaClient;
let upDeps: UploadDeps;
let scanDeps: ScanDeps;
let purgeDeps: PurgeDeps;
let up: typeof import("@/application/storage/upload");
let scan: typeof import("@/application/storage/scan");
let lib: typeof import("@/application/storage/library");
let dl: typeof import("@/application/storage/download");
let dlDeps: import("@/application/storage/download").DownloadDeps;

/** Valores que nunca podem aparecer: segredos do S3 e palavras-passe dos papéis da base. */
let secrets: string[];
const SIGNED = /X-Amz-(Signature|Credential|Security-Token)/i;

function findLeaks(text: string): string[] {
  const found = [...text.matchAll(new RegExp(SIGNED, "gi"))].map((m) => m[0]);
  for (const s of secrets) if (text.includes(s)) found.push(`segredo de ${s.length} caracteres`);
  return found;
}

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `ns-${id().slice(0, 6)}`);
  actor = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  // A fila é partilhada: o que outros testes deixaram por verificar fica tratado pelo dono.
  await owner.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN', "scannedAt" = now(), "sha256VerifiedAt" = now()
                      WHERE "scanStatus" = 'PENDING' AND status = 'COMPLETED'`);
  endpoint = inject("s3Endpoint");
  const credentials = { accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") };
  secrets = [inject("s3SecretKey"), ...["appUrl", "ownerUrl", "scannerUrl"].map((k) => decodeURIComponent(new URL(inject(k as "appUrl")).password))]
    .filter((s) => s.length >= 8);
  expect(secrets.length).toBe(4);
  s3 = new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials });
  await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => undefined);
  up = await import("@/application/storage/upload");
  scan = await import("@/application/storage/scan");
  lib = await import("@/application/storage/library");
  dl = await import("@/application/storage/download");
  const { PrismaUploadStore } = await import("@/infra/storage/upload-store");
  const { PrismaLibraryStore } = await import("@/infra/storage/library-store");
  const { PrismaDownloadStore } = await import("@/infra/storage/download-store");
  const { PrismaScanStore } = await import("@/infra/storage/scan-store");
  const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
  const { ClamdClient } = await import("@/infra/storage/clamd");
  const storage = new R2ObjectStorage({ endpoint, bucket, ...credentials });
  scannerPrisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: inject("scannerUrl"), options: "-c TimeZone=UTC" }) });
  upDeps = { store: new PrismaUploadStore(bucket), storage, limiter: openLimiter, ids: { newId: () => id() }, clock: { now: () => new Date() } };
  scanDeps = {
    store: new PrismaScanStore(() => scannerPrisma), reader: storage,
    scanner: new ClamdClient({ host: inject("clamdHost"), port: inject("clamdPort") }), clock: { now: () => Date.now() },
    archive: TEST_INSPECTION_LIMITS,
  };
  purgeDeps = { store: new PrismaLibraryStore(), clock: { now: () => new Date() }, limiter: openLimiter, storage, deletions: new (await import("@/infra/governance/deletion-store")).PrismaDeletionStore() };
  dlDeps = { store: new PrismaDownloadStore(), storage, limiter: openLimiter, clock: { now: () => new Date() } };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  await scannerPrisma.$disconnect();
  for (const c of [app, owner]) await c.end();
  s3.destroy();
});

// ── Captura da saída deste processo ─────────────────────────────────────────────────────────────

async function captured(work: () => Promise<void>): Promise<string> {
  const out: string[] = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const saved = methods.map((m) => console[m]);
  const writes = [process.stdout.write, process.stderr.write];
  for (const m of methods) console[m] = (...args: unknown[]) => { out.push(args.map(String).join(" ")); };
  const tap = (orig: typeof process.stdout.write) => ((chunk: unknown, ...rest: unknown[]) => {
    out.push(String(chunk));
    return (orig as (...a: unknown[]) => boolean).call(process.stdout, chunk, ...rest);
  }) as typeof process.stdout.write;
  process.stdout.write = tap(writes[0]!);
  process.stderr.write = tap(writes[1]!);
  try {
    await work();
  } finally {
    methods.forEach((m, i) => { console[m] = saved[i]!; });
    process.stdout.write = writes[0]!;
    process.stderr.write = writes[1]!;
  }
  return out.join("\n");
}

// ── Fluxos ──────────────────────────────────────────────────────────────────────────────────────

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const md5b64 = (b: Uint8Array) => createHash("md5").update(b).digest("base64");
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function ok<R>(r: UploadResult<R>): { ok: true } & R {
  if (!r.ok) throw new Error(`esperava sucesso: ${r.code}`);
  return r;
}

/** Envio único como o browser o faz (iniciar, URL assinado, PUT, concluir). */
async function upload(fileName: string, body: Buffer, projectId: string): Promise<string> {
  const started = ok(await up.startUpload(upDeps, actor, { projectId, fileName, sizeBytes: String(body.length), mimeType: "image/png" }, request));
  const { urls } = ok(await up.requestPartUrls(upDeps, actor, started.fileId, { parts: [{ partNumber: 1, md5: md5b64(body) }] }));
  const res = await fetch(urls[0]!.url, { method: "PUT", body: new Uint8Array(body), headers: { "content-md5": md5b64(body) } });
  expect(res.status).toBe(200);
  ok(await up.completeUpload(upDeps, actor, started.fileId, sha256(body), request));
  return started.fileId;
}

/**
 * Ficheiro concluído inserido como a conclusão o deixa. O EICAR entra assim: a assinatura de teste do
 * clamd (global-setup.ts) é o MD5 do ficheiro inteiro, e o envio exige a assinatura de um formato.
 */
async function stored(fileName: string, body: Buffer | null): Promise<string> {
  const fileId = id();
  const key = `org/${T.orgId}/files/${fileId}`;
  if (body) await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body }));
  const size = body?.length ?? 10;
  await insert(owner, "FileObject", {
    id: fileId, organizationId: T.orgId, projectId: T.projectId, clientId: T.clientId, bucket, storageKey: key,
    fileName, mimeType: "image/png", kind: "PHOTO", sizeBytes: String(size), uploadedById: T.ownerUserId,
  });
  await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $2, "checksumSha256" = $3, "completedAt" = now() WHERE id = $1`,
    [fileId, "0".repeat(32), body ? sha256(body) : "0".repeat(64)]);
  return fileId;
}

async function scanUntil(fileId: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const step = await scan.scanNextFile(scanDeps);
    if (step.kind === "idle") break;
    if (step.job.fileId === fileId && step.kind === "done") return step.status;
  }
  throw new Error("o ficheiro não foi verificado");
}

async function auditText(): Promise<string> {
  const audit = await owner.query(`SELECT row_to_json(a)::text AS r FROM "AuditLog" a WHERE "organizationId" = $1`, [T.orgId]);
  const access = await owner.query(`SELECT row_to_json(l)::text AS r FROM "FileAccessLog" l WHERE "organizationId" = $1`, [T.orgId]);
  expect(audit.rows.length).toBeGreaterThan(0);
  expect(access.rows.length).toBeGreaterThan(0);
  return [...audit.rows, ...access.rows].map((x: { r: string }) => x.r).join("\n");
}

describe("ST-8.2: registos e auditoria sem URLs assinados nem credenciais", () => {
  it("o detector encontra o que procura (controlo)", () => {
    expect(findLeaks("https://x/?X-Amz-Signature=abc")).toHaveLength(1);
    expect(findLeaks(`erro: ${secrets[0]}`)).toHaveLength(1);
    expect(findLeaks("ficheiro abc12345: CLEAN em 12 ms")).toEqual([]);
  });

  it("envio, verificação (limpo e EICAR), download, eliminação e eliminação definitiva", async () => {
    let downloadUrl = "";
    const output = await captured(async () => {
      const clean = await upload("capa.png", Buffer.concat([PNG, randomBytes(4000)]), T.projectId);
      expect(await scanUntil(clean)).toBe("CLEAN");
      const infected = await stored("virus.png", eicar());
      expect(await scanUntil(infected)).toBe("BLOCKED");
      const d = await dl.downloadFile(dlDeps, actor, clean, request);
      if (!d.ok) throw new Error(d.code);
      downloadUrl = d.url;
      expect((await lib.deleteFile(purgeDeps, actor, clean, DEL_REASON, request)).ok).toBe(true);
      expect((await lib.purgeFile(purgeDeps, actor, clean, "capa.png", DEL_REASON, request)).ok).toBe(true);
    });
    // O URL assinado existe (vai para o browser), mas não fica em lado nenhum.
    expect(downloadUrl).toMatch(SIGNED);
    expect(findLeaks(output)).toEqual([]);
    const audit = await auditText();
    expect(audit).toContain("file.scan.blocked");
    expect(audit).toContain("file.purge");
    expect(findLeaks(audit)).toEqual([]);
    expect(audit).not.toContain(new URL(downloadUrl).search);
  });

  it("o verificador empacotado (processo): stdout e stderr sem segredos, com R2 em falha incluída", async () => {
    execFileSync("npm", ["run", "build:ops"], { cwd: ROOT, stdio: "ignore" });
    const clean = await upload("outra.png", Buffer.concat([PNG, randomBytes(3000)]), T.projectId);
    const infected = await stored("outro-virus.png", eicar());
    // Sem objecto no bucket: o verificador regista a falha (o motivo nunca traz o erro do SDK).
    const missing = await stored("sumiu.png", null);

    const child = spawn("node", [`${ROOT}dist/ops/file-scanner.mjs`], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH, NODE_ENV: "test", DATABASE_URL: inject("scannerUrl"),
        R2_FILES_ENDPOINT: endpoint, R2_FILES_BUCKET: bucket, R2_FILES_ACCESS_KEY_ID: inject("s3AccessKey"), R2_FILES_SECRET_ACCESS_KEY: inject("s3SecretKey"),
        CLAMD_HOST: inject("clamdHost"), CLAMD_PORT: String(inject("clamdPort")),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (d: Buffer) => { output += d.toString(); });
    child.stderr.on("data", (d: Buffer) => { output += d.toString(); });
    const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
    try {
      const state = async (f: string) => (await owner.query(`SELECT "scanStatus", "scanAttempts" FROM "FileObject" WHERE id = $1`, [f])).rows[0];
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const [a, b, c] = [await state(clean), await state(infected), await state(missing)];
        if (a.scanStatus === "CLEAN" && b.scanStatus === "BLOCKED" && c.scanAttempts >= 1) break;
        await new Promise((r) => setTimeout(r, 300));
      }
      expect((await state(clean)).scanStatus).toBe("CLEAN");
      expect((await state(infected)).scanStatus).toBe("BLOCKED");
      expect((await state(missing)).scanAttempts).toBeGreaterThanOrEqual(1);
    } finally {
      child.kill("SIGTERM");
    }
    expect(await exited).toBe(0);
    expect(output).toContain("verificador a arrancar");
    expect(output).toMatch(new RegExp(`ficheiro ${infected.slice(0, 8)}: BLOCKED`));
    expect(output).toMatch(new RegExp(`ficheiro ${missing.slice(0, 8)}: RETRY`));
    // Nem o nome do ficheiro nem a chave do objecto.
    expect(output).not.toContain("outro-virus.png");
    expect(output).not.toContain(`org/${T.orgId}/files/`);
    expect(findLeaks(output)).toEqual([]);
    expect(findLeaks(await auditText())).toEqual([]);
  }, 120_000);
});
