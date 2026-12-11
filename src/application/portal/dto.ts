// O que sai para o ecrã do cliente (ADR-042 §3 «Nada interno chega ao cliente»). Cada DTO é um objecto Zod
// estrito construído campo a campo a partir dos registos da porta: um campo a mais (custo, margem, saldo,
// nota interna, chave de ficheiro, atribuição) faz a validação falhar em vez de chegar ao browser.
import { z } from "zod";
import { referenceDisplay } from "@/domain/billing/payment-request";
import { CORE_SERVICES } from "@/domain/content/core-services";
import { clientInvoiceState, INVOICE_STATE_LABELS, INVOICE_TYPE_LABELS } from "@/domain/portal/invoice-state";
import { isActiveProject, phaseLabel, portalPhaseOf, PROJECT_TYPE_LABELS, projectProgress } from "@/domain/portal/project-phase";
import { REQUEST_STATUS_LABELS } from "@/domain/portal/service-request";
import { safeFileName } from "@/domain/storage/download-name";
import type {
  AccountManagerRecord, CompanyUserRecord, DeliverableRecord, InvoiceRecord, MessageRecord, PaymentRequestRecord, ProjectRecord, ProposalRecord, ReviewItem,
  ServiceRequestRecord, ThreadRecord,
} from "./ports";

const id = z.string().min(1).max(64);
const text = (max: number) => z.string().max(max);
const date = z.date();
const minor = z.bigint();
const currency = z.string().regex(/^[A-Z]{3}$/);

const phaseKey = z.enum(["briefing", "proposta", "producao", "edicao", "revisao", "entrega"]);

export const portalProjectSchema = z.strictObject({
  id, code: text(64), name: text(200), typeLabel: text(80),
  phase: phaseKey, phaseLabel: text(40), progress: z.number().int().min(0).max(100), active: z.boolean(),
  startDate: date.nullable(), targetDate: date.nullable(),
  nextMilestone: z.strictObject({ title: text(200), dueAt: date }).nullable(),
});
export type PortalProject = z.infer<typeof portalProjectSchema>;

/** `null` para um projecto que o cliente não vê (cancelado). */
export function toPortalProject(record: ProjectRecord): PortalProject | null {
  const phase = portalPhaseOf(record.status);
  if (phase === null) return null;
  return portalProjectSchema.parse({
    id: record.id, code: record.code, name: record.name, typeLabel: PROJECT_TYPE_LABELS[record.type],
    phase, phaseLabel: phaseLabel(phase),
    progress: projectProgress(record.status, { total: record.milestonesTotal, done: record.milestonesDone }),
    active: isActiveProject(record.status), startDate: record.startDate, targetDate: record.targetDate,
    nextMilestone: record.nextMilestone ? { title: record.nextMilestone.title, dueAt: record.nextMilestone.dueAt } : null,
  });
}

export type ProposalState = "pendente" | "alteracoes" | "aceite" | "recusada" | "expirada";
const PROPOSAL_STATE_LABELS: Readonly<Record<ProposalState, string>> = {
  pendente: "Aguarda a sua aprovação", alteracoes: "Alterações pedidas", aceite: "Aprovada", recusada: "Recusada", expirada: "Expirada",
};

export const portalProposalSchema = z.strictObject({
  id, number: text(64), version: z.number().int().positive(), title: text(200),
  state: z.enum(["pendente", "alteracoes", "aceite", "recusada", "expirada"]), stateLabel: text(60),
  currency, subtotalMinor: minor, taxMinor: minor, totalMinor: minor, validUntil: date, sentAt: date.nullable(),
  hasPdf: z.boolean(),
  /** O comentário que a própria empresa deixou ao pedir alterações ou ao aprovar. */
  responseComment: text(2000).nullable(), respondedAt: date.nullable(),
});
export type PortalProposal = z.infer<typeof portalProposalSchema>;

export function proposalState(record: Pick<ProposalRecord, "status" | "validUntil"> & { readonly response?: ProposalRecord["response"] }, now: Date): ProposalState {
  if (record.status === "ACCEPTED") return "aceite";
  if (record.status === "REJECTED") return "recusada";
  if (record.response?.decision === "CHANGES_REQUESTED") return "alteracoes";
  if (record.status === "EXPIRED" || record.validUntil.getTime() < now.getTime()) return "expirada";
  return "pendente";
}

export function toPortalProposal(record: ProposalRecord, now: Date): PortalProposal {
  const state = proposalState(record, now);
  return portalProposalSchema.parse({
    id: record.id, number: record.number, version: record.version, title: record.title, state, stateLabel: PROPOSAL_STATE_LABELS[state],
    currency: record.currency, subtotalMinor: record.subtotalMinor, taxMinor: record.taxMinor, totalMinor: record.totalMinor,
    validUntil: record.validUntil, sentAt: record.sentAt, hasPdf: record.hasPdf,
    responseComment: record.response?.comment ?? null, respondedAt: record.response?.createdAt ?? null,
  });
}

