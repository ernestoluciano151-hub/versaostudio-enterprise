// ST-2.1: o adaptador R2ObjectStorage contra um S3 real (Versity S3 Gateway, descartável, ver
// global-setup.ts). Prova o que o ADR-016 assume dos URLs pré-assinados: o tamanho e o MD5 ficam
// assinados e o servidor recusa outro corpo; as partes de multipart enviam-se com URLs; o ETag
// final é o composto; a conclusão não substitui um objecto existente; o download leva o nome.
// A mesma prova repete-se no bucket real do R2 depois de P-3 (storage-r2-tasks ST-2.1).
import { createHash, randomBytes } from "node:crypto";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { beforeAll, describe, expect, inject, it } from "vitest";
import { StorageError } from "@/application/storage/ports";
import { attachmentDisposition } from "@/domain/storage/download-name";
import { compositeEtag } from "@/domain/storage/integrity";
import { objectKey } from "@/domain/storage/object-key";
import { R2ObjectStorage } from "@/infra/storage/r2-storage";

const endpoint = inject("s3Endpoint");
const accessKeyId = inject("s3AccessKey");
const secretAccessKey = inject("s3SecretKey");
const bucket = "versaostudio-test";
const MiB = 1024 * 1024;

const storage = new R2ObjectStorage({ endpoint, bucket, accessKeyId, secretAccessKey });

const md5 = (body: Uint8Array, encoding: "base64" | "hex") => createHash("md5").update(body).digest(encoding);
const newKey = () => objectKey("org_test0001", `file_${randomBytes(8).toString("hex")}`);

/** Faz o que o browser fará: PUT do corpo com o Content-MD5 assinado. */
function put(url: string, body: Uint8Array, contentMd5?: string): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/octet-stream" };
  if (contentMd5) headers["content-md5"] = contentMd5;
  return fetch(url, { method: "PUT", body: new Uint8Array(body), headers });
}

/**
 * Envio que tem de ser recusado. Com corpos grandes o servidor pode responder 403 e fechar a ligação
 * antes de ler o corpo todo; o cliente vê então ECONNRESET, EPIPE ou, quando a ligação fecha sem
 * resposta nenhuma, UND_ERR_SOCKET («other side closed»; 2 em 25 execuções a 19/11). Todas são
 * recusa (o cliente do browser trata-as como falha da parte, ST-6). Quem chama confirma depois que
 * nada ficou guardado.
 */
async function putRefused(url: string, body: Uint8Array, contentMd5?: string): Promise<number | "reset"> {
  try {
    return (await put(url, body, contentMd5)).status;
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    if (cause?.code === "ECONNRESET" || cause?.code === "EPIPE" || cause?.code === "UND_ERR_SOCKET") return "reset";
    throw error;
  }
}

async function expectStorageError(promise: Promise<unknown>, code: StorageError["code"]): Promise<StorageError> {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(StorageError);
  expect((error as StorageError).code).toBe(code);
  return error as StorageError;
}

beforeAll(async () => {
  const admin = new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
  await admin.send(new CreateBucketCommand({ Bucket: bucket }));
  admin.destroy();
});

