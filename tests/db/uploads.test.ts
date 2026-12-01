// Fase 5 do armazenamento (ST-5.1, ST-5.2): casos de uso do upload com a base dos testes (RLS,
// quotas por trigger, registos) e o S3 local (Versity, ver global-setup.ts), mais o motor do browser
// (src/app/admin/_upload/engine.ts) a enviar de verdade por URLs pré-assinados.
import { createHash, randomBytes } from "node:crypto";
import { CreateBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { UploadErrorResponse, UploadStatusResponse } from "@/application/storage/upload-contract";
import type { UploadDeps, UploadFailure, UploadResult } from "@/application/storage/upload";
import { ApiError, type FileSource, PutError, type PartSender, type UploadApi, UploadFailedError, uploadFile } from "@/app/admin/_upload/engine";
import { failureResponse } from "@/app/api/files/_lib/request-rules";
import type { Actor } from "@/domain/identity/authorization";
import { connect, id, insert, newUser, seedTenant, type Tenant } from "./helpers";

const MiB = 1024 * 1024;
const bucket = "versaostudio-uploads";
const request = { ip: "10.9.8.7", userAgent: "vitest" };

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let other: Tenant;
let ownerActor: Actor;
let deps: UploadDeps;
let s3: S3Client;
let up: typeof import("@/application/storage/upload");
let endpoint: string;

/** Limites sempre abertos, salvo nos testes que os provam. */
const openLimiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  endpoint = inject("s3Endpoint");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `up-${id().slice(0, 6)}`);
  other = await seedTenant(app, `up2-${id().slice(0, 6)}`);
  ownerActor = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  up = await import("@/application/storage/upload");
  const { PrismaUploadStore } = await import("@/infra/storage/upload-store");
  const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
  const credentials = { accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") };
  s3 = new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials });
  await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => undefined);
  deps = {
    store: new PrismaUploadStore(bucket),
    storage: new R2ObjectStorage({ endpoint, bucket, ...credentials }),
    limiter: openLimiter,
    ids: { newId: () => id() },
    clock: { now: () => new Date() },
  };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
  s3.destroy();
});

// ── Ficheiros de teste com assinaturas reais (ARQ §5.4) ─────────────────────────────────────────

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function png(size: number): Buffer {
  const b = randomBytes(size);
  PNG.copy(b, 0);
  return b;
}
function mp4(size: number): Buffer {
  const b = randomBytes(size);
  Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x32]).copy(b, 0);
  return b;
}
const md5b64 = (b: Uint8Array) => createHash("md5").update(b).digest("base64");
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

const put = (url: string, body: Uint8Array, contentMd5: string) => fetch(url, { method: "PUT", body: new Uint8Array(body), headers: { "content-md5": contentMd5 } });

function ok<T>(r: UploadResult<T>): { ok: true } & T {
  if (!r.ok) throw new Error(`esperava sucesso, veio ${JSON.stringify(r, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v))}`);
  return r;
}

const startInput = (over: Record<string, unknown> = {}) => ({ projectId: T.projectId, fileName: "foto.png", sizeBytes: "1000", mimeType: "image/png", ...over });

