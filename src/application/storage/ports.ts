import type { DeletionApproval } from "@/application/governance/deletions";
import type { DeliverableStatus } from "@/domain/delivery/deliverable-admin";
import type { ClientDeliverableFacts, CurrencyBalance } from "@/domain/delivery/download-policy";
import type { Actor } from "@/domain/identity/authorization";
import type { FileKindName } from "@/domain/storage/file-type";
import type { ScanStatus } from "@/domain/storage/scan";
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
  /** Nova versão (ST-7.3): a primeira versão do grupo. O número calcula-o a base, sob bloqueio. */
  readonly versionOfId: string | null;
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
  /**
   * O ficheiro que uma nova versão substitui: concluído, activo, desta organização e, com âmbito
   * «own», de um projecto atribuído. null = 404.
   */
  versionTarget(actor: Actor, fileId: string, scope: "all" | "own"): Promise<VersionTarget | null>;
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
    /** Fase 8 e ADR-024: decide-o scanGate (estado, quem enviou, libertação). */
    readonly scanStatus: ScanStatus;
    readonly uploadedByClient: boolean;
    readonly scanReleasedAt: Date | null;
    readonly clientShareConfirmedAt: Date | null;
  };
  readonly deliverable: ClientDeliverableFacts | null;
  /** app_project_balance: só o livro-razão. */
  readonly balances: readonly CurrencyBalance[];
  readonly hasRegisteredCharge: boolean;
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

// ── Biblioteca (fase 7, ST-7.1 a ST-7.3; ADR-021) ──────────────────────────────────────────────

export type FileKindValue = "PHOTO" | "VIDEO" | "AUDIO" | "DOCUMENT" | "DESIGN_SOURCE" | "ARCHIVE" | "OTHER";

export interface LibraryFilters {
  readonly clientId: string | null;
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly kind: FileKindValue | null;
  /** Enviado a partir deste instante (inclusive). */
  readonly from: Date | null;
  /** Enviado antes deste instante (exclusive). */
  readonly to: Date | null;
  readonly minBytes: bigint | null;
  readonly maxBytes: bigint | null;
  readonly text: string | null;
  /** false = a versão mais recente de cada ficheiro activo; true = os eliminados por restaurar. */
  readonly deleted: boolean;
}

export interface LibraryRow {
  readonly id: string;
  readonly fileName: string;
  readonly sizeBytes: bigint;
  readonly kind: FileKindValue;
  readonly version: number;
  readonly projectId: string;
  readonly projectCode: string;
  readonly projectName: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly categoryId: string | null;
  readonly categoryName: string | null;
  readonly uploadedAt: Date;
  readonly deletedAt: Date | null;
  readonly purgeAt: Date | null;
  readonly purgeRequestedAt: Date | null;
  /** Fase 8 (ADR-022). */
  readonly scanStatus: ScanStatus;
  /** Motivo de um NOT_SCANNED (e o resto do resultado, só para a equipa). */
  readonly scanResult: string | null;
  /** ADR-024: decidido pela base no envio. */
  readonly uploadedByClient: boolean;
  /** ADR-024: libertação por um OWNER (só num NOT_SCANNED de um cliente). */
  readonly scanReleasedAt: Date | null;
  /** ADR-025: partilha com o cliente confirmada (só num NOT_SCANNED da equipa). */
  readonly clientShareConfirmedAt: Date | null;
}

export interface LibraryListing {
  readonly rows: readonly LibraryRow[];
  readonly nextCursor: { readonly uploadedAt: Date; readonly id: string } | null;
}

export interface LibraryOptions {
  readonly clients: readonly { readonly id: string; readonly name: string }[];
  readonly projects: readonly { readonly id: string; readonly code: string; readonly name: string; readonly clientId: string; readonly clientName: string }[];
  readonly categories: readonly { readonly id: string; readonly name: string; readonly isActive: boolean }[];
}

export interface FileVersionRow {
  readonly id: string;
  readonly version: number;
  readonly fileName: string;
  readonly sizeBytes: bigint;
  readonly uploadedAt: Date;
  readonly deletedAt: Date | null;
  readonly purgedAt: Date | null;
}