export const portalInvoiceSchema = z.strictObject({
  id, number: text(64), typeLabel: text(40),
  state: z.enum(["paga", "por_pagar", "vencida"]), stateLabel: text(20),
  currency, totalMinor: minor, dueMinor: minor, issuedAt: date, dueAt: date.nullable(), paidAt: date.nullable(),
  projectName: text(200).nullable(), hasPdf: z.boolean(),
  paymentReference: z.strictObject({ entity: text(16).nullable(), reference: text(64), expiresAt: date }).nullable(),
});
export type PortalInvoice = z.infer<typeof portalInvoiceSchema>;

export function toPortalInvoice(record: InvoiceRecord, now: Date): PortalInvoice {
  const state = clientInvoiceState({ status: record.status, number: record.number, issuedAt: record.issuedAt, dueAt: record.dueAt, dueMinor: record.dueMinor }, now);
  return portalInvoiceSchema.parse({
    id: record.id, number: record.number, typeLabel: INVOICE_TYPE_LABELS[record.type], state, stateLabel: INVOICE_STATE_LABELS[state],
    currency: record.currency, totalMinor: record.totalMinor, dueMinor: state === "paga" ? 0n : record.dueMinor,
    issuedAt: record.issuedAt, dueAt: record.dueAt, paidAt: record.paidAt, projectName: record.projectName, hasPdf: record.hasPdf,
    // A referência só interessa enquanto há o que pagar.
    paymentReference: state !== "paga" && record.paymentReference
      ? { entity: record.paymentReference.entity, reference: record.paymentReference.reference, expiresAt: record.paymentReference.expiresAt }
      : null,
  });
}

/**
 * Pedido de pagamento no portal (ADR-046, requisito 8). A entidade, a referência e a validade só vão num pedido por
 * pagar com a referência dentro da validade: uma referência expirada não se mostra como se pudesse ser paga.
 */
export const portalPaymentSchema = z.strictObject({
  id, description: text(200), currency, amountMinor: minor,
  state: z.enum(["por_pagar", "pago"]), stateLabel: text(20),
  projectId: id.nullable(), projectName: text(200).nullable(), createdAt: date, paidAt: date.nullable(),
  referenceState: z.enum(["active", "expired", "none"]),
  reference: z.strictObject({ entity: text(16), reference: text(64), expiresAt: date }).nullable(),
});
export type PortalPayment = z.infer<typeof portalPaymentSchema>;

export function toPortalPayment(record: PaymentRequestRecord, now: Date): PortalPayment {
  const open = record.status === "OPEN";
  const referenceState = open ? referenceDisplay(record.lastPayment, now) : "none";
  const ref = record.lastPayment?.reference ?? null;
  return portalPaymentSchema.parse({
    id: record.id, description: record.description, currency: record.currency, amountMinor: record.amountMinor,
    state: open ? "por_pagar" : "pago", stateLabel: open ? "Por pagar" : "Pago",
    projectId: record.projectId, projectName: record.projectName, createdAt: record.createdAt, paidAt: record.paidAt,
    referenceState,
    reference: referenceState === "active" && ref !== null ? { entity: ref.entity, reference: ref.reference, expiresAt: ref.expiresAt } : null,
  });
}

const KIND_LABELS = { PHOTO: "Fotografia", VIDEO: "Vídeo", AUDIO: "Áudio", DOCUMENT: "Documento", DESIGN_SOURCE: "Ficheiro de design", ARCHIVE: "Arquivo ZIP", OTHER: "Ficheiro" } as const;
const DELIVERABLE_STATUS_LABELS = { PUBLISHED: "Disponível", CLIENT_REVIEW: "Em revisão", REVISION_REQUESTED: "Alterações pedidas", APPROVED: "Aprovado" } as const;

export const portalDeliverableSchema = z.strictObject({
  id, title: text(200), description: text(4000).nullable(), projectId: id, projectName: text(200),
  statusLabel: text(40), publishedAt: date, awaitingPayment: z.boolean(),
  files: z.array(z.strictObject({ id, name: text(180), kindLabel: text(40), sizeBytes: minor, date })),
});
export type PortalDeliverable = z.infer<typeof portalDeliverableSchema>;

export function toPortalDeliverable(record: DeliverableRecord): PortalDeliverable {
  return portalDeliverableSchema.parse({
    id: record.id, title: record.title, description: record.description, projectId: record.projectId, projectName: record.projectName,
    // Por pagar, o estado que importa ao cliente é esse: o «Disponível» contradizia o 402 do download.
    statusLabel: record.awaitingPayment ? "A aguardar pagamento" : DELIVERABLE_STATUS_LABELS[record.status], publishedAt: record.publishedAt,
    awaitingPayment: record.awaitingPayment,
    files: record.files.map((f) => ({ id: f.id, name: safeFileName(f.name), kindLabel: KIND_LABELS[f.kind], sizeBytes: f.sizeBytes, date: f.completedAt })),
  });
}