async function usage(scope: "PROJECT" | "ORGANIZATION", scopeId: string) {
  const r = await owner.query<{ usedBytes: string; reservedBytes: string }>(
    `SELECT "usedBytes"::text, "reservedBytes"::text FROM "StorageUsage" WHERE scope = $1 AND "scopeId" = $2`, [scope, scopeId]);
  return r.rows[0] ?? { usedBytes: "0", reservedBytes: "0" };
}
const fileRow = async (fileId: string) => (await owner.query(`SELECT status, etag, "checksumSha256", "mimeType", kind, "completedAt" FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];
const accessLog = async (fileId: string) => (await owner.query<{ action: string; reason: string | null; userId: string | null }>(
  `SELECT action, reason, "userId" FROM "FileAccessLog" WHERE "fileId" = $1 ORDER BY at, id`, [fileId])).rows;
const head = async (fileId: string, org = T.orgId) => deps.storage.head(`org/${org}/files/${fileId}`);

/** Envio único completo, como o browser: iniciar, URL, PUT, concluir. */
async function singleUpload(actor: Actor, body: Buffer, input: Record<string, unknown>) {
  const started = ok(await up.startUpload(deps, actor, startInput({ sizeBytes: String(body.length), ...input }), request));
  const { urls } = ok(await up.requestPartUrls(deps, actor, started.fileId, { parts: [{ partNumber: 1, md5: md5b64(body) }] }));
  expect((await put(urls[0]!.url, body, md5b64(body))).status).toBe(200);
  return { started, result: await up.completeUpload(deps, actor, started.fileId, sha256(body), request) };
}

describe("envio único (ST-5.1)", () => {
  it("ficheiro pequeno: URL do armazenamento, PUT directo, conclusão verificada, quota em uso e registos", async () => {
    const body = png(1000);
    const started = ok(await up.startUpload(deps, ownerActor, startInput({ mimeType: "" }), request));
    expect(started).toMatchObject({ mode: "single", sizeBytes: "1000", partSizeBytes: "1000", partCount: 1 });
    expect(started).not.toHaveProperty("storageKey");
    expect(await usage("PROJECT", T.projectId)).toEqual({ usedBytes: "0", reservedBytes: "1000" });

    const { urls, expiresInSeconds } = ok(await up.requestPartUrls(deps, ownerActor, started.fileId, { parts: [{ partNumber: 1, md5: md5b64(body) }] }));
    expect(expiresInSeconds).toBe(900);
    // O browser envia para o armazenamento, não para a aplicação: os bytes não passam pela VPS.
    expect(new URL(urls[0]!.url).origin).toBe(endpoint);
    expect(new URL(urls[0]!.url).searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual(expect.arrayContaining(["content-length", "content-md5"]));
    expect((await fileRow(started.fileId)).status).toBe("UPLOADING");
    expect((await put(urls[0]!.url, body, md5b64(body))).status).toBe(200);

    expect(await up.completeUpload(deps, ownerActor, started.fileId, sha256(body), request)).toEqual({ ok: true, fileId: started.fileId, status: "COMPLETED", mimeType: "image/png" });
    expect(await fileRow(started.fileId)).toMatchObject({
      status: "COMPLETED", etag: createHash("md5").update(body).digest("hex"), checksumSha256: sha256(body), mimeType: "image/png", kind: "PHOTO",
    });
    expect(await usage("PROJECT", T.projectId)).toEqual({ usedBytes: "1000", reservedBytes: "0" });
    expect((await accessLog(started.fileId)).map((l) => l.action)).toEqual(["UPLOAD_STARTED", "UPLOAD_COMPLETED"]);
    const audits = await owner.query(`SELECT action, severity, "actorId" FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at`, [started.fileId]);
    expect(audits.rows).toEqual([
      { action: "file.upload.start", severity: "INFO", actorId: T.ownerUserId },
      { action: "file.upload.complete", severity: "INFO", actorId: T.ownerUserId },
    ]);
    // Concluir de novo é idempotente.
    expect(await up.completeUpload(deps, ownerActor, started.fileId, sha256(body), request)).toMatchObject({ ok: true, status: "COMPLETED" });
  });

  it("o MIME guardado é o da extensão confirmada, não o declarado (jpeg declarado como image/jpg)", async () => {
    const body = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(500)]);
    const { started, result } = await singleUpload(ownerActor, body, { fileName: "capa.JPG", mimeType: "image/jpg" });
    expect(result).toMatchObject({ ok: true, mimeType: "image/jpeg" });
    expect((await fileRow(started.fileId)).mimeType).toBe("image/jpeg");
  });

  it("MD5 diferente do assinado: o R2 recusa o corpo; a conclusão diz que falta a parte e não falha o upload", async () => {
    const body = png(1000);
    const started = ok(await up.startUpload(deps, ownerActor, startInput(), request));
    const { urls } = ok(await up.requestPartUrls(deps, ownerActor, started.fileId, { parts: [{ partNumber: 1, md5: md5b64(body) }] }));
    const tampered = Buffer.from(body);
    tampered[500]! ^= 0xff;
    expect((await put(urls[0]!.url, tampered, md5b64(body))).status).toBe(400);
    expect(await up.completeUpload(deps, ownerActor, started.fileId, sha256(body), request)).toEqual({ ok: false, code: "incomplete", missingParts: [1] });
    expect((await fileRow(started.fileId)).status).toBe("UPLOADING");
    ok(await up.abortUpload(deps, ownerActor, started.fileId, request));
  });

  it("tamanho no R2 diferente do declarado: recusado, objecto apagado, reserva libertada, AuditLog WARNING", async () => {
    const before = await usage("PROJECT", T.projectId);
    const started = ok(await up.startUpload(deps, ownerActor, startInput(), request));
    // Um objecto com outro tamanho na mesma chave (só possível por fora dos URLs da aplicação).
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `org/${T.orgId}/files/${started.fileId}`, Body: png(1001) }));
    const r = await up.completeUpload(deps, ownerActor, started.fileId, sha256(png(1)), request);
    expect(r).toEqual({ ok: false, code: "rejected", reason: up.REJECT_REASONS.size });
    expect((await fileRow(started.fileId)).status).toBe("FAILED");
    expect(await head(started.fileId)).toBeNull();
    expect(await usage("PROJECT", T.projectId)).toEqual(before);
    expect(await accessLog(started.fileId)).toEqual([
      expect.objectContaining({ action: "UPLOAD_STARTED" }),
      { action: "UPLOAD_REJECTED", reason: up.REJECT_REASONS.size, userId: T.ownerUserId },
    ]);
    const audit = await owner.query(`SELECT severity, after FROM "AuditLog" WHERE "entityId" = $1 AND action = 'file.upload.reject'`, [started.fileId]);
    expect(audit.rows).toEqual([{ severity: "WARNING", after: { reason: up.REJECT_REASONS.size } }]);
  });

  it("conteúdo que não corresponde à extensão (.mp4 com bytes aleatórios): FAILED e apagado", async () => {
    const body = randomBytes(2000);
    const { started, result } = await singleUpload(ownerActor, body, { fileName: "video.mp4", mimeType: "video/mp4" });
    expect(result).toEqual({ ok: false, code: "rejected", reason: up.REJECT_REASONS.format });
    expect((await fileRow(started.fileId)).status).toBe("FAILED");
    expect(await head(started.fileId)).toBeNull();
    // Um ficheiro recusado não volta a concluir.
    expect(await up.completeUpload(deps, ownerActor, started.fileId, sha256(body), request)).toMatchObject({ ok: false, code: "conflict" });
  });
});

describe("recusas no início (ST-5.1)", () => {
  const fail = async (input: Record<string, unknown>, actor: Actor = ownerActor): Promise<UploadFailure> => {
    const r = await up.startUpload(deps, actor, startInput(input), request);
    if (r.ok) throw new Error("devia ter sido recusado");
    return r;
  };

  it.each([
    [{ fileName: "programa.exe", mimeType: "application/x-msdownload" }],
    [{ fileName: "sem-extensao", mimeType: "" }],
    [{ fileName: "foto.png", mimeType: "video/mp4" }],
  ])("tipo %o → unsupported_type, sem registo", async (input) => {
    const count = Number((await owner.query(`SELECT count(*) FROM "FileObject" WHERE "organizationId" = $1`, [T.orgId])).rows[0].count);
    expect((await fail(input)).code).toBe("unsupported_type");
    expect(Number((await owner.query(`SELECT count(*) FROM "FileObject" WHERE "organizationId" = $1`, [T.orgId])).rows[0].count)).toBe(count);
  });

  it("um tipo retirado da política é recusado", async () => {
    await owner.query(`UPDATE "StoragePolicy" SET "allowedExtensions" = ARRAY['mp4','mov'] WHERE "organizationId" = $1`, [T.orgId]);
    try {
      expect(await fail({})).toMatchObject({ code: "unsupported_type", message: expect.stringContaining("mp4, mov") });
    } finally {
      await owner.query(`UPDATE "StoragePolicy" SET "allowedExtensions" = DEFAULT WHERE "organizationId" = $1`, [T.orgId]);
    }
  });

  it("acima do máximo por ficheiro (5 GB) → too_large; vazio → invalid_input", async () => {
    expect(await fail({ fileName: "master.mov", mimeType: "video/quicktime", sizeBytes: "5000000001" })).toEqual({ ok: false, code: "too_large", limitBytes: 5_000_000_000n });
    expect((await fail({ sizeBytes: "0" })).code).toBe("invalid_input");
  });

  it("D2: um cliente com file:upload envia no máximo 2 GB por ficheiro; a equipa mantém 5 GB", async () => {
    const client: Actor = { ...ownerActor, role: "CLIENT", grants: ["file:upload"] };
    expect(await fail({ fileName: "bruto.mov", mimeType: "video/quicktime", sizeBytes: "2000000001" }, client)).toEqual({ ok: false, code: "too_large", limitBytes: 2_000_000_000n });
    const team = await up.startUpload(deps, ownerActor, startInput({ fileName: "bruto.mov", mimeType: "video/quicktime", sizeBytes: "2000000001" }), request);
    expect(team.ok || team.code).not.toBe("too_large");
  });

  it("quota do projecto: o segundo envio que não cabe é recusado com o espaço livre", async () => {
    const t = await seedTenant(app, `uq-${id().slice(0, 6)}`);
    const a: Actor = { userId: t.ownerUserId, organizationId: t.orgId, role: "OWNER", grants: [] };
    await owner.query(`UPDATE "StoragePolicy" SET "projectQuotaBytes" = 1500 WHERE "organizationId" = $1`, [t.orgId]);
    ok(await up.startUpload(deps, a, startInput({ projectId: t.projectId }), request));
    expect(await fail({ projectId: t.projectId }, a)).toEqual({ ok: false, code: "quota", scope: "PROJECT", limitBytes: 1500n, freeBytes: 500n });
  });

  it("permissões e posse: sem file:upload → forbidden; projecto de outra organização → not_found; a Fotografia e conteúdo envia para qualquer projecto", async () => {
    expect((await fail({}, { ...ownerActor, role: "FINANCE_MANAGER" })).code).toBe("forbidden");
    expect((await fail({ projectId: other.projectId })).code).toBe("not_found");
    expect((await fail({ deliverableId: id() })).code).toBe("not_found");
    expect((await fail({ categoryId: id() })).code).toBe("not_found");

    const staffId = await newUser(owner, `staff-${id().slice(0, 6)}`);
    await insert(owner, "Membership", { id: id(), organizationId: T.orgId, userId: staffId, role: "CONTENT_MANAGER", updatedAt: new Date().toISOString() });
    const editor: Actor = { userId: staffId, organizationId: T.orgId, role: "CONTENT_MANAGER", grants: [] };
    // ADR-040: file:upload com âmbito total (o do antigo gestor de conteúdo); nenhum papel activo envia só nos
    // projectos atribuídos. Âmbito total decidido pelo responsável a 01/12.
    const started = ok(await up.startUpload(deps, editor, startInput(), request));
    // Só o autor continua o seu upload: para o OWNER, o upload do editor não existe.
    expect(await up.uploadStatus(deps, ownerActor, started.fileId)).toEqual({ ok: false, code: "not_found" });
    expect(await up.completeUpload(deps, ownerActor, started.fileId, sha256(png(1)), request)).toEqual({ ok: false, code: "not_found" });
    expect(await up.abortUpload(deps, ownerActor, started.fileId, request)).toEqual({ ok: false, code: "not_found" });
    ok(await up.abortUpload(deps, editor, started.fileId, request));
  });

  it("limites de frequência: acima do limite → rate_limited, sem tocar na base", async () => {
    const limited = { ...deps, limiter: { hit: async () => ({ allowed: false, retryAfterSeconds: 42 }) } };
    expect(await up.startUpload(limited, ownerActor, startInput(), request)).toEqual({ ok: false, code: "rate_limited", retryAfterSeconds: 42 });
  });

  it("limites no Redis real: o 31.º início no mesmo minuto é recusado", async () => {
    const { Redis } = await import("ioredis");
    const { RedisRateLimiter } = await import("@/infra/cache/rate-limiter");
    const redis = new Redis(inject("redisUrl"));
    try {
      const limiter = new RedisRateLimiter(redis);
      const key = `files:start:${id()}`;
      const results = [];
      for (let i = 0; i < 31; i++) results.push((await limiter.hit(key, 30, 60)).allowed);
      expect(results.filter(Boolean)).toHaveLength(30);
      expect(results[30]).toBe(false);
    } finally {
      redis.disconnect();
    }
  });
});

// Mapa das regras (fase 9): com o Redis em baixo, o limite falha fechado. O cliente tem as opções de
// src/infra/cache/redis.ts (sem fila offline): a chamada lança, o caso de uso não continua e a rota
// responde 503 («unavailable», ver tests/domain/download-route.test.ts), nunca sem limites.
describe("Redis em baixo: os limites falham fechados (ADR-016 §2.2, ADR-019 §2.2)", () => {
  async function deadRedisLimiter() {
    const { createServer } = await import("node:net");
    const port = await new Promise<number>((resolve) => {
      const srv = createServer().listen(0, "127.0.0.1", () => {
        const p = (srv.address() as { port: number }).port;
        srv.close(() => resolve(p)); // porta livre e fechada: nada responde
      });
    });
    const { Redis } = await import("ioredis");
    const { RedisRateLimiter } = await import("@/infra/cache/rate-limiter");
    const redis = new Redis(`redis://127.0.0.1:${port}`, { maxRetriesPerRequest: 2, enableOfflineQueue: false, lazyConnect: true, retryStrategy: () => null });
    return { limiter: new RedisRateLimiter(redis), close: () => redis.disconnect() };
  }

  it("o limitador lança em vez de deixar passar", async () => {
    const dead = await deadRedisLimiter();
    try {
      await expect(dead.limiter.hit(`files:start:${id()}`, 30, 60)).rejects.toThrow();
    } finally {
      dead.close();
    }
  });

  it("iniciar um envio com o Redis em baixo: lança e não cria nada na base", async () => {
    const dead = await deadRedisLimiter();
    const before = (await owner.query(`SELECT count(*) FROM "FileObject"`)).rows[0].count;
    try {
      await expect(up.startUpload({ ...deps, limiter: dead.limiter }, ownerActor, startInput(), request)).rejects.toThrow();
    } finally {
      dead.close();
    }
    expect((await owner.query(`SELECT count(*) FROM "FileObject"`)).rows[0].count).toBe(before);
  });
});