export interface FileDetail extends LibraryRow {
  readonly mimeType: string;
  readonly checksumSha256: string | null;
  readonly uploadedByName: string | null;
  readonly completedAt: Date | null;
  readonly purgedAt: Date | null;
  /** ADR-027: o aviso «No entregável …» liga ao entregável e diz o estado e se é protegido. */
  readonly deliverable: {
    readonly id: string; readonly title: string; readonly published: boolean; readonly status: DeliverableStatus; readonly isProtected: boolean;
  } | null;
  /** Assinatura ou motivo da verificação (só a equipa vê; nunca um cliente). */
  readonly scanResult: string | null;
  readonly scannedAt: Date | null;
  readonly sha256VerifiedAt: Date | null;
  /** ADR-024: quem libertou e porquê. */
  readonly scanReleasedByName: string | null;
  readonly scanReleaseReason: string | null;
  /** ADR-025: quem confirmou a partilha com o cliente. */
  readonly clientShareConfirmedByName: string | null;
  /** Todas as versões concluídas do ficheiro (grupo), da mais recente para a mais antiga. */
  readonly versions: readonly FileVersionRow[];
  /** A primeira versão do grupo (id do grupo). */
  readonly rootId: string;
}

export type HistoryAction =
  | "VIEW" | "DOWNLOAD" | "PREVIEW" | "SHARE_LINK_CREATED" | "DELETE" | "UPLOAD_STARTED" | "UPLOAD_COMPLETED" | "UPLOAD_ABORTED"
  | "UPLOAD_REJECTED" | "ACCESS_DENIED" | "RENAMED" | "MOVED" | "CATEGORY_CHANGED" | "VERSION_ADDED" | "RESTORED"
  | "PURGE_REQUESTED" | "PURGED"
  | "SCAN_CLEAN" | "SCAN_BLOCKED" | "SCAN_CHECKSUM_MISMATCH" | "SCAN_SKIPPED" | "SCAN_ERROR" | "SCAN_REQUESTED" | "SCAN_RELEASED" | "SCAN_SHARE_CONFIRMED";

export interface HistoryEvent {
  readonly at: Date;
  readonly action: HistoryAction;
  readonly version: number;
  /** Nome de quem fez; null = tarefa do sistema. */
  readonly who: string | null;
  /** Motivo ou detalhe curto (nunca URLs nem credenciais). */
  readonly detail: string | null;
}

export type FileChangeOutcome =
  | "ok" | "unchanged" | "not_found" | "in_deliverable" | "in_published_deliverable" | "category_not_found" | "other_client" | "conflict";

/** Pedido de eliminação definitiva registado: a chave a apagar do R2. */
export interface PurgeTicket {
  readonly fileId: string;
  readonly storageKey: string;
}

type ReadScope = "all" | "own";

/**
 * A biblioteca no Postgres. Cada método filtra pela organização do actor e, com âmbito «own», pelos
 * projectos atribuídos; o que não for dele é null/«not_found» (404, sem dizer porquê). As alterações
 * gravam FileAccessLog e AuditLog na mesma transacção e são condicionais ao estado anterior.
 *
 * Unidades: renomear, eliminar, restaurar e a eliminação definitiva são de uma versão (uma linha);
 * a categoria e o projecto são do ficheiro inteiro (todas as versões do grupo).
 */
