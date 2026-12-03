// Portas dos entregáveis no backoffice (ADR-027). A implementação Prisma está em
// src/infra/storage/deliverable-store.ts; aqui só os contratos.
import type { DeletionApproval } from "@/application/governance/deletions";
import type { Actor } from "@/domain/identity/authorization";
import type { AccessType, DeleteMode, DeliverableStatus } from "@/domain/delivery/deliverable-admin";
import type { CurrencyBalance } from "@/domain/delivery/download-policy";
import type { ScanStatus } from "@/domain/storage/scan";
import type { StorageRequestContext } from "@/application/storage/ports";

export type DeliverableScope = "all" | "own";

export interface DeliverableFilters {
  readonly status: DeliverableStatus | null;
  readonly clientId: string | null;
  readonly projectId: string | null;
  /** «due»: só os que têm a data de retenção passada e não foram eliminados (ADR-028). */
  readonly retention: "due" | null;
}

export interface DeliverableRow {
  readonly id: string;
  readonly title: string;
  readonly status: DeliverableStatus;
  readonly isProtected: boolean;
  readonly projectId: string;
  readonly projectCode: string;
  readonly projectName: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly publishedAt: Date | null;
  readonly createdAt: Date;
  /** Ficheiros activos (concluídos, não eliminados). */
  readonly fileCount: number;
  /** Data de retenção (ADR-028): quando rever para eliminar. Nada se elimina sozinho. */
  readonly purgeAt: Date | null;
}

export interface DeliverableListing {
  readonly rows: readonly DeliverableRow[];
  readonly hasMore: boolean;
}

export interface DeliverableOptions {
  readonly clients: readonly { readonly id: string; readonly name: string }[];
  readonly projects: readonly { readonly id: string; readonly code: string; readonly name: string; readonly clientId: string }[];
}

export interface DeliverableFileRow {
  readonly id: string;
  readonly fileName: string;
  readonly sizeBytes: bigint;
  readonly uploadedAt: Date;
  readonly deletedAt: Date | null;
  readonly scanStatus: ScanStatus;
  readonly scanResult: string | null;
  readonly uploadedByClient: boolean;
  readonly scanReleasedAt: Date | null;
  readonly clientShareConfirmedAt: Date | null;
}

export interface DeliverableDetail extends DeliverableRow {
  readonly description: string | null;
  readonly accessType: AccessType;
  readonly expiresAt: Date | null;
  readonly approvedAt: Date | null;
  readonly purgedAt: Date | null;
  readonly downloadLimit: number | null;
  readonly downloadCount: number;
  readonly releasedAt: Date | null;
  readonly releaseReason: string | null;
  /** Há linhas em FileAccessLog deste entregável (decide o modo da eliminação, D2). */
  readonly hasAccessLogs: boolean;
  readonly files: readonly DeliverableFileRow[];
}

/** Factos financeiros do projecto, do livro-razão. Só se carregam para quem tem ledger:read (D3). */
export interface DeliverableFinance {
  readonly balances: readonly CurrencyBalance[];
  readonly hasRegisteredCharge: boolean;
}

export type DeliverableChangeOutcome = "ok" | "not_found" | "not_allowed" | "conflict";

export interface DeliverableStore {
  list(actor: Actor, scope: DeliverableScope, filters: DeliverableFilters, cursor: { createdAt: Date; id: string } | null, limit: number): Promise<DeliverableListing>;
  options(actor: Actor, scope: DeliverableScope): Promise<DeliverableOptions>;
  find(actor: Actor, scope: DeliverableScope, id: string): Promise<DeliverableDetail | null>;
  /** Saldo e factura do projecto. Também é o que decide a etiqueta «Bloqueado: pagamento pendente». */
  finance(actor: Actor, projectId: string): Promise<DeliverableFinance>;
  /** D1: com o cliente → ARCHIVED, condicional ao estado lido. AuditLog WARNING. */
  withdraw(actor: Actor, scope: DeliverableScope, id: string, request: StorageRequestContext): Promise<DeliverableChangeOutcome>;
  /** Tira um ficheiro de um entregável fora do cliente. FileAccessLog + AuditLog. */
  detachFile(actor: Actor, scope: DeliverableScope, id: string, fileId: string, request: StorageRequestContext): Promise<DeliverableChangeOutcome>;
  /**
   * D2: apaga ou passa a PURGED, conforme o histórico lido dentro da transacção. Confere o título
   * outra vez dentro da transacção. AuditLog CRITICAL.
   */
  /** ADR-028: marca ou tira a data de retenção, num entregável não eliminado. AuditLog WARNING. */
  setRetention(actor: Actor, scope: DeliverableScope, id: string, purgeAt: Date | null, request: StorageRequestContext): Promise<DeliverableChangeOutcome>;
  /** ADR-033: `title` null na aprovação de um pedido; a autorização fica registada na mesma transacção. */
  remove(actor: Actor, scope: DeliverableScope, id: string, title: string | null, filePurgeAt: Date, approval: DeletionApproval, request: StorageRequestContext): Promise<{ outcome: "ok"; mode: DeleteMode; files: number } | { outcome: Exclude<DeliverableChangeOutcome, "ok"> | "confirmation_mismatch" }>;
}
