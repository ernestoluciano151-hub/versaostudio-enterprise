// Leituras da Área do Cliente (ADR-042 Fase 4). Cada caso de uso autoriza com requirePermission (as permissões
// do CLIENT no rbac.md, todas com âmbito «own») e lê só a empresa do actor: o âmbito vem do ClientActor, que o
// servidor resolve a cada pedido, nunca do pedido. A posse verifica-se na query (rbac.md, «Posse»).
import { requirePermission } from "@/domain/identity/authorization";
import { clientInvoiceState, openTotals } from "@/domain/portal/invoice-state";
import { isActiveProject } from "@/domain/portal/project-phase";
import {
  isValidReportMonth, luandaMonthRange, monthLabel, previousLuandaMonth, summarisePosts, type ReportMonth, type SocialSummary,
} from "@/domain/portal/social-report";
import type { ClientActor } from "@/application/client-auth/resolve-client";
import {
  proposalState, toPortalAccountManager, toPortalDeliverable, toPortalInvoice, toPortalMessage, toPortalPayment, toPortalProject, toPortalProposal,
  toPortalRequest, toPortalReview, toPortalThread,
  type PortalAccountManager, type PortalDeliverable, type PortalInvoice, type PortalMessage, type PortalPayment, type PortalProject, type PortalProposal,
  type PortalRequest, type PortalReview, type PortalThread,
} from "./dto";
import type { ClientScope, PortalDeps } from "./ports";

export function scopeOf(actor: ClientActor): ClientScope {
  return { organizationId: actor.organizationId, clientId: actor.clientId, userId: actor.userId };
}

const notNull = <T>(value: T | null): value is T => value !== null;

export async function listPortalProjects(deps: PortalDeps, actor: ClientActor): Promise<PortalProject[]> {
  requirePermission(actor, "project:read");
  return (await deps.store.projects(scopeOf(actor))).map(toPortalProject).filter(notNull);
}

/** `null` = não existe, é de outra empresa ou foi cancelado: o ecrã responde 404. */
export async function getPortalProject(deps: PortalDeps, actor: ClientActor, projectId: string): Promise<PortalProject | null> {
  requirePermission(actor, "project:read");
  const record = await deps.store.project(scopeOf(actor), projectId);
  return record ? toPortalProject(record) : null;
}

export async function listPortalProposals(deps: PortalDeps, actor: ClientActor, now: Date): Promise<PortalProposal[]> {
  requirePermission(actor, "proposal:read");
  return (await deps.store.proposals(scopeOf(actor))).map((p) => toPortalProposal(p, now));
}

export async function listPortalInvoices(deps: PortalDeps, actor: ClientActor, now: Date): Promise<PortalInvoice[]> {
  requirePermission(actor, "invoice:read");
  return (await deps.store.invoices(scopeOf(actor), now)).map((i) => toPortalInvoice(i, now));
}

/** Quantos pedidos de pagamento o portal mostra (os mais recentes). */
export const PORTAL_PAYMENTS_LIMIT = 50;

/** Pedidos de pagamento da empresa (ADR-046, requisito 8): payment:read com âmbito «own» (rbac.md). */
export async function listPortalPayments(deps: PortalDeps, actor: ClientActor, now: Date): Promise<PortalPayment[]> {
  requirePermission(actor, "payment:read");
  return (await deps.store.paymentRequests(scopeOf(actor), PORTAL_PAYMENTS_LIMIT)).map((r) => toPortalPayment(r, now));
}

export async function listPortalDeliverables(deps: PortalDeps, actor: ClientActor, now: Date): Promise<PortalDeliverable[]> {
  requirePermission(actor, "deliverable:read");
  return (await deps.store.deliverables(scopeOf(actor), now)).map(toPortalDeliverable);
}

export async function listPortalRequests(deps: PortalDeps, actor: ClientActor): Promise<PortalRequest[]> {
  requirePermission(actor, "client:read");
  return (await deps.store.serviceRequests(scopeOf(actor))).map(toPortalRequest);
}

/** As conversas com mensagens: a de atendimento da empresa primeiro (ADR-048 §6), depois as dos projectos. */
export async function listPortalThreads(deps: PortalDeps, actor: ClientActor): Promise<PortalThread[]> {
  requirePermission(actor, "project:read");
  const threads = (await deps.store.threads(scopeOf(actor))).map(toPortalThread);
  return [...threads.filter((t) => t.projectId === null), ...threads.filter((t) => t.projectId !== null)];
}

