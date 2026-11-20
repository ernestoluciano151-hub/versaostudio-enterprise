// Contrato HTTP de /api/files/uploads (ADR-016 §2.2, STORAGE-ARCHITECTURE.md §5.1 a §5.3). Os corpos
// são JSON pequenos. Objectos estritos: um campo a mais (por exemplo, uma chave ou um bucket
// escolhidos pelo browser) é recusado com 400, nunca ignorado. Os tamanhos viajam como texto
// (o JSON não tem BigInt).
import { z } from "zod";

const id = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "identificador inválido");
const bytes = z.string().regex(/^[1-9][0-9]{0,15}$/, "tamanho inválido");

export const startUploadSchema = z.strictObject({
  projectId: id,
  deliverableId: id.nullable().optional(),
  categoryId: id.nullable().optional(),
  /** Nova versão deste ficheiro (ST-7.3): mesmo projecto, a categoria herda-se; exige file:update. */
  replacesFileId: id.nullable().optional(),
  fileName: z.string().trim().min(1).max(255),
  sizeBytes: bytes,
  mimeType: z.string().max(127),
});
export type StartUploadInput = z.infer<typeof startUploadSchema>;

/** Lote de URLs de partes: até 20 por pedido (ARQ §5.2). */
export const MAX_PARTS_PER_REQUEST = 20;

export const partUrlsSchema = z.strictObject({
  parts: z.array(z.strictObject({
    partNumber: z.int().min(1).max(10_000),
    md5: z.string().regex(/^[A-Za-z0-9+/]{22}==$/, "MD5 inválido"),
  })).min(1).max(MAX_PARTS_PER_REQUEST),
});
export type PartUrlsInput = z.infer<typeof partUrlsSchema>;

export const completeUploadSchema = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/, "SHA-256 inválido"),
});
export type CompleteUploadInput = z.infer<typeof completeUploadSchema>;

export type UploadMode = "single" | "multipart";

export interface StartUploadResponse {
  readonly fileId: string;
  readonly mode: UploadMode;
  readonly sizeBytes: string;
  /** No envio único, a parte é o ficheiro inteiro. */
  readonly partSizeBytes: string;
  readonly partCount: number;
}

export interface PartUrlsResponse {
  readonly urls: readonly { readonly partNumber: number; readonly url: string }[];
  readonly expiresInSeconds: number;
}

export interface UploadStatusResponse {
  readonly fileId: string;
  readonly fileName: string;
  readonly status: "PENDING" | "UPLOADING" | "COMPLETED" | "ABORTED" | "FAILED";
  readonly mode: UploadMode;
  readonly sizeBytes: string;
  readonly partSizeBytes: string;
  readonly partCount: number;
  /**
   * Partes já recebidas pelo R2, com o ETag (= MD5 da parte em hex; ListParts, ou HeadObject no envio
   * único). O browser compara-o com o MD5 da sua parte antes de a dar por enviada: retomar com outro
   * ficheiro do mesmo tamanho reenvia as partes diferentes em vez de misturar dois ficheiros.
   */
  readonly uploadedParts: readonly { readonly partNumber: number; readonly etag: string }[];
}

export interface CompleteUploadResponse {
  readonly fileId: string;
  readonly status: "COMPLETED";
  readonly mimeType: string;
}

/** Corpo de qualquer recusa. `error` é estável (o browser decide por ele); `message` é para a pessoa. */
export interface UploadErrorResponse {
  readonly error: string;
  readonly message: string;
  readonly retryAfterSeconds?: number;
  readonly missingParts?: readonly number[];
  readonly limitBytes?: string;
  readonly freeBytes?: string;
}