export interface LibraryStore {
  list(actor: Actor, scope: ReadScope, filters: LibraryFilters, cursor: { uploadedAt: Date; id: string } | null, limit: number): Promise<LibraryListing>;
  options(actor: Actor, scope: ReadScope): Promise<LibraryOptions>;
  detail(actor: Actor, scope: ReadScope, fileId: string): Promise<FileDetail | null>;
  /** Eventos de todas as versões do ficheiro, os mais recentes primeiro. */
  history(actor: Actor, scope: ReadScope, fileId: string, limit: number): Promise<HistoryEvent[]>;
  rename(actor: Actor, scope: ReadScope, fileId: string, name: string, request: StorageRequestContext): Promise<FileChangeOutcome>;
  setCategory(actor: Actor, scope: ReadScope, fileId: string, categoryId: string | null, request: StorageRequestContext): Promise<FileChangeOutcome>;
  /** Move o grupo inteiro (todas as versões); só para um projecto do mesmo cliente. Pode lançar StorageLimitError. */
  move(actor: Actor, scope: ReadScope, fileId: string, projectId: string, request: StorageRequestContext): Promise<FileChangeOutcome>;
  /** ADR-033: a autorização fica registada na mesma transacção, antes de eliminar. */
  softDelete(actor: Actor, scope: ReadScope, fileId: string, purgeAt: Date, approval: DeletionApproval, request: StorageRequestContext): Promise<FileChangeOutcome>;
  /** «blocked»: BLOCKED ou CHECKSUM_MISMATCH nunca se restauram (D4). */
  restore(actor: Actor, scope: ReadScope, fileId: string, request: StorageRequestContext): Promise<FileChangeOutcome | "purge_requested" | "blocked">;
  /** Fase 8: ERROR → PENDING (app_request_rescan) + SCAN_REQUESTED + AuditLog. «not_error» se não estava em ERROR. */
  requestRescan(actor: Actor, scope: ReadScope, fileId: string, request: StorageRequestContext): Promise<"ok" | "not_found" | "not_error">;
  /**
   * ADR-024: liberta o download de um NOT_SCANNED de um cliente, activo e por libertar, com a
   * justificação; SCAN_RELEASED + AuditLog CRITICAL na mesma transacção. «not_releasable» noutro caso.
   */
  releaseUnscanned(actor: Actor, scope: ReadScope, fileId: string, reason: string, request: StorageRequestContext): Promise<"ok" | "not_found" | "not_releasable">;
  /**
   * ADR-025: confirma a partilha com o cliente de um NOT_SCANNED da equipa, activo e por confirmar;
   * SCAN_SHARE_CONFIRMED + AuditLog WARNING na mesma transacção. «not_confirmable» noutro caso.
   */
  confirmShare(actor: Actor, scope: ReadScope, fileId: string, request: StorageRequestContext): Promise<"ok" | "not_found" | "not_confirmable">;
  /**
   * Marca a eliminação definitiva (AuditLog CRITICAL) de um ficheiro eliminado logicamente. Se já
   * estava pedida e por concluir, devolve o bilhete outra vez (repetir conclui).
   */
  requestPurge(actor: Actor, scope: ReadScope, fileId: string, approval: DeletionApproval, request: StorageRequestContext): Promise<PurgeTicket | "not_found" | "not_deleted" | "conflict">;
  /** Depois de o objecto sair do R2: purgedAt (a quota liberta-se pelo trigger) + PURGED. */
  markPurged(actor: Actor, scope: ReadScope, fileId: string, request: StorageRequestContext): Promise<boolean>;
}

/** Eliminação definitiva automática (tarefa de sistema, sem utilizador). */
export interface PurgeStore {
  organizations(): Promise<string[]>;
  /** Pedidos por concluir e eliminados com o prazo de restauro passado. */
  due(organizationId: string, now: Date, limit: number): Promise<{ id: string; storageKey: string; requested: boolean }[]>;
  requestPurge(organizationId: string, fileId: string, now: Date): Promise<boolean>;
  markPurged(organizationId: string, fileId: string): Promise<boolean>;
}

export interface CategoryRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly isActive: boolean;
  readonly fileCount: number;
}

export interface CategoryStore {
  list(actor: Actor): Promise<CategoryRow[]>;
  /** false se o identificador já existir na organização. */
  create(actor: Actor, slug: string, name: string, request: StorageRequestContext): Promise<boolean>;
  rename(actor: Actor, categoryId: string, name: string, request: StorageRequestContext): Promise<boolean>;
  setActive(actor: Actor, categoryId: string, active: boolean, request: StorageRequestContext): Promise<boolean>;
}

/** Destino de uma nova versão: o ficheiro actual (concluído, activo) e o seu projecto. */
export interface VersionTarget {
  readonly rootId: string;
  readonly projectId: string;
  readonly clientId: string;
  readonly categoryId: string | null;
}

// ── Verificação no servidor (fase 8, ST-8.5 e ST-8.6; ADR-022) ─────────────────────────────────

/** Leitura de um objecto inteiro, em fluxo. Só o verificador a usa; os bytes nunca vão para o disco. */
export interface ObjectReader {
  openStream(key: string): Promise<AsyncIterable<Uint8Array>>;
}

/** O antivírus (clamd, INSTREAM). Devolve a resposta tal como vem; o domínio traduz. */
export interface VirusScanner {
  scan(chunks: AsyncIterable<Uint8Array>): Promise<string>;
}

/** Um ficheiro reservado pelo verificador (scanner_claim). */
export interface ScanJob {
  readonly fileId: string;
  readonly organizationId: string;
  readonly storageKey: string;
  readonly sizeBytes: bigint;
  readonly checksumSha256: string | null;
  /** Tentativas, já contando esta. */
  readonly attempts: number;
}

export type ScanResultStatus = "CLEAN" | "BLOCKED" | "CHECKSUM_MISMATCH" | "NOT_SCANNED";

/** A fila na base, com o papel versaostudio_scanner (só as funções scanner_*). */
export interface ScanStore {
  claim(): Promise<ScanJob | null>;
  /** false se o ficheiro já não estiver por verificar. */
  record(job: ScanJob, status: ScanResultStatus, result: string | null, sha256Verified: boolean): Promise<boolean>;
  fail(job: ScanJob, reason: string): Promise<"retry" | "error" | "gone">;
}
