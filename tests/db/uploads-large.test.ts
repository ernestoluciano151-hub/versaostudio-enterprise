// ST-5.2, «ficheiro de vários GB»: um master de 4,5 GB (acima de 2^32 bytes, 537 partes de 8 MiB)
// enviado pelo motor do browser, com interrupção e retoma, contra a base dos testes (quota e
// contadores em BigInt) e um S3 local em disco (não em memória). Demora alguns minutos e ocupa
// 4,5 GB no disco do Docker durante o teste, por isso só corre a pedido:
//
//   UPLOAD_LARGE=1 npx vitest run --config vitest.db.config.ts tests/db/uploads-large.test.ts
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { UploadDeps, UploadResult } from "@/application/storage/upload";
import type { UploadErrorResponse } from "@/application/storage/upload-contract";
import { ApiError, type FileSource, type PartSender, PutError, type UploadApi, UploadAbortedError, uploadFile } from "@/app/admin/_upload/engine";
import { failureResponse } from "@/app/api/files/_lib/request-rules";
import type { Actor } from "@/domain/identity/authorization";
import { connect, id, seedTenant } from "./helpers";

const RUN = process.env.UPLOAD_LARGE === "1";
const MiB = 1024 * 1024;
const PART = 8 * MiB;
const SIZE = 4_500_000_000;
const NAME = `vs-large-s3-${randomBytes(3).toString("hex")}`;

let app: pg.Client;
let owner: pg.Client;
let deps: UploadDeps;
let actor: Actor;
let projectId: string;
let up: typeof import("@/application/storage/upload");

// Conteúdo determinístico por parte, sem guardar 4,5 GB em memória: uma base aleatória de 8 MiB com
// o número da parte gravado no início (cada parte tem MD5 próprio) e o cabeçalho mp4 na primeira.
const base = randomBytes(PART);
const MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x32]);
function slice(start: number, end: number): Buffer {
  const n = Math.floor(start / PART);
  if (start % PART !== 0 || end - start > PART) throw new Error("leitura fora das partes");
  const out = Buffer.from(base.subarray(0, end - start));
  out.writeUInt32BE(n, 24);
  if (n === 0) MP4.copy(out, 0);
  return out;
}
const file: FileSource = { name: "master-4k.mp4", size: SIZE, type: "video/mp4", bytes: async (s, e) => slice(s, e), body: (s, e) => slice(s, e) };

