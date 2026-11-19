import type { Actor } from "@/domain/identity/authorization";
import type { ReconcileFile, ReconcileReport } from "@/domain/storage/reconcile";
import type { StoragePolicyValues } from "@/domain/storage/storage-policy";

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

// --------------------------------------------------------------------------------------------
// Fase 4 (ST-4.1 a ST-4.4): quotas, consumo, painel e reconciliação
// --------------------------------------------------------------------------------------------

/** Lista os objectos de um prefixo (todas as páginas). Usado só pela reconciliação diária. */
export interface ObjectLister {
  listObjects(prefix: string): Promise<{ key: string; sizeBytes: bigint }[]>;
}

export interface StorageRequestContext {
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export interface UsageRow {
  readonly scopeId: string;
  /** Nome do cliente ou do projecto (null se já não existir). */
  readonly name: string | null;
  readonly usedBytes: bigint;
  readonly reservedBytes: bigint;
  readonly fileCount: number;
}

export interface CategoryUsageRow {
  readonly categoryId: string | null;
  readonly name: string | null;
  readonly bytes: bigint;
  readonly fileCount: number;
}

export interface ReconciliationSummary {
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly objectCount: number;
  readonly objectBytes: bigint;
  readonly orphanObjects: number;
  readonly missingObjects: number;
  readonly sizeMismatches: number;
  readonly counterDrift: number;
  readonly staleUploads: number;
}

export interface PolicyRecord {
  readonly values: StoragePolicyValues;
  readonly updatedAt: Date;
}

/** Leitura do painel e alteração da política, sempre no contexto da organização do actor. */
export interface StorageAdminStore {
  getPolicy(actor: Actor): Promise<PolicyRecord>;
  usage(actor: Actor, limit: number): Promise<{ organization: UsageRow; clients: UsageRow[]; projects: UsageRow[] }>;
  categoryUsage(actor: Actor): Promise<CategoryUsageRow[]>;
  lastReconciliation(actor: Actor): Promise<ReconciliationSummary | null>;
  /** Grava a política nova e o AuditLog na mesma transacção. */
  updatePolicy(
    actor: Actor,
    next: StoragePolicyValues,
    audit: { before: Record<string, unknown>; after: Record<string, unknown> },
    request: StorageRequestContext,
  ): Promise<void>;
}

/** O que a reconciliação lê e grava, organização a organização, sem utilizador (tarefa de sistema). */
export interface ReconcileStore {
  organizations(): Promise<string[]>;
  files(organizationId: string): Promise<ReconcileFile[]>;
  counterDrift(organizationId: string): Promise<number>;
  save(organizationId: string, startedAt: Date, finishedAt: Date, report: ReconcileReport): Promise<void>;
}

/** A base recusou: quota cheia ou ficheiro acima do máximo (migração 004). A ST-5.1 traduz isto para o browser. */
export class StorageLimitError extends Error {
  constructor(
    readonly kind: "quota" | "file_too_large",
    readonly detail: { scope?: "PROJECT" | "CLIENT" | "ORGANIZATION"; scopeId?: string; limitBytes: bigint; requestedBytes: bigint; occupiedBytes?: bigint },
  ) {
    super(kind === "quota" ? "Quota de armazenamento cheia." : "Ficheiro acima do tamanho máximo.");
    this.name = "StorageLimitError";
  }
}
