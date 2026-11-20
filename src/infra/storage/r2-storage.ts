import "server-only";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  MAX_RANGE_BYTES,
  type ObjectHead,
  type ObjectLister,
  type ObjectReader,
  type ObjectStorage,
  type PresignedGet,
  type PresignedPart,
  type PresignedPut,
  StorageError,
  type UploadedPart,
} from "@/application/storage/ports";
import { isMd5Base64, normalizeEtag } from "@/domain/storage/integrity";
import { parseObjectKey } from "@/domain/storage/object-key";

// Implementação da porta ObjectStorage com o SDK S3 contra o Cloudflare R2 (ADR-016).
//
// - Prazos: no máximo 15 min para envio e 5 min para download (ADR-005, mantido no ADR-016).
// - Content-Length e Content-MD5 entram na assinatura dos URLs de envio: o browser não consegue
//   mudar o Content-Length (vem do corpo), e um MD5 diferente é recusado pelo R2.
// - Sem checksums automáticos do SDK (CRC32 por omissão desde 2025): o R2 só os aceita em
//   parte, e a integridade aqui é o Content-MD5 (ARQ §3).
// - Erros normalizados em StorageError, sem URLs nem credenciais na mensagem.

export interface R2StorageConfig {
  readonly endpoint: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** Tempos de ligação e de pedido (ms). Por omissão 5 s e 30 s. */
  readonly connectionTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
  readonly maxAttempts?: number;
}

const MAX_PUT_EXPIRY = 15 * 60;
const MAX_GET_EXPIRY = 5 * 60;