function docker(args: string[]): string {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

beforeAll(async () => {
  if (!RUN) return;
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  const t = await seedTenant(app, `big-${id().slice(0, 6)}`);
  actor = { userId: t.ownerUserId, organizationId: t.orgId, role: "OWNER", grants: [] };
  projectId = t.projectId;

  // S3 próprio, com os dados num volume (disco), não no tmpfs do S3 dos outros testes.
  const accessKeyId = `big${randomBytes(6).toString("hex")}`;
  const secretAccessKey = randomBytes(24).toString("hex");
  execFileSync("docker", ["run", "-d", "--rm", "--name", NAME, "-p", "127.0.0.1::7070", "-v", "/data", "-e", "ROOT_ACCESS_KEY", "-e", "ROOT_SECRET_KEY",
    "versity/versitygw:v1.10.0", "--port", ":7070", "--region", "auto", "posix", "/data"], { env: { ...process.env, ROOT_ACCESS_KEY: accessKeyId, ROOT_SECRET_KEY: secretAccessKey } });
  const endpoint = `http://127.0.0.1:${docker(["port", NAME, "7070/tcp"]).split(":").pop()}`;
  for (let i = 0; i < 60; i++) {
    if (await fetch(endpoint).then(() => true, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const s3 = new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
  await s3.send(new CreateBucketCommand({ Bucket: "large" }));
  s3.destroy();

  up = await import("@/application/storage/upload");
  const { PrismaUploadStore } = await import("@/infra/storage/upload-store");
  const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
  deps = {
    store: new PrismaUploadStore("large"),
    storage: new R2ObjectStorage({ endpoint, bucket: "large", accessKeyId, secretAccessKey, requestTimeoutMs: 120_000 }),
    limiter: { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
    ids: { newId: () => id() },
    clock: { now: () => new Date() },
  };
}, 120_000);

afterAll(async () => {
  if (!RUN) return;
  execFileSync("docker", ["rm", "-f", "-v", NAME], { stdio: "ignore" });
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c?.end();
});

function api(): UploadApi {
  const unwrap = <T,>(r: UploadResult<T>): T => {
    if (r.ok) return r;
    const f = failureResponse(r);
    throw new ApiError(f.status, f.body as UploadErrorResponse);
  };
  const request = { ip: null, userAgent: "vitest-large" };
  return {
    start: async (i) => unwrap(await up.startUpload(deps, actor, i, request)),
    status: async (f) => unwrap(await up.uploadStatus(deps, actor, f)),
    partUrls: async (f, p) => unwrap(await up.requestPartUrls(deps, actor, f, { parts: [...p] })),
    complete: async (f, s) => unwrap(await up.completeUpload(deps, actor, f, s, request)),
    abort: async (f) => { unwrap(await up.abortUpload(deps, actor, f, request)); },
  };
}

function sender(stopAfter?: { parts: number; abort: () => void }) {
  const state = { puts: 0, bytes: 0, parts: [] as number[] };
  const s: PartSender = {
    async put(url, body, contentMd5, onProgress, signal) {
      if (stopAfter && state.puts >= stopAfter.parts) { stopAfter.abort(); throw new PutError(null); }
      const res = await fetch(url, { method: "PUT", body: new Uint8Array(body as Uint8Array), headers: { "content-md5": contentMd5 }, signal });
      if (!res.ok) throw new PutError(res.status);
      state.puts++;
      state.parts.push(Number(new URL(url).searchParams.get("partNumber")));
      state.bytes += (body as Uint8Array).length;
      onProgress((body as Uint8Array).length);
    },
  };
  return { s, state };
}

describe.runIf(RUN)("ficheiro de vários GB (ST-5.2)", () => {
  it("4,5 GB: 537 partes, interrompido a meio e retomado, concluído com o SHA-256 e a quota certos", async () => {
    const expectedSha = createHash("sha256");
    for (let s = 0; s < SIZE; s += PART) expectedSha.update(slice(s, Math.min(s + PART, SIZE)));
    const sha = expectedSha.digest("hex");

    const controller = new AbortController();
    let fileId = "";
    const first = sender({ parts: 200, abort: () => controller.abort() });
    const t0 = Date.now();
    const stopped = await uploadFile(file, api(), first.s, {
      target: { projectId }, concurrency: 4, signal: controller.signal, onStarted: (f) => { fileId = f; },
    }).catch((e: unknown) => e);
    expect(stopped).toBeInstanceOf(UploadAbortedError);
    expect(first.state.puts).toBeGreaterThanOrEqual(200);
    const reserved = (await owner.query(`SELECT "reservedBytes"::text FROM "StorageUsage" WHERE scope = 'PROJECT' AND "scopeId" = $1`, [projectId])).rows[0];
    expect(reserved.reservedBytes).toBe(String(SIZE));

    // O que o R2 tem antes da retoma. Pode ter mais do que as respostas recebidas: um PUT em curso no
    // abort pode chegar ao S3 sem a resposta chegar ao browser. A retoma tem de enviar só o resto.
    const open = (await owner.query(`SELECT "storageKey", "multipartUploadId" FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];
    const onServer = new Set((await deps.storage.listParts({ key: open.storageKey, uploadId: open.multipartUploadId })).map((p) => p.partNumber));
    expect(onServer.size).toBeGreaterThanOrEqual(first.state.puts);
    for (const n of first.state.parts) expect(onServer.has(n)).toBe(true);

    const second = sender();
    const r = await uploadFile(file, api(), second.s, { resumeFileId: fileId, concurrency: 4, signal: new AbortController().signal });
    expect(second.state.parts.filter((n) => onServer.has(n))).toEqual([]);
    expect(new Set([...onServer, ...second.state.parts]).size).toBe(537);
    expect(second.state.puts).toBe(537 - onServer.size);
    const row = (await owner.query(`SELECT status, "sizeBytes"::text, "checksumSha256", etag FROM "FileObject" WHERE id = $1`, [r.fileId])).rows[0];
    expect(row).toMatchObject({ status: "COMPLETED", sizeBytes: String(SIZE), checksumSha256: sha, etag: expect.stringMatching(/-537$/) });
    const usage = (await owner.query(`SELECT "usedBytes"::text, "reservedBytes"::text FROM "StorageUsage" WHERE scope = 'PROJECT' AND "scopeId" = $1`, [projectId])).rows[0];
    expect(usage).toEqual({ usedBytes: String(SIZE), reservedBytes: "0" });
    console.log(`4,5 GB em ${Math.round((Date.now() - t0) / 1000)} s; ${first.state.puts} respostas antes da interrupção, ${onServer.size} partes no S3, ${second.state.puts} enviadas depois`);
  }, 30 * 60_000);
});

describe.runIf(!RUN)("ficheiro de vários GB", () => {
  it("só corre com UPLOAD_LARGE=1 (minutos e 4,5 GB de disco)", () => {
    expect(RUN).toBe(false);
  });
});
