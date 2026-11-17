// Porta do armazenamento de objectos (ADR-016). A aplicação só conhece esta interface; a infra
// (src/infra/storage/r2-storage.ts) implementa-a com o SDK S3 contra o R2. Os bytes nunca passam
// pela aplicação: ela assina URLs para o browser, consulta metadados e lê no máximo o início de um
// objecto para confirmar o tipo (ARQ §5.4).
//
// Os URLs assinados são credenciais temporárias: quem os recebe devolve-os ao browser e nunca os
// regista (ST-8.2).

export interface PresignedPut {
  readonly key: string;
  /** Tamanho exacto em bytes. Fica assinado: o R2 recusa um corpo de outro tamanho. */
  readonly contentLength: bigint;
  /** MD5 do corpo em base64. Fica assinado: o R2 recusa um corpo com outro MD5. */
  readonly contentMd5: string;
  readonly expiresInSeconds: number;
}

export interface PresignedPart extends Omit<PresignedPut, "key"> {
  readonly key: string;
  readonly uploadId: string;
  readonly partNumber: number;
}

export interface PresignedGet {
  readonly key: string;
  readonly expiresInSeconds: number;
  /** Content-Disposition já construído (domain/storage/download-name.ts). */
  readonly contentDisposition: string;
  /** Tipo confirmado pela assinatura do formato; nunca o declarado pelo browser. */
  readonly contentType: string;
}

export interface UploadedPart {
  readonly partNumber: number;
  readonly etag: string;
  readonly sizeBytes: bigint;
}

export interface ObjectHead {
  readonly sizeBytes: bigint;
  readonly etag: string;
}

export interface ObjectStorage {
  presignPut(input: PresignedPut): Promise<string>;
  createMultipartUpload(input: { key: string; contentType: string }): Promise<string>;
  presignUploadPart(input: PresignedPart): Promise<string>;
  /** Todas as partes já recebidas, por ordem (percorre as páginas do ListParts). */
  listParts(input: { key: string; uploadId: string }): Promise<UploadedPart[]>;
  /** Só cria se a chave não existir (If-None-Match: *). Devolve o ETag do objecto. */
  completeMultipartUpload(input: { key: string; uploadId: string; parts: readonly { partNumber: number; etag: string }[] }): Promise<string>;
  abortMultipartUpload(input: { key: string; uploadId: string }): Promise<void>;
  head(key: string): Promise<ObjectHead | null>;
  /** Bytes [start, endInclusive]. A aplicação nunca pede mais de 64 KiB (ARQ §5.4). */
  readRange(key: string, start: number, endInclusive: number): Promise<Uint8Array>;
  presignGet(input: PresignedGet): Promise<string>;
  /** Idempotente: apagar o que já não existe não é erro. */
  delete(key: string): Promise<void>;
}

export type StorageErrorCode =
  | "not_found"
  | "already_exists"
  | "invalid_request"
  | "access_denied"
  | "unavailable";

/** Erro normalizado da porta. A mensagem nunca contém URLs assinados nem credenciais. */
export class StorageError extends Error {
  constructor(readonly code: StorageErrorCode, message: string, readonly status?: number) {
    super(message);
    this.name = "StorageError";
  }
}

/** Limite de leitura do início de um objecto (ARQ §5.4). */
export const MAX_RANGE_BYTES = 64 * 1024;