describe("partes e conclusão (ST-5.2)", () => {
  // Parte de 8 MiB (mínimo da política); multipart a partir de 32 MiB.
  const size = 6 * 8 * MiB + 12_345; // 7 partes, a última mais pequena

  it("multipart: lotes de URLs, partes em paralelo, retoma pelo estado, ETag composto e conclusão", async () => {
    const body = mp4(size);
    const started = ok(await up.startUpload(deps, ownerActor, startInput({ fileName: "bruto.mp4", mimeType: "video/mp4", sizeBytes: String(size) }), request));
    expect(started).toMatchObject({ mode: "multipart", partSizeBytes: String(8 * MiB), partCount: 7 });
    const part = (n: number) => body.subarray((n - 1) * 8 * MiB, Math.min(n * 8 * MiB, size));

    // Pedidos inválidos.
    expect(await up.requestPartUrls(deps, ownerActor, started.fileId, { parts: [{ partNumber: 8, md5: md5b64(part(1)) }] })).toMatchObject({ code: "invalid_input" });
    expect(await up.requestPartUrls(deps, ownerActor, started.fileId, { parts: [{ partNumber: 2, md5: md5b64(part(2)) }, { partNumber: 2, md5: md5b64(part(2)) }] })).toMatchObject({ code: "invalid_input" });

    // Envia 1, 3 e 5 (como se a ligação caísse a meio).
    const first = ok(await up.requestPartUrls(deps, ownerActor, started.fileId, { parts: [1, 3, 5].map((n) => ({ partNumber: n, md5: md5b64(part(n)) })) }));
    await Promise.all(first.urls.map(async (u) => expect((await put(u.url, part(u.partNumber), md5b64(part(u.partNumber)))).status).toBe(200)));
    expect(await up.completeUpload(deps, ownerActor, started.fileId, sha256(body), request)).toEqual({ ok: false, code: "incomplete", missingParts: [2, 4, 6, 7] });

    // Retoma: o estado diz o que o R2 tem, com o MD5 de cada parte.
    const status = ok(await up.uploadStatus(deps, ownerActor, started.fileId)) as UploadStatusResponse;
    expect(status.uploadedParts).toEqual([1, 3, 5].map((n) => ({ partNumber: n, etag: createHash("md5").update(part(n)).digest("hex") })));
    const rest = ok(await up.requestPartUrls(deps, ownerActor, started.fileId, { parts: [2, 4, 6, 7].map((n) => ({ partNumber: n, md5: md5b64(part(n)) })) }));
    await Promise.all(rest.urls.map(async (u) => expect((await put(u.url, part(u.partNumber), md5b64(part(u.partNumber)))).status).toBe(200)));

    expect(await up.completeUpload(deps, ownerActor, started.fileId, sha256(body), request)).toMatchObject({ ok: true, mimeType: "video/mp4" });
    const row = await fileRow(started.fileId);
    expect(row.etag).toMatch(/^[0-9a-f]{32}-7$/);
    expect((await head(started.fileId))?.sizeBytes).toBe(BigInt(size));
  });

  it("parte corrompida em trânsito: o R2 recusa-a (BadDigest) e nada fica como recebido", async () => {
    const body = mp4(33 * MiB);
    const started = ok(await up.startUpload(deps, ownerActor, startInput({ fileName: "b.mp4", mimeType: "video/mp4", sizeBytes: String(body.length) }), request));
    const p1 = body.subarray(0, 8 * MiB);
    const { urls } = ok(await up.requestPartUrls(deps, ownerActor, started.fileId, { parts: [{ partNumber: 1, md5: md5b64(p1) }] }));
    const corrupted = Buffer.from(p1);
    corrupted[1234]! ^= 0x01;
    expect((await put(urls[0]!.url, corrupted, md5b64(p1))).status).toBe(400);
    expect((ok(await up.uploadStatus(deps, ownerActor, started.fileId)) as UploadStatusResponse).uploadedParts).toEqual([]);
    ok(await up.abortUpload(deps, ownerActor, started.fileId, request));
  });

  it("cancelar: multipart abortado no R2, ABORTED, reserva libertada, sem URLs depois", async () => {
    const before = await usage("PROJECT", T.projectId);
    const body = mp4(40 * MiB);
    const started = ok(await up.startUpload(deps, ownerActor, startInput({ fileName: "c.mp4", mimeType: "video/mp4", sizeBytes: String(body.length) }), request));
    const { urls } = ok(await up.requestPartUrls(deps, ownerActor, started.fileId, { parts: [{ partNumber: 1, md5: md5b64(body.subarray(0, 8 * MiB)) }] }));
    expect((await put(urls[0]!.url, body.subarray(0, 8 * MiB), md5b64(body.subarray(0, 8 * MiB)))).status).toBe(200);
    expect(await up.abortUpload(deps, ownerActor, started.fileId, request)).toEqual({ ok: true, status: "ABORTED" });
    expect(await up.abortUpload(deps, ownerActor, started.fileId, request)).toEqual({ ok: true, status: "ABORTED" }); // idempotente
    expect((await fileRow(started.fileId)).status).toBe("ABORTED");
    expect(await usage("PROJECT", T.projectId)).toEqual(before);
    expect(await up.requestPartUrls(deps, ownerActor, started.fileId, { parts: [{ partNumber: 2, md5: md5b64(body.subarray(0, 1)) }] })).toMatchObject({ code: "conflict" });
    // O id do multipart já não existe no R2.
    const { multipart_upload_id } = (await owner.query(`SELECT "multipartUploadId" AS multipart_upload_id FROM "FileObject" WHERE id = $1`, [started.fileId])).rows[0];
    await expect(deps.storage.listParts({ key: `org/${T.orgId}/files/${started.fileId}`, uploadId: multipart_upload_id })).rejects.toMatchObject({ code: "not_found" });
    expect((await accessLog(started.fileId)).map((l) => l.action)).toEqual(["UPLOAD_STARTED", "UPLOAD_ABORTED"]);
  });

  it("ETag do objecto concluído diferente do composto das partes: recusado e apagado", async () => {
    const body = mp4(33 * MiB);
    // Um armazenamento que, ao concluir, devolve outro ETag (objecto montado com outras partes).
    const lying = Object.create(deps.storage, { completeMultipartUpload: { value: async () => `${"0".repeat(32)}-5` } }) as UploadDeps["storage"];
    const d = { ...deps, storage: lying };
    const started = ok(await up.startUpload(d, ownerActor, startInput({ fileName: "e.mp4", mimeType: "video/mp4", sizeBytes: String(body.length) }), request));
    const parts = Array.from({ length: started.partCount }, (_, i) => body.subarray(i * 8 * MiB, Math.min((i + 1) * 8 * MiB, body.length)));
    const { urls } = ok(await up.requestPartUrls(d, ownerActor, started.fileId, { parts: parts.map((p, i) => ({ partNumber: i + 1, md5: md5b64(p) })) }));
    for (const u of urls) expect((await put(u.url, parts[u.partNumber - 1]!, md5b64(parts[u.partNumber - 1]!))).status).toBe(200);
    expect(await up.completeUpload(d, ownerActor, started.fileId, sha256(body), request)).toEqual({ ok: false, code: "rejected", reason: up.REJECT_REASONS.etag });
    expect((await fileRow(started.fileId)).status).toBe("FAILED");
  });

  it("a base só conclui um upload em curso: a segunda conclusão devolve false e não regista nada", async () => {
    const started = ok(await up.startUpload(deps, ownerActor, startInput(), request));
    const result = { etag: "9e107d9d372bb6826bd81d3542a419d6", sha256: "a".repeat(64), mimeType: "image/png", kind: "PHOTO" as const };
    expect(await deps.store.complete(ownerActor, started.fileId, result, request)).toBe(true);
    expect(await deps.store.complete(ownerActor, started.fileId, result, request)).toBe(false);
    expect(await deps.store.abort(ownerActor, started.fileId, request)).toBe(false);
    expect((await accessLog(started.fileId)).map((l) => l.action)).toEqual(["UPLOAD_STARTED", "UPLOAD_COMPLETED"]);
  });

  it("duas conclusões ao mesmo tempo: um só COMPLETED e um só registo de conclusão", async () => {
    const body = png(3000);
    const started = ok(await up.startUpload(deps, ownerActor, startInput({ sizeBytes: "3000" }), request));
    const { urls } = ok(await up.requestPartUrls(deps, ownerActor, started.fileId, { parts: [{ partNumber: 1, md5: md5b64(body) }] }));
    await put(urls[0]!.url, body, md5b64(body));
    const results = await Promise.all([1, 2, 3].map(() => up.completeUpload(deps, ownerActor, started.fileId, sha256(body), request)));
    expect(results.some((r) => r.ok)).toBe(true);
    for (const r of results) if (!r.ok) expect(r.code).toBe("conflict");
    expect((await accessLog(started.fileId)).filter((l) => l.action === "UPLOAD_COMPLETED")).toHaveLength(1);
  });
});

