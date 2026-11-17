// ST-2.1, prova no bucket real (ADR-016 §5.1). Não corre no `npm test` nem no CI: só no servidor,
// dentro de um contentor descartável que recebe as 4 variáveis R2_FILES_* pelo nome (nunca pelo
// valor) e o nome do bucket das cópias. Ver docs/operations/r2-real-bucket-proof.md.
//
// Cria objectos de teste em org/org_r2proof01/files/ e apaga-os no fim. Custo: algumas dezenas de
// operações e ~11 MiB transferidos, dentro do escalão gratuito.
import { createHash, randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { StorageError } from "@/application/storage/ports";
import { attachmentDisposition } from "@/domain/storage/download-name";
import { compositeEtag } from "@/domain/storage/integrity";
import { objectKey } from "@/domain/storage/object-key";
import { R2ObjectStorage } from "@/infra/storage/r2-storage";

const env = process.env;
const configured = Boolean(env.R2_FILES_ENDPOINT && env.R2_FILES_BUCKET && env.R2_FILES_ACCESS_KEY_ID && env.R2_FILES_SECRET_ACCESS_KEY);
const SITE_ORIGIN = "https://versaodigitallda.com";
const MiB = 1024 * 1024;

const config = {
  endpoint: env.R2_FILES_ENDPOINT ?? "", bucket: env.R2_FILES_BUCKET ?? "",
  accessKeyId: env.R2_FILES_ACCESS_KEY_ID ?? "", secretAccessKey: env.R2_FILES_SECRET_ACCESS_KEY ?? "",
};
const storage = new R2ObjectStorage(configured ? config : { ...config, endpoint: "https://invalido.example", bucket: "nenhum", accessKeyId: "x", secretAccessKey: "x" });

const created = new Set<string>();
const uploads: { key: string; uploadId: string }[] = [];
const md5 = (body: Uint8Array, encoding: "base64" | "hex") => createHash("md5").update(body).digest(encoding);
const newKey = () => {
  const key = objectKey("org_r2proof01", `file_${randomBytes(8).toString("hex")}`);
  created.add(key);
  return key;
};

function put(url: string, body: Uint8Array, contentMd5?: string, origin?: string): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/octet-stream" };
  if (contentMd5) headers["content-md5"] = contentMd5;
  if (origin) headers.origin = origin;
  return fetch(url, { method: "PUT", body: new Uint8Array(body), headers });
}

/** Recusa por resposta (403/400) ou por ligação fechada antes de ler o corpo. */
async function putRefused(url: string, body: Uint8Array, contentMd5?: string): Promise<number | "reset"> {
  try {
    return (await put(url, body, contentMd5)).status;
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code;
    if (code === "ECONNRESET" || code === "EPIPE" || code === "UND_ERR_SOCKET") return "reset";
    throw error;
  }
}

async function errorOf(promise: Promise<unknown>): Promise<StorageError> {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(StorageError);
  return error as StorageError;
}