const SERVICE_NAMES: ReadonlyMap<string, string> = new Map(CORE_SERVICES.map((s) => [s.key, s.name]));

export const portalRequestSchema = z.strictObject({
  id, serviceName: text(80), description: text(2000), desiredBy: date.nullable(),
  status: z.enum(["RECEIVED", "IN_REVIEW", "ACCEPTED", "DECLINED"]), statusLabel: text(40),
  projectId: id.nullable(), projectName: text(200).nullable(), attachmentCount: z.number().int().min(0), createdAt: date,
});
export type PortalRequest = z.infer<typeof portalRequestSchema>;

export function toPortalRequest(record: ServiceRequestRecord): PortalRequest {
  return portalRequestSchema.parse({
    id: record.id, serviceName: SERVICE_NAMES.get(record.serviceKey) ?? "Outro serviço", description: record.description,
    desiredBy: record.desiredBy, status: record.status, statusLabel: REQUEST_STATUS_LABELS[record.status],
    projectId: record.projectId, projectName: record.projectName, attachmentCount: record.attachmentCount, createdAt: record.createdAt,
  });
}

export const portalMessageSchema = z.strictObject({
  id, body: text(2000), fromClient: z.boolean(), mine: z.boolean(), authorName: text(120), createdAt: date,
  /** Para as mensagens da equipa: o cliente já a leu. Para as do cliente: a equipa já a leu. */
  read: z.boolean(),
  /** Quando o outro lado a leu (ADR-048 §3.3, o «Visto»); `null` por ler. */
  readAt: date.nullable(),
  /** A mensagem que abriu um pedido de serviço. */
  fromRequest: z.boolean(),
});
export type PortalMessage = z.infer<typeof portalMessageSchema>;

export function toPortalMessage(record: MessageRecord, viewerId: string): PortalMessage {
  return portalMessageSchema.parse({
    id: record.id, body: record.body, fromClient: record.fromClient, mine: record.authorId === viewerId,
    authorName: record.authorName, createdAt: record.createdAt, read: record.readAt !== null, readAt: record.readAt,
    fromRequest: record.requestId !== null,
  });
}

/** `projectId` vazio: a conversa de atendimento da empresa. */
export const portalThreadSchema = z.strictObject({ projectId: id.nullable(), projectName: text(200).nullable(), lastMessageAt: date, unread: z.number().int().min(0) });
export type PortalThread = z.infer<typeof portalThreadSchema>;

export function toPortalThread(record: ThreadRecord): PortalThread {
  return portalThreadSchema.parse({ projectId: record.projectId, projectName: record.projectName, lastMessageAt: record.lastMessageAt, unread: record.unread });
}

export const portalAccountManagerSchema = z.strictObject({ name: text(120), firstName: text(60) });
export type PortalAccountManager = z.infer<typeof portalAccountManagerSchema>;

export function toPortalAccountManager(record: AccountManagerRecord): PortalAccountManager {
  const name = record.name.trim();
  return portalAccountManagerSchema.parse({ name, firstName: name.split(/\s+/)[0] ?? name });
}

export const portalReviewSchema = z.strictObject({
  id: text(120), projectId: id, projectName: text(200), title: text(200), versionLabel: text(20),
  kind: z.enum(["video", "photos"]), durationSec: z.number().int().min(0).nullable(),
  status: z.enum(["pending", "approved", "changes_requested"]), submittedAt: date,
  comments: z.array(z.strictObject({
    id: text(120), timecodeMs: z.number().int().min(0).nullable(), authorName: text(120), fromClient: z.boolean(), text: text(2000), createdAt: date,
  })),
  example: z.boolean(),
});
export type PortalReview = z.infer<typeof portalReviewSchema>;

export function toPortalReview(item: ReviewItem): PortalReview {
  return portalReviewSchema.parse({
    id: item.id, projectId: item.projectId, projectName: item.projectName, title: item.title, versionLabel: item.versionLabel,
    kind: item.kind, durationSec: item.durationSec, status: item.status, submittedAt: item.submittedAt,
    comments: item.comments.map((c) => ({ id: c.id, timecodeMs: c.timecodeMs, authorName: c.authorName, fromClient: c.fromClient, text: c.text, createdAt: c.createdAt })),
    example: item.example,
  });
}

export const portalCompanyUserSchema = z.strictObject({
  name: text(120), email: text(254), isPrimary: z.boolean(), twoFactorEnabled: z.boolean(), lastLoginAt: date.nullable(), isMe: z.boolean(),
});
export type PortalCompanyUser = z.infer<typeof portalCompanyUserSchema>;

export function toPortalCompanyUser(record: CompanyUserRecord, viewerId: string): PortalCompanyUser {
  return portalCompanyUserSchema.parse({
    name: record.name, email: record.email, isPrimary: record.isPrimary, twoFactorEnabled: record.twoFactorEnabled,
    lastLoginAt: record.lastLoginAt, isMe: record.userId === viewerId,
  });
}