describe("uploads abandonados (ARQ §5.6)", () => {
  it("passadas 24 h: sem URLs novos; a limpeza aborta no R2, marca ABORTED e liberta a reserva", async () => {
    const t = await seedTenant(app, `ua-${id().slice(0, 6)}`);
    const a: Actor = { userId: t.ownerUserId, organizationId: t.orgId, role: "OWNER", grants: [] };
    const body = mp4(40 * MiB);
    const started = ok(await up.startUpload(deps, a, startInput({ projectId: t.projectId, fileName: "d.mp4", mimeType: "video/mp4", sizeBytes: String(body.length) }), request));
    const later = { ...deps, clock: { now: () => new Date(Date.now() + 25 * 3600_000) } };
    expect(await up.requestPartUrls(later, a, started.fileId, { parts: [{ partNumber: 1, md5: md5b64(body.subarray(0, 8 * MiB)) }] })).toMatchObject({ code: "conflict" });
    expect((await usage("PROJECT", t.projectId)).reservedBytes).toBe(String(body.length));

    const { PrismaUploadCleanupStore } = await import("@/infra/storage/upload-store");
    const { db } = await import("@/infra/db/prisma");
    const cleanup = { store: new PrismaUploadCleanupStore(db), storage: deps.storage, clock: later.clock };
    const results = await up.cleanupAbandonedUploads(cleanup);
    expect(results.find((r) => r.organizationId === t.orgId)).toEqual({ organizationId: t.orgId, aborted: 1, failed: 0 });
    expect((await fileRow(started.fileId)).status).toBe("ABORTED");
    expect(await usage("PROJECT", t.projectId)).toEqual({ usedBytes: "0", reservedBytes: "0" });
    expect((await accessLog(started.fileId)).at(-1)).toEqual({ action: "UPLOAD_ABORTED", reason: expect.stringMatching(/^abandonado/), userId: null });
    const audit = await owner.query(`SELECT "actorType", "actorId" FROM "AuditLog" WHERE "entityId" = $1 AND action = 'file.upload.abandon'`, [started.fileId]);
    expect(audit.rows).toEqual([{ actorType: "CRON", actorId: null }]);
    // Sem nada abandonado, não faz nada; um upload recente nunca é tocado.
    const fresh = ok(await up.startUpload(deps, a, startInput({ projectId: t.projectId }), request));
    expect((await up.cleanupAbandonedUploads({ ...cleanup, clock: { now: () => new Date() } })).find((r) => r.organizationId === t.orgId)).toMatchObject({ aborted: 0 });
    expect((await fileRow(fresh.fileId)).status).toBe("PENDING");
  });
});

