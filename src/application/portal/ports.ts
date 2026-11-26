// Portas da Área do Cliente (ADR-036 Fase 4): a camada de acesso aos dados do portal. A implementação Prisma
// está em src/infra/portal/; aqui só os contratos. Cada método recebe o âmbito do cliente (organização +
// empresa + utilizador) e a implementação põe organizationId E clientId no where (CLAUDE.md regra 8), dentro
// de withTenant (RLS). Um id de outra empresa dá `null`, que o ecrã mostra como 404.
//
// Os registos daqui já vêm estreitos (só colunas que o cliente pode ver); os DTOs de dto.ts são a segunda
// barreira, com Zod estrito. Custos, margens, saldos, notas internas, atribuições, chaves de ficheiros e
// ficheiros não publicados nunca saem da base para o portal.
import type { RequestContext } from "@/application/identity/ports";
import type { InvoiceStatusValue, InvoiceTypeValue } from "@/domain/portal/invoice-state";
import type { ProjectStatusValue, ProjectTypeValue } from "@/domain/portal/project-phase";
import type { RequestStatusValue, ValidRequest } from "@/domain/portal/service-request";
import type { PostMetrics } from "@/domain/portal/social-report";

/** A empresa do cliente com sessão iniciada. Vem sempre do ClientActor, nunca do pedido. */
export interface ClientScope {
  readonly organizationId: string;
  readonly clientId: string;
  readonly userId: string;
}

export interface ProjectRecord {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly type: ProjectTypeValue;
  readonly status: ProjectStatusValue;
  readonly startDate: Date | null;
  readonly targetDate: Date | null;
  readonly milestonesTotal: number;
  readonly milestonesDone: number;
  /** A próxima etapa por concluir com data (a mais próxima). */
  readonly nextMilestone: { readonly title: string; readonly dueAt: Date } | null;
}

export type ProposalStatusValue = "SENT" | "VIEWED" | "ACCEPTED" | "REJECTED" | "EXPIRED";

export interface ProposalRecord {
  readonly id: string;
  readonly number: string;
  readonly version: number;
  readonly title: string;
  readonly status: ProposalStatusValue;
  readonly currency: string;
  readonly subtotalMinor: bigint;
  readonly taxMinor: bigint;
  readonly totalMinor: bigint;
  readonly validUntil: Date;
  readonly sentAt: Date | null;
  readonly respondedAt: Date | null;
}

export interface InvoiceRecord {
  readonly id: string;
  readonly number: string;
  readonly type: InvoiceTypeValue;
  readonly status: InvoiceStatusValue;
  readonly currency: string;
  readonly totalMinor: bigint;
  readonly dueMinor: bigint;
  readonly issuedAt: Date;
  readonly dueAt: Date | null;
  readonly paidAt: Date | null;
  readonly projectName: string | null;
  readonly hasPdf: boolean;
  /** Referência Multicaixa ainda válida, se a equipa gerou uma. */
  readonly paymentReference: { readonly entity: string | null; readonly reference: string; readonly expiresAt: Date } | null;
}

export type FileKindValue = "PHOTO" | "VIDEO" | "AUDIO" | "DOCUMENT" | "DESIGN_SOURCE" | "ARCHIVE" | "OTHER";

export interface DeliverableRecord {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly projectId: string;
  readonly projectName: string;
  readonly status: "PUBLISHED" | "CLIENT_REVIEW" | "REVISION_REQUESTED" | "APPROVED";
  readonly publishedAt: Date;
  /** Só os ficheiros publicados neste entregável, concluídos, activos e que já podem chegar ao cliente. */
  readonly files: readonly { readonly id: string; readonly name: string; readonly kind: FileKindValue; readonly sizeBytes: bigint; readonly completedAt: Date }[];
}

export interface ServiceRequestRecord {
  readonly id: string;
  readonly serviceKey: string;
  readonly description: string;
  readonly desiredBy: Date | null;
  readonly status: RequestStatusValue;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly attachmentCount: number;
  readonly createdAt: Date;
}

