// Fase 5 no bucket real (ST-5.1, ST-5.2): os casos de uso do upload e o motor do browser contra o R2,
// com a base substituída por um registo em memória (o comportamento da base está provado em
// tests/db/uploads.test.ts). Prova o que só o R2 pode provar: o fluxo inteiro (início, URLs por
// parte, PUT com Content-MD5 e Origin do site, retoma por ListParts, conclusão com ETag composto,
// leitura dos primeiros bytes) e as recusas (formato, cancelamento) a apagarem o que ficou.
//
// Cria objectos em org/org_r2proof01/files/ e apaga-os no fim. Custo: ~20 MiB e algumas dezenas de
// operações, dentro do escalão gratuito.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { NewUpload, UploadOptionsView, UploadRecord, UploadStore } from "@/application/storage/ports";
import type { UploadDeps, UploadResult } from "@/application/storage/upload";
import type { UploadErrorResponse } from "@/application/storage/upload-contract";
import { ApiError, type FileSource, type PartSender, PutError, type UploadApi, uploadFile } from "@/app/admin/_upload/engine";
import { failureResponse } from "@/app/api/files/_lib/request-rules";
import type { Actor } from "@/domain/identity/authorization";
import { DEFAULT_STORAGE_POLICY } from "@/domain/storage/storage-policy";
import { R2ObjectStorage } from "@/infra/storage/r2-storage";

const env = process.env;
const configured = Boolean(env.R2_FILES_ENDPOINT && env.R2_FILES_BUCKET && env.R2_FILES_ACCESS_KEY_ID && env.R2_FILES_SECRET_ACCESS_KEY);
const SITE_ORIGIN = "https://versaodigitallda.com";
const MiB = 1024 * 1024;
const ORG = "org_r2proof01";

const storage = new R2ObjectStorage(configured
  ? { endpoint: env.R2_FILES_ENDPOINT!, bucket: env.R2_FILES_BUCKET!, accessKeyId: env.R2_FILES_ACCESS_KEY_ID!, secretAccessKey: env.R2_FILES_SECRET_ACCESS_KEY! }
  : { endpoint: "https://invalido.example", bucket: "nenhum", accessKeyId: "x", secretAccessKey: "x" });

const actor: Actor = { userId: "user_r2proof01", organizationId: ORG, role: "OWNER", grants: [] };

/** O mesmo contrato da base, em memória: estados condicionais, como o PrismaUploadStore. */
class MemoryStore implements UploadStore {
  readonly rows = new Map<string, UploadRecord & { log: string[] }>();
  async policy() {
    // Multipart a partir de 8 MiB para a prova caber em ~20 MiB.
    return { ...DEFAULT_STORAGE_POLICY, multipartThresholdBytes: 8n * BigInt(MiB) };
  }
  async uploadTarget() { return { projectId: "proj_r2proof01", clientId: "client_r2proof01" }; }
  async versionTarget() { return null; }
  async createPending(_: Actor, u: NewUpload) {
    this.rows.set(u.id, {
      id: u.id, projectId: u.projectId, storageKey: u.storageKey, fileName: u.fileName, sizeBytes: u.sizeBytes, status: "PENDING",
      multipartUploadId: null, partSizeBytes: u.partSizeBytes, etag: null, mimeType: u.mimeType, uploadedAt: new Date(), log: ["UPLOAD_STARTED"],
    });
  }
  async setMultipartUploadId(_: Actor, id: string, uploadId: string) { this.patch(id, { multipartUploadId: uploadId }); }
  async find(_: Actor, id: string) { return this.rows.get(id) ?? null; }
  async markUploading(_: Actor, id: string) { if (this.rows.get(id)?.status === "PENDING") this.patch(id, { status: "UPLOADING" }); }
  async complete(_: Actor, id: string, r: { etag: string; mimeType: string }) { return this.transition(id, "COMPLETED", "UPLOAD_COMPLETED", { etag: r.etag, mimeType: r.mimeType }); }
  async reject(_: Actor, id: string, reason: string) { this.transition(id, "FAILED", `UPLOAD_REJECTED ${reason}`); }
  async abort(_: Actor, id: string) { return this.transition(id, "ABORTED", "UPLOAD_ABORTED"); }
  async openUploads() { return []; }
  async uploadOptions(): Promise<UploadOptionsView> { return { projects: [], categories: [], recent: [] }; }
  private patch(id: string, p: Partial<UploadRecord>) { const r = this.rows.get(id)!; this.rows.set(id, { ...r, ...p }); }
  private transition(id: string, status: UploadRecord["status"], log: string, p: Partial<UploadRecord> = {}): boolean {
    const r = this.rows.get(id);
    if (!r || (r.status !== "PENDING" && r.status !== "UPLOADING")) return false;
    this.rows.set(id, { ...r, ...p, status, log: [...r.log, log] });
    return true;
  }
}