/** `projectId` vazio: a conversa de atendimento. `null` = o projecto não é da empresa: 404. */
export async function getPortalMessages(deps: PortalDeps, actor: ClientActor, projectId: string | null): Promise<PortalMessage[] | null> {
  requirePermission(actor, "project:read");
  const records = await deps.store.projectMessages(scopeOf(actor), projectId);
  return records ? records.map((m) => toPortalMessage(m, actor.userId)) : null;
}

export async function listPendingReviews(deps: PortalDeps, actor: ClientActor): Promise<PortalReview[]> {
  requirePermission(actor, "deliverable:read");
  const scope = scopeOf(actor);
  const projects = (await deps.store.projects(scope)).filter((p) => isActiveProject(p.status));
  const own = new Set(projects.map((p) => p.id));
  // A fonte recebe só os projectos da empresa; o filtro repete-se aqui para que uma fonte errada não mostre nada alheio.
  return (await deps.reviews.pending(scope, projects)).filter((r) => own.has(r.projectId) && r.status === "pending").map(toPortalReview);
}

export interface PortalMonthlyReport {
  readonly month: ReportMonth;
  readonly label: string;
  readonly summary: SocialSummary;
}

/** Relatório do mês (por omissão, o último mês fechado). `null` = a empresa não tem gestão de redes. */
export async function getPortalMonthlyReport(deps: PortalDeps, actor: ClientActor, now: Date, month?: ReportMonth): Promise<PortalMonthlyReport | null> {
  requirePermission(actor, "client:read");
  const scope = scopeOf(actor);
  if (!(await deps.store.hasSocialManagement(scope))) return null;
  const target = month && isValidReportMonth(month) ? month : previousLuandaMonth(now);
  const posts = await deps.store.socialPosts(scope, luandaMonthRange(target));
  return { month: target, label: monthLabel(target), summary: summarisePosts(posts) };
}

export interface PortalOverview {
  readonly activeProjects: number;
  readonly pendingApprovals: number;
  readonly nextDelivery: { readonly projectId: string; readonly projectName: string; readonly title: string; readonly dueAt: Date } | null;
  readonly openInvoices: { readonly count: number; readonly totals: readonly { readonly currency: string; readonly amountMinor: bigint }[] };
  readonly unreadMessages: number;
  readonly accountManager: PortalAccountManager | null;
}

/** O resumo do Início: projectos activos, aprovações pendentes, próxima entrega, facturas em aberto. */
export async function getPortalOverview(deps: PortalDeps, actor: ClientActor, now: Date): Promise<PortalOverview> {
  requirePermission(actor, "project:read");
  requirePermission(actor, "proposal:read");
  requirePermission(actor, "invoice:read");
  requirePermission(actor, "client:read");
  const scope = scopeOf(actor);
  const [projects, proposals, invoices, unreadMessages, manager] = await Promise.all([
    deps.store.projects(scope), deps.store.proposals(scope), deps.store.invoices(scope, now), deps.store.unreadMessages(scope), deps.store.accountManager(scope),
  ]);
  const active = projects.filter((p) => isActiveProject(p.status));
  const reviews = (await deps.reviews.pending(scope, active)).filter((r) => r.status === "pending" && active.some((p) => p.id === r.projectId));

  // Próxima entrega: a etapa por concluir mais próxima; sem etapas, a data prevista do projecto.
  const candidates = active
    .flatMap((p) => {
      if (p.nextMilestone) return [{ projectId: p.id, projectName: p.name, title: p.nextMilestone.title, dueAt: p.nextMilestone.dueAt }];
      if (p.targetDate) return [{ projectId: p.id, projectName: p.name, title: "Entrega prevista", dueAt: p.targetDate }];
      return [];
    })
    .filter((c) => c.dueAt.getTime() >= now.getTime() - 86_400_000)
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());

  const unpaid = invoices.filter((i) => clientInvoiceState(i, now) !== "paga");
  return {
    activeProjects: active.length,
    pendingApprovals: proposals.filter((p) => proposalState(p, now) === "pendente").length + reviews.length,
    nextDelivery: candidates[0] ?? null,
    openInvoices: { count: unpaid.length, totals: openTotals(invoices, now) },
    unreadMessages,
    accountManager: manager ? toPortalAccountManager(manager) : null,
  };
}

/** O menu mostra «Relatórios» só a quem tem gestão de redes. */
export async function hasPortalReports(deps: PortalDeps, actor: ClientActor): Promise<boolean> {
  requirePermission(actor, "client:read");
  return deps.store.hasSocialManagement(scopeOf(actor));
}