export interface MessageRecord {
  readonly id: string;
  readonly body: string;
  readonly fromClient: boolean;
  readonly authorId: string;
  readonly authorName: string;
  readonly readAt: Date | null;
  readonly createdAt: Date;
}

export interface ThreadRecord {
  readonly projectId: string;
  readonly projectName: string;
  readonly lastMessageAt: Date;
  /** Mensagens da equipa ainda por ler pelo cliente. */
  readonly unread: number;
}

export interface AccountManagerRecord {
  readonly name: string;
}

/** Dados do portal no Postgres. Escritas com AuditLog na mesma transacção (CLAUDE.md regra 16). */
export interface PortalStore {
  projects(scope: ClientScope): Promise<ProjectRecord[]>;
  project(scope: ClientScope, projectId: string): Promise<ProjectRecord | null>;
  proposals(scope: ClientScope): Promise<ProposalRecord[]>;
  invoices(scope: ClientScope, now: Date): Promise<InvoiceRecord[]>;
  deliverables(scope: ClientScope, now: Date): Promise<DeliverableRecord[]>;
  serviceRequests(scope: ClientScope): Promise<ServiceRequestRecord[]>;
  threads(scope: ClientScope): Promise<ThreadRecord[]>;
  /** `null` = o projecto não é da empresa (ou não existe). */
  projectMessages(scope: ClientScope, projectId: string): Promise<MessageRecord[] | null>;
  unreadMessages(scope: ClientScope): Promise<number>;
  accountManager(scope: ClientScope): Promise<AccountManagerRecord | null>;
  /** Publicações feitas no intervalo [start, end) para esta empresa. */
  socialPosts(scope: ClientScope, range: { readonly start: Date; readonly end: Date }): Promise<PostMetrics[]>;
  /** Tem gestão de redes: alguma publicação feita para esta empresa. */
  hasSocialManagement(scope: ClientScope): Promise<boolean>;

  // Escritas. Os casos de uso que as chamam (com permissões e aviso à equipa) chegam nas Fases 5 e 6.
  /** `null` = o projecto indicado não é da empresa. */
  createServiceRequest(scope: ClientScope, input: ValidRequest, request: RequestContext): Promise<{ readonly id: string } | null>;
  /** `null` = o projecto não é da empresa (ou não existe, ou foi cancelado). */
  postProjectMessage(scope: ClientScope, projectId: string, body: string, request: RequestContext): Promise<{ readonly id: string } | null>;
  /** Marca como lidas as mensagens da equipa no projecto. `null` = o projecto não é da empresa. */
  markProjectMessagesRead(scope: ClientScope, projectId: string): Promise<number | null>;
}

export type ReviewStatus = "pending" | "approved" | "changes_requested";

export interface ReviewComment {
  readonly id: string;
  readonly timecodeMs: number | null;
  readonly authorName: string;
  readonly fromClient: boolean;
  readonly text: string;
  readonly createdAt: Date;
}

/** Uma versão para aprovação (vídeo V2, galeria…), com os comentários por timecode. */
export interface ReviewItem {
  readonly id: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly title: string;
  /** «V2» */
  readonly versionLabel: string;
  readonly kind: "video" | "photos";
  readonly durationSec: number | null;
  readonly status: ReviewStatus;
  readonly submittedAt: Date;
  readonly comments: readonly ReviewComment[];
  /** Dado de exemplo (ADR-036 D4): nunca em produção. */
  readonly example: boolean;
}

/**
 * Versões de vídeo e fotografia para aprovação, com comentários por timecode.
 * TODO(ADR-036 D2): ligar às entidades de feature/paineis-equipa (Approval, EditVersion, ReviewComment) depois
 * da fusão. Até lá, dados de exemplo por trás desta porta, e só fora de produção.
 */
export interface ClientReviewSource {
  /** Itens por aprovar dos projectos indicados (já filtrados pela empresa do cliente). */
  pending(scope: ClientScope, projects: readonly Pick<ProjectRecord, "id" | "name" | "type" | "status">[]): Promise<ReviewItem[]>;
}

export interface PortalDeps {
  readonly store: PortalStore;
  readonly reviews: ClientReviewSource;
}