describe("registos sem assinaturas nem credenciais (ST-8.2)", () => {
  it("nenhum FileAccessLog nem AuditLog contém um URL assinado ou a chave secreta", async () => {
    const rows = await owner.query(`SELECT coalesce(reason, '') AS t FROM "FileAccessLog" UNION ALL SELECT coalesce(after::text, '') || coalesce(before::text, '') FROM "AuditLog"`);
    const text = rows.rows.map((r: { t: string }) => r.t).join("\n");
    expect(text).not.toMatch(/x-amz-(signature|credential)/i);
    expect(text).not.toContain(inject("s3SecretKey"));
    expect(text).not.toContain(inject("s3AccessKey"));
  });
});

// ── Motor do browser contra os casos de uso e o S3 ──────────────────────────────────────────────

/** A API do browser, mas chamando os casos de uso; as recusas viram ApiError como na rota. */
function apiFor(actor: Actor, d: UploadDeps = deps): UploadApi & { calls: Record<string, number> } {
  const calls: Record<string, number> = { start: 0, status: 0, partUrls: 0, complete: 0, abort: 0 };
  const unwrap = <T,>(r: UploadResult<T>): T => {
    if (r.ok) return r;
    const f = failureResponse(r);
    throw new ApiError(f.status, f.body as UploadErrorResponse);
  };
  return {
    calls,
    start: async (input) => { calls.start!++; return unwrap(await up.startUpload(d, actor, input, request)); },
    status: async (fileId) => { calls.status!++; return unwrap(await up.uploadStatus(d, actor, fileId)); },
    partUrls: async (fileId, parts) => { calls.partUrls!++; return unwrap(await up.requestPartUrls(d, actor, fileId, { parts: [...parts] })); },
    complete: async (fileId, sha) => { calls.complete!++; return unwrap(await up.completeUpload(d, actor, fileId, sha, request)); },
    abort: async (fileId) => { calls.abort!++; unwrap(await up.abortUpload(d, actor, fileId, request)); },
  };
}