async function uploadSmall(body: Uint8Array): Promise<string> {
  const key = newKey();
  const url = await storage.presignPut({ key, contentLength: BigInt(body.length), contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
  expect((await put(url, body, md5(body, "base64"))).status).toBe(200);
  return key;
}

afterAll(async () => {
  if (!configured) return;
  for (const u of uploads) await storage.abortMultipartUpload(u).catch(() => undefined);
  for (const key of created) await storage.delete(key);
  // Nada fica para trás.
  for (const key of created) expect(await storage.head(key)).toBeNull();
});

describe.skipIf(!configured)("R2 real: envio único (Content-Length e Content-MD5 assinados)", () => {
  it("o corpo certo é aceite; HEAD confirma tamanho e MD5", async () => {
    const body = randomBytes(1000);
    const key = newKey();
    const url = await storage.presignPut({ key, contentLength: 1000n, contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    expect(new URL(url).hostname.endsWith(".r2.cloudflarestorage.com")).toBe(true);
    expect(new URL(url).searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual(expect.arrayContaining(["content-length", "content-md5", "host"]));
    expect((await put(url, body, md5(body, "base64"))).status).toBe(200);
    expect(await storage.head(key)).toEqual({ sizeBytes: 1000n, etag: md5(body, "hex") });
  });

  it("um corpo maior do que o assinado é recusado e nada fica guardado", async () => {
    const body = randomBytes(1000);
    const key = newKey();
    const url = await storage.presignPut({ key, contentLength: 1000n, contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    expect([403, "reset"]).toContain(await putRefused(url, Buffer.concat([body, Buffer.from("x")]), md5(body, "base64")));
    expect(await storage.head(key)).toBeNull();
  });

  it("outro Content-MD5, ou nenhum, é recusado", async () => {
    const body = randomBytes(1000);
    const other = randomBytes(1000);
    const key = newKey();
    const url = await storage.presignPut({ key, contentLength: 1000n, contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    expect([403, "reset"]).toContain(await putRefused(url, other, md5(other, "base64")));
    expect([403, "reset"]).toContain(await putRefused(url, body));
    expect(await storage.head(key)).toBeNull();
  });

  it("mesmo tamanho, MD5 assinado, conteúdo diferente → 400 BadDigest", async () => {
    const body = randomBytes(1000);
    const key = newKey();
    const url = await storage.presignPut({ key, contentLength: 1000n, contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    const res = await put(url, randomBytes(1000), md5(body, "base64"));
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/BadDigest/);
    expect(await storage.head(key)).toBeNull();
  });

  it("um URL expirado é recusado", async () => {
    const body = randomBytes(10);
    const key = newKey();
    const url = await storage.presignPut({ key, contentLength: 10n, contentMd5: md5(body, "base64"), expiresInSeconds: 1 });
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect([403, "reset"]).toContain(await putRefused(url, body, md5(body, "base64")));
    expect(await storage.head(key)).toBeNull();
  });
});

describe.skipIf(!configured)("R2 real: multipart com URLs por parte", () => {
  it("envia, lista, conclui com ETag composto e não substitui o existente", async () => {
    const key = newKey();
    const parts = [randomBytes(5 * MiB), randomBytes(321)];
    const uploadId = await storage.createMultipartUpload({ key, contentType: "application/octet-stream" });
    uploads.push({ key, uploadId });
    for (const [i, body] of parts.entries()) {
      const url = await storage.presignUploadPart({ key, uploadId, partNumber: i + 1, contentLength: BigInt(body.length), contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
      if (i === 0) {
        expect([403, "reset"]).toContain(await putRefused(url, body, md5(parts[1]!, "base64")));
        expect(await storage.listParts({ key, uploadId })).toEqual([]);
      }
      expect((await put(url, body, md5(body, "base64"))).status).toBe(200);
    }
    const listed = await storage.listParts({ key, uploadId });
    expect(listed.map((p) => [p.partNumber, p.sizeBytes, p.etag])).toEqual([
      [1, BigInt(5 * MiB), md5(parts[0]!, "hex")],
      [2, 321n, md5(parts[1]!, "hex")],
    ]);
    const etag = await storage.completeMultipartUpload({ key, uploadId, parts: listed });
    expect(etag).toBe(compositeEtag(listed.map((p) => p.etag)));
    expect(await storage.head(key)).toEqual({ sizeBytes: BigInt(5 * MiB + 321), etag });

    const second = await storage.createMultipartUpload({ key, contentType: "application/octet-stream" });
    uploads.push({ key, uploadId: second });
    const tiny = randomBytes(10);
    const url = await storage.presignUploadPart({ key, uploadId: second, partNumber: 1, contentLength: 10n, contentMd5: md5(tiny, "base64"), expiresInSeconds: 900 });
    expect((await put(url, tiny, md5(tiny, "base64"))).status).toBe(200);
    const conflict = await errorOf(storage.completeMultipartUpload({ key, uploadId: second, parts: [{ partNumber: 1, etag: md5(tiny, "hex") }] }));
    expect(conflict.code).toBe("already_exists");
    expect((await storage.head(key))?.etag).toBe(etag);
  });

  it("abortar é idempotente", async () => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload({ key, contentType: "application/octet-stream" });
    await storage.abortMultipartUpload({ key, uploadId });
    await storage.abortMultipartUpload({ key, uploadId });
    expect((await errorOf(storage.listParts({ key, uploadId }))).code).toBe("not_found");
  });
});

describe.skipIf(!configured)("R2 real: leitura, download, CORS e isolamento", () => {
  it("lê só o intervalo pedido", async () => {
    const body = randomBytes(80 * 1024);
    const key = await uploadSmall(body);
    expect(Buffer.from(await storage.readRange(key, 0, 65_535)).equals(body.subarray(0, 65_536))).toBe(true);
  });

  it("download com o nome e o tipo pedidos (response-content-disposition)", async () => {
    const body = Buffer.from("%PDF-1.7 prova");
    const key = await uploadSmall(body);
    const disposition = attachmentDisposition("Contrato Ana & João.pdf");
    const res = await fetch(await storage.presignGet({ key, expiresInSeconds: 300, contentDisposition: disposition, contentType: "application/pdf" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(disposition);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await res.arrayBuffer()).equals(body)).toBe(true);
  });

  it("CORS: o site pode enviar com Content-MD5 e ler o ETag; outra origem não", async () => {
    const body = randomBytes(100);
    const key = newKey();
    const url = await storage.presignPut({ key, contentLength: 100n, contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    const preflight = await fetch(url, { method: "OPTIONS", headers: { origin: SITE_ORIGIN, "access-control-request-method": "PUT", "access-control-request-headers": "content-md5,content-type" } });
    // Um preflight bem-sucedido é qualquer 2xx (Fetch, «ok status»); o R2 responde 204.
    expect(preflight.ok).toBe(true);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(SITE_ORIGIN);
    const res = await put(url, body, md5(body, "base64"), SITE_ORIGIN);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-expose-headers")?.toLowerCase()).toContain("etag");
    const evil = await fetch(url, { method: "OPTIONS", headers: { origin: "https://atacante.example", "access-control-request-method": "PUT" } });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("o token dos ficheiros não lê nem escreve no bucket das cópias", async () => {
    const backups = env.R2_BACKUP_BUCKET;
    expect(backups, "R2_BACKUP_BUCKET (nome do bucket das cópias) em falta").toBeTruthy();
    expect(backups).not.toBe(config.bucket);
    const other = new R2ObjectStorage({ ...config, bucket: backups!, maxAttempts: 1 });
    const key = objectKey("org_r2proof01", `file_${randomBytes(8).toString("hex")}`);
    expect((await errorOf(other.head(key))).code).toBe("access_denied");
    const body = randomBytes(10);
    const url = await other.presignPut({ key, contentLength: 10n, contentMd5: md5(body, "base64"), expiresInSeconds: 60 });
    const status = await putRefused(url, body, md5(body, "base64"));
    if (status === 200) await other.delete(key).catch(() => undefined); // não deixar lixo, e falhar
    expect(status).toBe(403);
  });

  it("apagar é idempotente", async () => {
    const key = await uploadSmall(randomBytes(10));
    await storage.delete(key);
    expect(await storage.head(key)).toBeNull();
    await storage.delete(key);
  });
});

describe.runIf(!configured)("R2 real", () => {
  it("sem R2_FILES_* não há nada para provar (só corre no servidor)", () => {
    expect(configured).toBe(false);
  });
});