const store = new MemoryStore();
const deps: UploadDeps = {
  store, storage, limiter: { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
  ids: { newId: () => `file_${randomUUID()}` }, clock: { now: () => new Date() },
};
const request = { ip: null, userAgent: "r2-real-proof" };

afterAll(async () => {
  for (const r of store.rows.values()) {
    if (r.multipartUploadId) await storage.abortMultipartUpload({ key: r.storageKey, uploadId: r.multipartUploadId }).catch(() => undefined);
    await storage.delete(r.storageKey).catch(() => undefined);
  }
  for (const r of store.rows.values()) expect(await storage.head(r.storageKey)).toBeNull();
});

const api: UploadApi = {
  start: async (input) => unwrap(await (await import("@/application/storage/upload")).startUpload(deps, actor, input, request)),
  status: async (id) => unwrap(await (await import("@/application/storage/upload")).uploadStatus(deps, actor, id)),
  partUrls: async (id, parts) => unwrap(await (await import("@/application/storage/upload")).requestPartUrls(deps, actor, id, { parts: [...parts] })),
  complete: async (id, sha) => unwrap(await (await import("@/application/storage/upload")).completeUpload(deps, actor, id, sha, request)),
  abort: async (id) => { unwrap(await (await import("@/application/storage/upload")).abortUpload(deps, actor, id, request)); },
};
function unwrap<T>(r: UploadResult<T>): T {
  if (r.ok) return r;
  const f = failureResponse(r);
  throw new ApiError(f.status, f.body as UploadErrorResponse);
}

/** PUT como o browser do site: com Origin e Content-MD5; regista as partes enviadas. */
function siteSender(stopAt?: { part: number; abort: () => void }) {
  const sent: number[] = [];
  const s: PartSender = {
    async put(url, body, contentMd5, onProgress, signal) {
      const n = Number(new URL(url).searchParams.get("partNumber") ?? "1");
      if (stopAt && n === stopAt.part && !sent.includes(-n)) { sent.push(-n); stopAt.abort(); throw new PutError(null); }
      expect(new URL(url).host).toMatch(/\.r2\.cloudflarestorage\.com$/);
      const res = await fetch(url, { method: "PUT", body: new Uint8Array(body as Uint8Array), headers: { "content-md5": contentMd5, origin: SITE_ORIGIN }, signal });
      if (!res.ok) throw new PutError(res.status);
      expect(res.headers.get("access-control-allow-origin")).toBe(SITE_ORIGIN);
      sent.push(n);
      onProgress((body as Uint8Array).length);
    },
  };
  return { s, sent };
}

const source = (name: string, data: Buffer): FileSource => ({ name, size: data.length, type: "", bytes: async (a, b) => data.subarray(a, b), body: (a, b) => data.subarray(a, b) });
const mp4 = (size: number) => {
  const b = randomBytes(size);
  Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x32]).copy(b, 0);
  return b;
};
const png = (size: number) => { const b = randomBytes(size); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0); return b; };

describe.skipIf(!configured)("R2 real: uploads da aplicação (fase 5)", () => {
  it("envio único: PUT do site directo ao R2, conclusão com ETag = MD5 e tipo confirmado", async () => {
    const data = png(300_000);
    const { s, sent } = siteSender();
    const r = await uploadFile(source("capa.png", data), api, s, { target: { projectId: "proj_r2proof01" }, concurrency: 2, signal: new AbortController().signal });
    expect(r.mimeType).toBe("image/png");
    expect(sent).toEqual([1]);
    const row = store.rows.get(r.fileId)!;
    expect(row).toMatchObject({ status: "COMPLETED", etag: createHash("md5").update(data).digest("hex") });
    expect(row.storageKey).toBe(`org/${ORG}/files/${r.fileId}`);
  });

  it("multipart com interrupção e retoma: a segunda execução só envia o que falta; ETag composto", async () => {
    const data = mp4(2 * 8 * MiB + 4321); // 3 partes de 8 MiB
    const controller = new AbortController();
    let fileId = "";
    const first = siteSender({ part: 2, abort: () => controller.abort() });
    await expect(uploadFile(source("bruto.mp4", data), api, first.s, {
      target: { projectId: "proj_r2proof01" }, concurrency: 1, signal: controller.signal, onStarted: (id) => { fileId = id; },
    })).rejects.toThrow();
    expect(first.sent.filter((n) => n > 0)).toEqual([1]);

    const second = siteSender();
    const r = await uploadFile(source("bruto.mp4", data), api, second.s, { resumeFileId: fileId, concurrency: 2, signal: new AbortController().signal });
    expect(second.sent.sort()).toEqual([2, 3]);
    expect(store.rows.get(r.fileId)).toMatchObject({ status: "COMPLETED", etag: expect.stringMatching(/^[0-9a-f]{32}-3$/) });
    expect((await storage.head(store.rows.get(r.fileId)!.storageKey))?.sizeBytes).toBe(BigInt(data.length));
  });

  it("conteúdo que não corresponde à extensão: recusado e apagado do R2", async () => {
    const err = await uploadFile(source("falso.mp4", randomBytes(5000)), api, siteSender().s, { target: { projectId: "proj_r2proof01" }, concurrency: 1, signal: new AbortController().signal })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(422);
    const row = [...store.rows.values()].find((x) => x.fileName === "falso.mp4")!;
    expect(row.status).toBe("FAILED");
    expect(await storage.head(row.storageKey)).toBeNull();
  });

  it("cancelar um multipart: abortado no R2 (ListParts deixa de o conhecer)", async () => {
    const started = unwrap(await (await import("@/application/storage/upload")).startUpload(deps, actor, { projectId: "proj_r2proof01", fileName: "c.mp4", sizeBytes: String(9 * MiB), mimeType: "video/mp4" }, request));
    const row = store.rows.get(started.fileId)!;
    expect(row.multipartUploadId).toBeTruthy();
    await api.abort(started.fileId);
    expect(store.rows.get(started.fileId)!.status).toBe("ABORTED");
    await expect(storage.listParts({ key: row.storageKey, uploadId: row.multipartUploadId! })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe.runIf(!configured)("R2 real: uploads", () => {
  it("sem R2_FILES_* não há nada para provar (só corre no servidor)", () => {
    expect(configured).toBe(false);
  });
});