describe("envio único com URL pré-assinado (ADR-016 §2.4)", () => {
  it("o corpo certo é aceite e o HEAD confirma tamanho e MD5", async () => {
    const key = newKey();
    const body = randomBytes(1000);
    const url = await storage.presignPut({ key, contentLength: 1000n, contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    expect(url).toContain("X-Amz-Signature=");
    expect(url).not.toContain(secretAccessKey);
    // A garantia não depende do servidor: o SDK põe os dois cabeçalhos na assinatura.
    expect(new URL(url).searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual(expect.arrayContaining(["content-length", "content-md5", "host"]));
    expect(Number(new URL(url).searchParams.get("X-Amz-Expires"))).toBe(900);
    const res = await put(url, body, md5(body, "base64"));
    expect(res.status).toBe(200);
    expect(await storage.head(key)).toEqual({ sizeBytes: 1000n, etag: md5(body, "hex") });
  });

  it("um corpo de outro tamanho é recusado (Content-Length assinado)", async () => {
    const key = newKey();
    const body = randomBytes(1000);
    const url = await storage.presignPut({ key, contentLength: 1000n, contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    const bigger = Buffer.concat([body, Buffer.from("x")]);
    const res = await put(url, bigger, md5(body, "base64"));
    expect(res.status).toBe(403);
    expect(await storage.head(key)).toBeNull();
  });

  it("outro Content-MD5 é recusado (MD5 assinado)", async () => {
    const key = newKey();
    const body = randomBytes(1000);
    const other = randomBytes(1000);
    const url = await storage.presignPut({ key, contentLength: 1000n, contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    expect((await put(url, other, md5(other, "base64"))).status).toBe(403);
    expect((await put(url, body)).status).toBe(403); // sem o cabeçalho assinado
    expect(await storage.head(key)).toBeNull();
  });

  it("o mesmo tamanho e o MD5 assinado com outro conteúdo é recusado (BadDigest)", async () => {
    const key = newKey();
    const body = randomBytes(1000);
    const url = await storage.presignPut({ key, contentLength: 1000n, contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    const res = await put(url, randomBytes(1000), md5(body, "base64"));
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/BadDigest/);
    expect(await storage.head(key)).toBeNull();
  });

  it("um URL expirado é recusado", async () => {
    const key = newKey();
    const body = randomBytes(10);
    const url = await storage.presignPut({ key, contentLength: 10n, contentMd5: md5(body, "base64"), expiresInSeconds: 1 });
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    expect((await put(url, body, md5(body, "base64"))).status).toBe(403);
  });

  it("prazos, tamanhos, MD5 e chaves inválidos nem chegam ao servidor", async () => {
    const key = newKey();
    const md = md5(Buffer.from("x"), "base64");
    await expectStorageError(storage.presignPut({ key, contentLength: 1n, contentMd5: md, expiresInSeconds: 901 }), "invalid_request");
    await expectStorageError(storage.presignPut({ key, contentLength: 0n, contentMd5: md, expiresInSeconds: 60 }), "invalid_request");
    await expectStorageError(storage.presignPut({ key, contentLength: 5n * 1024n ** 3n + 1n, contentMd5: md, expiresInSeconds: 60 }), "invalid_request");
    await expectStorageError(storage.presignPut({ key, contentLength: 1n, contentMd5: "abc", expiresInSeconds: 60 }), "invalid_request");
    await expectStorageError(storage.presignPut({ key: "../../outra/coisa", contentLength: 1n, contentMd5: md, expiresInSeconds: 60 }), "invalid_request");
    await expectStorageError(storage.head("org/x/files/y"), "invalid_request");
  });
});

describe("multipart com URLs por parte (ADR-016 §2.4–2.5)", () => {
  it("envia, lista, conclui com o ETag composto e não substitui um objecto existente", async () => {
    const key = newKey();
    const parts = [randomBytes(5 * MiB), randomBytes(123)];
    const uploadId = await storage.createMultipartUpload({ key, contentType: "application/octet-stream" });
    for (const [i, body] of parts.entries()) {
      const url = await storage.presignUploadPart({
        key, uploadId, partNumber: i + 1, contentLength: BigInt(body.length), contentMd5: md5(body, "base64"), expiresInSeconds: 900,
      });
      expect(new URL(url).searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual(expect.arrayContaining(["content-length", "content-md5"]));
      // Parte com o MD5 de outra: recusada antes de se aceitar a certa.
      if (i === 0) {
        expect([403, "reset"]).toContain(await putRefused(url, body, md5(parts[1]!, "base64")));
        expect(await storage.listParts({ key, uploadId })).toEqual([]);
      }
      expect((await put(url, body, md5(body, "base64"))).status).toBe(200);
    }
    const listed = await storage.listParts({ key, uploadId });
    expect(listed.map((p) => [p.partNumber, p.sizeBytes, p.etag])).toEqual([
      [1, BigInt(5 * MiB), md5(parts[0]!, "hex")],
      [2, 123n, md5(parts[1]!, "hex")],
    ]);
    const etag = await storage.completeMultipartUpload({ key, uploadId, parts: listed });
    expect(etag).toBe(compositeEtag(listed.map((p) => p.etag)));
    expect(await storage.head(key)).toEqual({ sizeBytes: BigInt(5 * MiB + 123), etag });

    // Um segundo envio para a mesma chave não pode substituir o primeiro (If-None-Match: *).
    const second = await storage.createMultipartUpload({ key, contentType: "application/octet-stream" });
    const tiny = randomBytes(10);
    const url = await storage.presignUploadPart({ key, uploadId: second, partNumber: 1, contentLength: 10n, contentMd5: md5(tiny, "base64"), expiresInSeconds: 900 });
    expect((await put(url, tiny, md5(tiny, "base64"))).status).toBe(200);
    await expectStorageError(storage.completeMultipartUpload({ key, uploadId: second, parts: [{ partNumber: 1, etag: md5(tiny, "hex") }] }), "already_exists");
    expect((await storage.head(key))?.etag).toBe(etag);
    await storage.abortMultipartUpload({ key, uploadId: second });
  });

  it("abortar é idempotente e o envio deixa de existir", async () => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload({ key, contentType: "application/octet-stream" });
    await storage.abortMultipartUpload({ key, uploadId });
    await storage.abortMultipartUpload({ key, uploadId });
    await expectStorageError(storage.listParts({ key, uploadId }), "not_found");
  });

  it("número de parte fora de 1–10 000 é recusado", async () => {
    const key = newKey();
    const md = md5(Buffer.from("x"), "base64");
    for (const partNumber of [0, 10_001, 1.5]) {
      await expectStorageError(storage.presignUploadPart({ key, uploadId: "u", partNumber, contentLength: 1n, contentMd5: md, expiresInSeconds: 60 }), "invalid_request");
    }
  });
});

describe("leitura, download e remoção", () => {
  it("lê só o intervalo pedido, até 64 KiB", async () => {
    const key = newKey();
    const body = randomBytes(100 * 1024);
    const url = await storage.presignPut({ key, contentLength: BigInt(body.length), contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    expect((await put(url, body, md5(body, "base64"))).status).toBe(200);
    const head = await storage.readRange(key, 0, 65_535);
    expect(Buffer.from(head).equals(body.subarray(0, 65_536))).toBe(true);
    await expectStorageError(storage.readRange(key, 0, 65_536), "invalid_request");
    await expectStorageError(storage.readRange(key, 10, 5), "invalid_request");
  });

  it("o URL de download devolve o ficheiro com o nome e o tipo pedidos", async () => {
    const key = newKey();
    const body = Buffer.from("%PDF-1.7 conteúdo");
    const url = await storage.presignPut({ key, contentLength: BigInt(body.length), contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    expect((await put(url, body, md5(body, "base64"))).status).toBe(200);
    const disposition = attachmentDisposition("Contrato Ana & João.pdf");
    const get = await storage.presignGet({ key, expiresInSeconds: 300, contentDisposition: disposition, contentType: "application/pdf" });
    const res = await fetch(get);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(disposition);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await res.arrayBuffer()).equals(body)).toBe(true);
    await expectStorageError(storage.presignGet({ key, expiresInSeconds: 301, contentDisposition: disposition, contentType: "application/pdf" }), "invalid_request");
  });

  it("apagar é idempotente", async () => {
    const key = newKey();
    const body = randomBytes(10);
    const url = await storage.presignPut({ key, contentLength: 10n, contentMd5: md5(body, "base64"), expiresInSeconds: 900 });
    expect((await put(url, body, md5(body, "base64"))).status).toBe(200);
    await storage.delete(key);
    expect(await storage.head(key)).toBeNull();
    await storage.delete(key);
  });
});

describe("erros normalizados, sem segredos", () => {
  it("credenciais erradas → access_denied", async () => {
    const wrong = new R2ObjectStorage({ endpoint, bucket, accessKeyId, secretAccessKey: "x".repeat(48), maxAttempts: 1 });
    const error = await expectStorageError(wrong.head(newKey()), "access_denied");
    expect(error.message).not.toContain(endpoint);
    expect(error.message).not.toContain(accessKeyId);
  });

  it("servidor inacessível → unavailable dentro do prazo, sem o endereço na mensagem", async () => {
    const down = new R2ObjectStorage({ endpoint: "http://127.0.0.1:9", bucket, accessKeyId, secretAccessKey, maxAttempts: 1, connectionTimeoutMs: 1_000 });
    const started = Date.now();
    const error = await expectStorageError(down.head(newKey()), "unavailable");
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(error.message).not.toContain("127.0.0.1");
  });
});