function source(name: string, data: Buffer, type = ""): FileSource {
  return { name, size: data.length, type, bytes: async (s, e) => data.subarray(s, e), body: (s, e) => data.subarray(s, e) };
}

/** PUT por fetch, com contagem, concorrência máxima e falhas injectáveis. */
function sender(opts: { fail?: (n: number, attempt: number) => "network" | "corrupt" | "stop" | null; onStop?: () => void } = {}) {
  const attempts = new Map<string, number>();
  const state = { puts: 0, active: 0, maxActive: 0, parts: [] as number[] };
  const s: PartSender = {
    async put(url, body, contentMd5, onProgress, signal) {
      const n = Number(new URL(url).searchParams.get("partNumber") ?? "1");
      const attempt = (attempts.get(String(n)) ?? 0) + 1;
      attempts.set(String(n), attempt);
      const mode = opts.fail?.(n, attempt) ?? null;
      if (mode === "stop") { opts.onStop?.(); throw new PutError(null); }
      if (mode === "network") throw new PutError(null);
      state.active++;
      state.maxActive = Math.max(state.maxActive, state.active);
      try {
        let bytes = new Uint8Array(body as Uint8Array);
        if (mode === "corrupt") { bytes = new Uint8Array(bytes); bytes[0]! ^= 0xff; }
        const res = await fetch(url, { method: "PUT", body: bytes, headers: { "content-md5": contentMd5 }, signal });
        if (!res.ok) throw new PutError(res.status);
        state.puts++;
        state.parts.push(n);
        onProgress(bytes.length);
      } finally {
        state.active--;
      }
    },
  };
  return { s, state };
}

