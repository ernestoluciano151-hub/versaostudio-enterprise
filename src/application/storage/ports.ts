import type { ClientDeliverableFacts, CurrencyBalance } from "@/domain/delivery/download-policy";
import type { Actor } from "@/domain/identity/authorization";
import type { FileKindName } from "@/domain/storage/file-type";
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

// --------------------------------------------------------------------------------------------
// Fase 5 (ST-5.1 a ST-5.3): uploads directos e multipart
// --------------------------------------------------------------------------------------------

export type UploadStatus = "PENDING" | "UPLOADING" | "COMPLETED" | "ABORTED" | "FAILED";

/** Um upload visto pelo seu autor. A posse (organização + autor) já foi aplicada pela query. */
export interface UploadRecord {
  readonly id: string;
  readonly projectId: string;
  readonly storageKey: string;
  readonly fileName: string;
  readonly sizeBytes: bigint;
  readonly status: UploadStatus;
  /** Só nos multipart: o id do R2 e a parte fixada no início (8 a 64 MiB). */
  readonly multipartUploadId: string | null;
  readonly partSizeBytes: bigint | null;
  readonly etag: string | null;
  readonly mimeType: string;
  readonly uploadedAt: Date;
}

export interface NewUpload {
  readonly id: string;
  readonly storageKey: string;
  readonly projectId: string;
  readonly clientId: string;
  readonly deliverableId: string | null;
  readonly categoryId: string | null;
  readonly fileName: string;
  /** Provisório, da extensão; confirmado na conclusão pela assinatura do formato. */
  readonly mimeType: string;
  readonly kind: FileKindName;
  readonly sizeBytes: bigint;
  readonly partSizeBytes: bigint | null;
}

export interface UploadTargetInput {
  readonly projectId: string;
  readonly deliverableId: string | null;
  readonly categoryId: string | null;
}

/** Estado do upload na base (FileObject + FileAccessLog + AuditLog), sempre na organização do actor. */
export interface UploadStore {
  policy(actor: Actor): Promise<StoragePolicyValues>;
  /**
   * O projecto (e o entregável e a categoria, se vierem) é desta organização e, com âmbito «own»,
   * o actor está atribuído a ele. null = 404, sem dizer qual falhou.
   */
  uploadTarget(actor: Actor, input: UploadTargetInput, scope: "all" | "own"): Promise<{ projectId: string; clientId: string } | null>;
  /** FileObject PENDING (o trigger reserva a quota; pode lançar StorageLimitError) + UPLOAD_STARTED + AuditLog. */
  createPending(actor: Actor, upload: NewUpload, request: StorageRequestContext): Promise<void>;
  setMultipartUploadId(actor: Actor, fileId: string, uploadId: string): Promise<void>;
  /** Só uploads do próprio actor. */
  find(actor: Actor, fileId: string): Promise<UploadRecord | null>;
  markUploading(actor: Actor, fileId: string): Promise<void>;
  /** PENDING/UPLOADING → COMPLETED. false se outro pedido o mudou entretanto. */
  complete(actor: Actor, fileId: string, result: { etag: string; sha256: string; mimeType: string; kind: NewUpload["kind"] }, request: StorageRequestContext): Promise<boolean>;
  /** → FAILED, com UPLOAD_REJECTED (motivo) e AuditLog WARNING. */
  reject(actor: Actor, fileId: string, reason: string, request: StorageRequestContext): Promise<void>;
  /** → ABORTED, com UPLOAD_ABORTED. false se já não estava em curso. */
  abort(actor: Actor, fileId: string, request: StorageRequestContext): Promise<boolean>;
  /** Uploads em curso do actor (para retomar), os mais recentes primeiro. */
  openUploads(actor: Actor, limit: number): Promise<UploadRecord[]>;
  /** O que a página de envio mostra: projectos onde o actor pode enviar, categorias activas, últimos concluídos dele. */
  uploadOptions(actor: Actor, scope: "all" | "own", limit: number): Promise<UploadOptionsView>;
}

export interface UploadOptionsView {
  readonly projects: readonly { readonly id: string; readonly code: string; readonly name: string; readonly clientName: string }[];
  readonly categories: readonly { readonly id: string; readonly name: string }[];
  readonly recent: readonly { readonly id: string; readonly fileName: string; readonly sizeBytes: bigint; readonly completedAt: Date; readonly projectCode: string }[];
}

/** Limpeza dos uploads abandonados (tarefa de sistema, sem utilizador). */
export interface UploadCleanupStore {
  organizations(): Promise<string[]>;
  stale(organizationId: string, startedBefore: Date, limit: number): Promise<UploadRecord[]>;
  /** → ABORTED com UPLOAD_ABORTED (motivo) e AuditLog de sistema. false se já não estava em curso. */
  markAbandoned(organizationId: string, fileId: string, reason: string): Promise<boolean>;
}

/** Limites de frequência (Redis). Se o Redis falhar, lança: o pedido falha fechado. */
export interface RateLimiter {
  hit(key: string, max: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
}

// ── Download (fase 6, ST-6.2 e ST-6.3) ─────────────────────────────────────────────────────────

/** O que o download precisa de saber, carregado dentro do contexto da organização. */
export interface DownloadTarget {
  readonly file: {
    readonly id: string;
    readonly storageKey: string;
    readonly fileName: string;
    readonly mimeType: string;
    readonly sizeBytes: bigint;
    readonly projectId: string;
    readonly deliverableId: string | null;
  };
  readonly deliverable: ClientDeliverableFacts | null;
  /** app_project_balance: só o livro-razão. */
  readonly balances: readonly CurrencyBalance[];
  readonly hasIssuedInvoice: boolean;
}

export interface DownloadStore {
  /**
   * Ficheiro COMPLETED, não eliminado nem purgado, da organização do actor e dentro da posse:
   * «own» da equipa = projecto atribuído; cliente = projecto de um cliente a que está ligado
   * (ClientUser). null em qualquer outro caso (404, sem dizer porquê).
   */
  target(actor: Actor, fileId: string, scope: "all" | "own", audience: "team" | "client"): Promise<DownloadTarget | null>;
  /** downloadCount + 1 (cada URL emitido a um cliente); com limite, só se ainda houver. false se outro pedido gastou o último. */
  countDownload(actor: Actor, deliverableId: string): Promise<boolean>;
  /** FileAccessLog DOWNLOAD (bytesServed = tamanho do ficheiro), sem o URL. */
  logDownload(actor: Actor, target: DownloadTarget, request: StorageRequestContext): Promise<void>;
  /** FileAccessLog ACCESS_DENIED com o motivo, sem o URL. */
  logDenied(actor: Actor, target: DownloadTarget, reason: string, request: StorageRequestContext): Promise<void>;
}

export interface ReleaseView {
  readonly deliverableId: string;
  readonly projectId: string;
  readonly released: boolean;
  readonly isProtected: boolean;
}

export interface ReleaseStore {
  find(actor: Actor, deliverableId: string): Promise<ReleaseView | null>;
  /**
   * Liberta (releasedAt nulo → preenchido) ou retira a libertação, condicionalmente ao estado
   * anterior, com AuditLog CRITICAL na mesma transacção. Nunca toca em dados financeiros. false se
   * outro pedido mudou o estado entretanto.
   */
  setRelease(actor: Actor, deliverableId: string, release: { reason: string } | null, request: StorageRequestContext): Promise<boolean>;
}