export class R2ObjectStorage implements ObjectStorage, ObjectLister, ObjectReader {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: R2StorageConfig) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      region: "auto",
      endpoint: config.endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      maxAttempts: config.maxAttempts ?? 3,
      requestHandler: { connectionTimeout: config.connectionTimeoutMs ?? 5_000, requestTimeout: config.requestTimeoutMs ?? 30_000 },
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  async presignPut(input: PresignedPut): Promise<string> {
    assertKey(input.key);
    assertUploadSigning(input.contentLength, input.contentMd5, input.expiresInSeconds);
    const command = new PutObjectCommand({ Bucket: this.bucket, Key: input.key, ContentLength: Number(input.contentLength), ContentMD5: input.contentMd5 });
    return this.call(() => getSignedUrl(this.client, command, { expiresIn: input.expiresInSeconds }));
  }

  async createMultipartUpload(input: { key: string; contentType: string }): Promise<string> {
    assertKey(input.key);
    const out = await this.call(() => this.client.send(new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: input.key, ContentType: input.contentType })));
    if (!out.UploadId) throw new StorageError("unavailable", "o armazenamento não devolveu o id do envio");
    return out.UploadId;
  }

  async presignUploadPart(input: PresignedPart): Promise<string> {
    assertKey(input.key);
    assertUploadSigning(input.contentLength, input.contentMd5, input.expiresInSeconds);
    if (!Number.isInteger(input.partNumber) || input.partNumber < 1 || input.partNumber > 10_000) {
      throw new StorageError("invalid_request", "número de parte inválido");
    }
    const command = new UploadPartCommand({
      Bucket: this.bucket, Key: input.key, UploadId: input.uploadId, PartNumber: input.partNumber,
      ContentLength: Number(input.contentLength), ContentMD5: input.contentMd5,
    });
    return this.call(() => getSignedUrl(this.client, command, { expiresIn: input.expiresInSeconds }));
  }

  async listParts(input: { key: string; uploadId: string }): Promise<UploadedPart[]> {
    assertKey(input.key);
    const parts: UploadedPart[] = [];
    let marker: string | undefined;
    for (let page = 0; page < 20; page++) {
      const out = await this.call(() => this.client.send(new ListPartsCommand({ Bucket: this.bucket, Key: input.key, UploadId: input.uploadId, MaxParts: 1000, PartNumberMarker: marker })));
      for (const part of out.Parts ?? []) {
        if (part.PartNumber === undefined || !part.ETag || part.Size === undefined) continue;
        parts.push({ partNumber: part.PartNumber, etag: normalizeEtag(part.ETag), sizeBytes: BigInt(part.Size) });
      }
      if (!out.IsTruncated) return parts.sort((a, b) => a.partNumber - b.partNumber);
      marker = out.NextPartNumberMarker;
    }
    throw new StorageError("unavailable", "lista de partes demasiado longa");
  }

  async completeMultipartUpload(input: { key: string; uploadId: string; parts: readonly { partNumber: number; etag: string }[] }): Promise<string> {
    assertKey(input.key);
    const out = await this.call(() => this.client.send(new CompleteMultipartUploadCommand({
      Bucket: this.bucket, Key: input.key, UploadId: input.uploadId, IfNoneMatch: "*",
      MultipartUpload: { Parts: input.parts.map((p) => ({ PartNumber: p.partNumber, ETag: `"${normalizeEtag(p.etag)}"` })) },
    })));
    if (!out.ETag) throw new StorageError("unavailable", "o armazenamento não devolveu o ETag");
    return normalizeEtag(out.ETag);
  }

  async abortMultipartUpload(input: { key: string; uploadId: string }): Promise<void> {
    assertKey(input.key);
    try {
      await this.call(() => this.client.send(new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: input.key, UploadId: input.uploadId })));
    } catch (error) {
      if (error instanceof StorageError && error.code === "not_found") return; // já abortado ou concluído
      throw error;
    }
  }

  async head(key: string): Promise<ObjectHead | null> {
    assertKey(key);
    try {
      const out = await this.call(() => this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key })));
      if (out.ContentLength === undefined || !out.ETag) throw new StorageError("unavailable", "metadados incompletos");
      return { sizeBytes: BigInt(out.ContentLength), etag: normalizeEtag(out.ETag) };
    } catch (error) {
      if (error instanceof StorageError && error.code === "not_found") return null;
      throw error;
    }
  }

  /**
   * O objecto inteiro, em fluxo (fase 8: só o verificador, ADR-022). Os blocos chegam à medida que
   * se lêem; nada fica em memória além do bloco actual nem vai para o disco.
   */
  async openStream(key: string): Promise<AsyncIterable<Uint8Array>> {
    assertKey(key);
    const out = await this.call(() => this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key })));
    const body = out.Body as unknown;
    if (!body || typeof (body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] !== "function") {
      throw new StorageError("unavailable", "resposta do armazenamento sem corpo legível");
    }
    return body as AsyncIterable<Uint8Array>;
  }

  async readRange(key: string, start: number, endInclusive: number): Promise<Uint8Array> {
    assertKey(key);
    if (!Number.isInteger(start) || !Number.isInteger(endInclusive) || start < 0 || endInclusive < start || endInclusive - start + 1 > MAX_RANGE_BYTES) {
      throw new StorageError("invalid_request", "intervalo de leitura inválido");
    }
    const out = await this.call(() => this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=${start}-${endInclusive}` })));
    if (!out.Body) return new Uint8Array();
    const bytes = await out.Body.transformToByteArray();
    // Defesa: um servidor que ignore o Range nunca faz a aplicação guardar mais do que o pedido.
    return bytes.length > MAX_RANGE_BYTES ? bytes.slice(0, endInclusive - start + 1) : bytes;
  }

  async presignGet(input: PresignedGet): Promise<string> {
    assertKey(input.key);
    if (!Number.isInteger(input.expiresInSeconds) || input.expiresInSeconds < 1 || input.expiresInSeconds > MAX_GET_EXPIRY) {
      throw new StorageError("invalid_request", "prazo do download inválido");
    }
    const command = new GetObjectCommand({
      Bucket: this.bucket, Key: input.key,
      ResponseContentDisposition: input.contentDisposition, ResponseContentType: input.contentType,
    });
    return this.call(() => getSignedUrl(this.client, command, { expiresIn: input.expiresInSeconds }));
  }

  async delete(key: string): Promise<void> {
    assertKey(key);
    try {
      await this.call(() => this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })));
    } catch (error) {
      if (error instanceof StorageError && error.code === "not_found") return;
      throw error;
    }
  }

  /**
   * Todos os objectos de um prefixo de organização (`org/{id}/`), página a página. Só para a
   * reconciliação diária (ST-4.4): devolve chaves e tamanhos, nunca conteúdo.
   */
  async listObjects(prefix: string): Promise<{ key: string; sizeBytes: bigint }[]> {
    if (!/^org\/[A-Za-z0-9_-]{1,64}\/$/.test(prefix)) throw new StorageError("invalid_request", "prefixo inválido");
    const out: { key: string; sizeBytes: bigint }[] = [];
    let token: string | undefined;
    do {
      const page = await this.call(() => this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, MaxKeys: 1000, ContinuationToken: token })));
      for (const o of page.Contents ?? []) {
        if (o.Key) out.push({ key: o.Key, sizeBytes: BigInt(o.Size ?? 0) });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  private async call<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw toStorageError(error);
    }
  }
}

function assertKey(key: string): void {
  if (!parseObjectKey(key)) throw new StorageError("invalid_request", "chave de objecto inválida");
}

function assertUploadSigning(contentLength: bigint, contentMd5: string, expiresInSeconds: number): void {
  if (contentLength <= 0n || contentLength > 5n * 1024n * 1024n * 1024n) throw new StorageError("invalid_request", "tamanho inválido");
  if (!isMd5Base64(contentMd5)) throw new StorageError("invalid_request", "MD5 inválido");
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > MAX_PUT_EXPIRY) {
    throw new StorageError("invalid_request", "prazo do envio inválido");
  }
}

const NOT_FOUND = new Set(["NoSuchKey", "NotFound", "NoSuchUpload", "NoSuchBucket"]);
const DENIED = new Set(["AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch", "Forbidden"]);

/** Converte erros do SDK. Só o nome e o estado HTTP; nunca a mensagem do servidor (pode trazer URLs). */
export function toStorageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  if (error instanceof S3ServiceException) {
    const status = error.$metadata?.httpStatusCode;
    if (NOT_FOUND.has(error.name) || status === 404) return new StorageError("not_found", `objecto ou envio inexistente (${error.name})`, status);
    if (error.name === "PreconditionFailed" || status === 412) return new StorageError("already_exists", "o objecto já existe", status);
    if (DENIED.has(error.name) || status === 401 || status === 403) return new StorageError("access_denied", `acesso recusado pelo armazenamento (${error.name})`, status);
    if (status !== undefined && status >= 400 && status < 500) return new StorageError("invalid_request", `pedido recusado pelo armazenamento (${error.name})`, status);
    return new StorageError("unavailable", `armazenamento indisponível (${error.name})`, status);
  }
  const name = error instanceof Error ? error.name : "erro";
  return new StorageError("unavailable", `armazenamento inacessível (${name})`);
}