const noSleep = async () => undefined;

describe("motor de envio do browser (ST-5.2, ST-5.3)", () => {
  const size = 6 * 8 * MiB + 777; // 7 partes

  it("envia em paralelo com limite, pede URLs em lotes, conclui e reporta progresso", async () => {
    const data = mp4(size);
    const api = apiFor(ownerActor);
    const { s, state } = sender();
    const progress: number[] = [];
    const r = await uploadFile(source("cena.mp4", data, "video/mp4"), api, s, {
      target: { projectId: T.projectId }, concurrency: 3, signal: new AbortController().signal, sleep: noSleep,
      onProgress: (p) => progress.push(p.sentBytes),
    });
    expect(r.mimeType).toBe("video/mp4");
    expect(state.puts).toBe(7);
    expect(state.maxActive).toBeLessThanOrEqual(3);
    expect(api.calls.partUrls).toBeLessThanOrEqual(7);
    expect(progress.at(-1)).toBe(size);
    expect((await fileRow(r.fileId)).checksumSha256).toBe(sha256(data));
  });

  it("interrupção e retoma: a segunda execução só envia as partes que faltam", async () => {
    const data = mp4(size);
    const controller = new AbortController();
    let fileId = "";
    const first = sender({ fail: (n) => (n === 4 ? "stop" : null), onStop: () => controller.abort() });
    await expect(uploadFile(source("longo.mp4", data), apiFor(ownerActor), first.s, {
      target: { projectId: T.projectId }, concurrency: 1, signal: controller.signal, sleep: noSleep, onStarted: (fid) => { fileId = fid; },
    })).rejects.toThrow();
    expect(first.state.parts).toEqual([1, 2, 3]);
    expect((await fileRow(fileId)).status).toBe("UPLOADING");

    const second = sender();
    const r = await uploadFile(source("longo.mp4", data), apiFor(ownerActor), second.s, {
      resumeFileId: fileId, concurrency: 2, signal: new AbortController().signal, sleep: noSleep,
    });
    expect(r.fileId).toBe(fileId);
    expect(second.state.parts.sort()).toEqual([4, 5, 6, 7]);
    expect((await fileRow(fileId)).checksumSha256).toBe(sha256(data));
  });

  it("retomar com outro ficheiro do mesmo tamanho reenvia as partes diferentes (nunca mistura)", async () => {
    const original = mp4(size);
    const controller = new AbortController();
    let fileId = "";
    await expect(uploadFile(source("x.mp4", original), apiFor(ownerActor), sender({ fail: (n) => (n === 3 ? "stop" : null), onStop: () => controller.abort() }).s, {
      target: { projectId: T.projectId }, concurrency: 1, signal: controller.signal, sleep: noSleep, onStarted: (fid) => { fileId = fid; },
    })).rejects.toThrow();
    const replacement = mp4(size);
    const second = sender();
    await uploadFile(source("x.mp4", replacement), apiFor(ownerActor), second.s, { resumeFileId: fileId, concurrency: 2, signal: new AbortController().signal, sleep: noSleep });
    expect(second.state.parts.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect((await head(fileId))?.etag).toBe((await fileRow(fileId)).etag);
    expect((await fileRow(fileId)).checksumSha256).toBe(sha256(replacement));
  });

  it("falhas de rede e uma parte corrompida em trânsito: repete e conclui", async () => {
    const data = mp4(size);
    const { s, state } = sender({ fail: (n, attempt) => (n === 2 && attempt <= 2 ? "network" : n === 5 && attempt === 1 ? "corrupt" : null) });
    const r = await uploadFile(source("rede.mp4", data), apiFor(ownerActor), s, { target: { projectId: T.projectId }, concurrency: 2, signal: new AbortController().signal, sleep: noSleep });
    expect((await fileRow(r.fileId)).status).toBe("COMPLETED");
    expect(state.puts).toBe(7);
  });

  it("o ficheiro muda no disco a meio: pára com a mensagem certa", async () => {
    const data = mp4(size);
    let changed = false;
    const changing: FileSource = {
      ...source("muda.mp4", data),
      bytes: async (s, e) => (changed ? randomBytes(e - s) : data.subarray(s, e)),
    };
    // O R2 recusa a parte 1 (BadDigest) e, entretanto, o ficheiro no disco já é outro.
    const err = await uploadFile(changing, apiFor(ownerActor), sender({ fail: (n, attempt) => (n === 1 && attempt === 1 ? ((changed = true), "corrupt") : null) }).s, {
      target: { projectId: T.projectId }, concurrency: 1, signal: new AbortController().signal, sleep: noSleep,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UploadFailedError);
    expect((err as Error).message).toMatch(/mudou/);
  });

  it("uma recusa do servidor chega como ApiError com a mensagem para a pessoa", async () => {
    const err = await uploadFile(source("x.exe", randomBytes(10)), apiFor(ownerActor), sender().s, { target: { projectId: T.projectId }, concurrency: 1, signal: new AbortController().signal })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(415);
  });
});

// ── Fase 7 (ST-7.3): nova versão de um ficheiro ─────────────────────────────────────────────────

describe("nova versão (ST-7.3, D3)", () => {
  const versionRow = async (fileId: string) => (await owner.query(`SELECT "versionOfId", version, "projectId", "categoryId", "deliverableId" FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];

  it("aponta para a primeira, numera em sequência, herda a categoria e regista VERSION_ADDED; cada versão conta na quota", async () => {
    const p = id();
    await insert(owner, "Project", { id: p, organizationId: T.orgId, clientId: T.clientId, code: `V-${p.slice(0, 6)}`, name: "Versões", type: "PHOTOGRAPHY", updatedAt: new Date().toISOString() });
    const v1 = (await singleUpload(ownerActor, png(1200), { projectId: p, fileName: "capa.png" })).started.fileId;
    const cat = (await owner.query(`SELECT id FROM "FileCategory" WHERE "organizationId" = $1 AND slug = 'raw'`, [T.orgId])).rows[0].id as string;
    await owner.query(`UPDATE "FileObject" SET "categoryId" = $2 WHERE id = $1`, [v1, cat]);

    const second = await singleUpload(ownerActor, png(800), { projectId: p, fileName: "capa revista.png", replacesFileId: v1 });
    expect(second.result.ok).toBe(true);
    const v2 = second.started.fileId;
    expect(await versionRow(v2)).toMatchObject({ versionOfId: v1, version: 2, projectId: p, categoryId: cat, deliverableId: null });
    expect((await accessLog(v2)).map((e) => e.action)).toEqual(["UPLOAD_STARTED", "UPLOAD_COMPLETED", "VERSION_ADDED"]);

    // A partir da v2 continua no mesmo grupo (aponta sempre para a primeira).
    const v3 = (await singleUpload(ownerActor, png(500), { projectId: p, fileName: "capa.png", replacesFileId: v2 })).started.fileId;
    expect(await versionRow(v3)).toMatchObject({ versionOfId: v1, version: 3 });
    expect((await usage("PROJECT", p)).usedBytes).toBe(String(1200 + 800 + 500));

    // Um envio cancelado gasta o número: o seguinte é o 5, nunca reutiliza o 4.
    const cancelled = ok(await up.startUpload(deps, ownerActor, startInput({ projectId: p, replacesFileId: v1 }), request));
    expect((await versionRow(cancelled.fileId)).version).toBe(4);
    ok(await up.abortUpload(deps, ownerActor, cancelled.fileId, request));
    const v5 = ok(await up.startUpload(deps, ownerActor, startInput({ projectId: p, replacesFileId: v3 }), request));
    expect((await versionRow(v5.fileId)).version).toBe(5);
  });

  it("recusas: sem file:update → forbidden; outro projecto, outra organização, eliminado ou pendente → not_found; com entregável → invalid_input", async () => {
    const v1 = (await singleUpload(ownerActor, png(300), { fileName: "logo.png" })).started.fileId;
    const fail = async (input: Record<string, unknown>, actor: Actor = ownerActor) => {
      const r = await up.startUpload(deps, actor, startInput(input), request);
      return r.ok ? "ok" : r.code;
    };
    const editorId = await newUser(owner, `ed-${id().slice(0, 6)}`);
    await insert(owner, "Membership", { id: id(), organizationId: T.orgId, userId: editorId, role: "CONTENT_MANAGER", updatedAt: new Date().toISOString() });
    await insert(owner, "ProjectAssignment", { id: id(), organizationId: T.orgId, projectId: T.projectId, userId: editorId, assignedById: T.ownerUserId });
    const editor: Actor = { userId: editorId, organizationId: T.orgId, role: "CONTENT_MANAGER", grants: [] };
    expect(await fail({}, editor)).toBe("ok"); // envia ficheiros novos…
    expect(await fail({ replacesFileId: v1 }, editor)).toBe("forbidden"); // …mas não substitui (file:update)

    const otherFile = (await singleUpload({ userId: other.ownerUserId, organizationId: other.orgId, role: "OWNER", grants: [] }, png(300), { projectId: other.projectId })).started.fileId;
    expect(await fail({ replacesFileId: otherFile })).toBe("not_found");
    const p2 = id();
    await insert(owner, "Project", { id: p2, organizationId: T.orgId, clientId: T.clientId, code: `V2-${p2.slice(0, 6)}`, name: "Outro", type: "PHOTOGRAPHY", updatedAt: new Date().toISOString() });
    expect(await fail({ projectId: p2, replacesFileId: v1 })).toBe("not_found");
    const pending = ok(await up.startUpload(deps, ownerActor, startInput(), request)).fileId;
    expect(await fail({ replacesFileId: pending })).toBe("not_found");
    expect(await fail({ replacesFileId: v1, deliverableId: id() })).toBe("invalid_input");
    await owner.query(`UPDATE "FileObject" SET "deletedAt" = now(), "purgeAt" = now() + interval '30 days' WHERE id = $1`, [v1]);
    expect(await fail({ replacesFileId: v1 })).toBe("not_found");
  });
});
