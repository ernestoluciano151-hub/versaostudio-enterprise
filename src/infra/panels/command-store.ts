import "server-only";
import type {
  Amount, CommandDeps, CommandStore, Decision, FeedItem, KpiFacts, KpiScope, LiveMember, MonthTotals,
  PendingApproval, PendingExpense, UnreadReport,
} from "@/application/panels/command-center";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import {
  type MonthWindow, type OperationalFacts, type ProjectStatus, type RankRow, PROJECT_DONE_STATUSES, monthKeyOf,
} from "@/domain/panels/command";
import { OPEN_TASK_STATUSES, WORK_LIMITS, clip } from "@/domain/panels/work";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { type TenantClient, withTenant } from "@/infra/db/tenant";

// Centro de Comando (ADR-034, Fase 5). Lê com o contexto do actor (RLS) e o filtro da organização em cada consulta;
// cada método abre uma transacção e lê em sequência (uma ligação de cada vez). As decisões escrevem a decisão, a
// auditoria, o feed e o aviso a quem pediu na mesma transacção; quem decide e quando, escreve-o a base (011).
//
// Facturação: conta FACTURAS (INVOICE) emitidas menos NOTAS DE CRÉDITO, sem rascunhos nem anuladas. Os RECIBOS
// ficam de fora porque recibam facturas já contadas (somá-los contaria o mesmo dinheiro duas vezes); as
// PRÓ-FORMAS não são facturação.

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const ISSUED = ["ISSUED", "PARTIALLY_PAID", "PAID", "OVERDUE"] as const;
const OPEN_LEADS = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION"] as const;
/** `spentOn` é uma data (00:00 UTC do dia); o início do mês de Luanda é às 23:00 UTC da véspera. */
const asDate = (luandaInstant: Date) => new Date(luandaInstant.getTime() + 3_600_000);

async function activeMembers(tx: TenantClient, organizationId: string, userIds: readonly string[]): Promise<Map<string, { name: string; role: StaffRole }>> {
  if (userIds.length === 0) return new Map();
  const rows = await tx.membership.findMany({
    where: { organizationId, userId: { in: [...new Set(userIds)] }, isActive: true, role: { not: "CLIENT" }, user: { deletedAt: null } },
    select: { role: true, user: { select: { id: true, name: true } } },
  });
  return new Map(rows.map((r) => [r.user.id, { name: r.user.name, role: r.role as StaffRole }]));
}

async function invoicedBetween(tx: TenantClient, organizationId: string, from: Date, to: Date) {
  return tx.invoice.findMany({
    where: { organizationId, type: { in: ["INVOICE", "CREDIT_NOTE"] }, status: { in: [...ISSUED] }, voidedAt: null, issuedAt: { gte: from, lt: to } },
    select: { type: true, currency: true, totalMinor: true, issuedAt: true },
    take: 20_000,
  });
}

function net(rows: readonly { type: string; currency: string; totalMinor: bigint }[]): Amount[] {
  const out = new Map<string, bigint>();
  for (const r of rows) out.set(r.currency, (out.get(r.currency) ?? 0n) + (r.type === "CREDIT_NOTE" ? -r.totalMinor : r.totalMinor));
  return [...out].map(([currency, amountMinor]) => ({ currency, amountMinor }));
}

export class PrismaCommandStore implements CommandStore {
  kpis(actor: Actor, scope: KpiScope, monthStart: Date, now: Date): Promise<KpiFacts> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      let invoiced: Amount[] | null = null;
      let approvedExpenses: Amount[] | null = null;
      if (scope.finance) {
        invoiced = net(await invoicedBetween(tx, org, monthStart, now));
        const expenses = await tx.expense.groupBy({
          by: ["currency"], where: { organizationId: org, status: "APPROVED", spentOn: { gte: asDate(monthStart) } }, _sum: { amountMinor: true },
        });
        approvedExpenses = expenses.map((e) => ({ currency: e.currency, amountMinor: e._sum.amountMinor ?? 0n }));
      }
      const openLeads = scope.leads ? await tx.lead.count({ where: { organizationId: org, deletedAt: null, status: { in: [...OPEN_LEADS] } } }) : null;
      const pendingProposals = scope.proposals
        ? await tx.proposal.count({ where: { organizationId: org, status: { in: ["SENT", "VIEWED"] }, validUntil: { gte: now } } })
        : null;
      const lateProjects = scope.projects
        ? await tx.project.count({ where: { organizationId: org, targetDate: { lt: now }, status: { notIn: [...PROJECT_DONE_STATUSES] } } })
        : null;
      let teamDeadlines: KpiFacts["teamDeadlines"] = null;
      if (scope.tasks) {
        const done = await tx.task.findMany({
          where: { organizationId: org, status: "DONE", completedAt: { gte: monthStart }, dueAt: { not: null } },
          select: { completedAt: true, dueAt: true }, take: 20_000,
        });
        teamDeadlines = { withDue: done.length, onTime: done.filter((t) => t.completedAt && t.dueAt && t.completedAt <= t.dueAt).length };
      }
      return { invoiced, approvedExpenses, openLeads, pendingProposals, lateProjects, teamDeadlines };
    });
  }

  alertFacts(actor: Actor, now: Date, scope: { tasks: boolean; projects: boolean; deletions: boolean; storage: boolean }): Promise<OperationalFacts> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const open = { organizationId: org, status: { in: [...OPEN_TASK_STATUSES] } };
      const overdueTasks = scope.tasks ? await tx.task.count({ where: { ...open, dueAt: { lt: now } } }) : 0;
      const unassignedTasks = scope.tasks ? await tx.task.count({ where: { ...open, assigneeId: null } }) : 0;
      const lateProjects = scope.projects
        ? await tx.project.count({ where: { organizationId: org, targetDate: { lt: now }, status: { notIn: [...PROJECT_DONE_STATUSES] } } })
        : 0;
      const pendingDeletions = scope.deletions ? await tx.deletionRequest.count({ where: { organizationId: org, status: "PENDING" } }) : 0;
      let storagePct: number | null = null;
      if (scope.storage) {
        const policy = await tx.storagePolicy.findUnique({ where: { organizationId: org }, select: { organizationQuotaBytes: true } });
        const quota = policy?.organizationQuotaBytes ?? null;
        if (quota && quota > 0n) {
          const usage = await tx.storageUsage.findFirst({ where: { organizationId: org, scope: "ORGANIZATION" }, select: { usedBytes: true } });
          storagePct = Number(((usage?.usedBytes ?? 0n) * 100n) / quota);
        }
      }
      return { overdueTasks, unassignedTasks, lateProjects, pendingDeletions, storagePct };
    });
  }

  pendingApprovals(actor: Actor): Promise<PendingApproval[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.approval.findMany({
        where: { organizationId: actor.organizationId, status: "PENDING" },
        select: {
          id: true, kind: true, summary: true, requestedById: true, createdAt: true,
          requestedBy: { select: { name: true } },
          proposal: { select: { number: true, title: true } }, deliverable: { select: { title: true } },
        },
        orderBy: { createdAt: "asc" }, take: 50,
      });
      return rows.map((r) => ({
        id: r.id, kind: r.kind, summary: r.summary, requestedBy: r.requestedBy.name, requestedById: r.requestedById, createdAt: r.createdAt,
        target: r.proposal ? `${r.proposal.number} · ${r.proposal.title}` : (r.deliverable?.title ?? null),
      }));
    });
  }

  pendingExpenses(actor: Actor, withAmounts: boolean): Promise<PendingExpense[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.expense.findMany({
        where: { organizationId: actor.organizationId, status: "SUBMITTED" },
        select: {
          id: true, category: true, description: true, amountMinor: true, currency: true, spentOn: true, submittedById: true,
          submittedBy: { select: { name: true } }, project: { select: { code: true, name: true } },
        },
        orderBy: { createdAt: "asc" }, take: 50,
      });
      return rows.map((r) => ({
        id: r.id, category: r.category, description: r.description, spentOn: r.spentOn,
        amount: withAmounts ? { currency: r.currency, amountMinor: r.amountMinor } : null,
        submittedBy: r.submittedBy.name, submittedById: r.submittedById,
        project: r.project ? `${r.project.code} · ${r.project.name}` : null,
      }));
    });
  }

  unreadReports(actor: Actor): Promise<UnreadReport[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.teamReport.findMany({
        where: { organizationId: actor.organizationId, readAt: null },
        select: { id: true, kind: true, urgent: true, message: true, createdAt: true, author: { select: { name: true } }, attachment: { select: { id: true, fileName: true } } },
        orderBy: [{ urgent: "desc" }, { createdAt: "asc" }], take: 50,
      });
      return rows.map((r) => ({ id: r.id, kind: r.kind, urgent: r.urgent, message: r.message, author: r.author.name, createdAt: r.createdAt, attachment: r.attachment }));
    });
  }

  projectsByStatus(actor: Actor): Promise<Partial<Record<ProjectStatus, number>>> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.project.groupBy({ by: ["status"], where: { organizationId: actor.organizationId }, _count: { _all: true } });
      return Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
    });
  }

  liveTeam(actor: Actor, now: Date): Promise<LiveMember[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const members = await tx.membership.findMany({
        where: { organizationId: org, isActive: true, role: { notIn: ["CLIENT", "OWNER"] }, user: { deletedAt: null } },
        select: { role: true, user: { select: { id: true, name: true } } },
        orderBy: { user: { name: "asc" } }, take: 200,
      });
      const ids = members.map((m) => m.user.id);
      if (ids.length === 0) return [];
      const last = await tx.teamActivity.groupBy({ by: ["actorId"], where: { organizationId: org, actorId: { in: ids } }, _max: { occurredAt: true } });
      const open = await tx.task.groupBy({ by: ["assigneeId"], where: { organizationId: org, assigneeId: { in: ids }, status: { in: [...OPEN_TASK_STATUSES] } }, _count: { _all: true } });
      const overdue = await tx.task.groupBy({
        by: ["assigneeId"], where: { organizationId: org, assigneeId: { in: ids }, status: { in: [...OPEN_TASK_STATUSES] }, dueAt: { lt: now } }, _count: { _all: true },
      });
      const current = await tx.task.findMany({
        where: { organizationId: org, assigneeId: { in: ids }, status: "IN_PROGRESS" },
        select: { assigneeId: true, title: true }, orderBy: { updatedAt: "desc" }, take: 500,
      });
      const urgent = await tx.teamReport.groupBy({ by: ["authorId"], where: { organizationId: org, authorId: { in: ids }, readAt: null, urgent: true }, _count: { _all: true } });
      const lastBy = new Map(last.map((r) => [r.actorId, r._max.occurredAt]));
      const openBy = new Map(open.map((r) => [r.assigneeId, r._count._all]));
      const overdueBy = new Map(overdue.map((r) => [r.assigneeId, r._count._all]));
      const urgentBy = new Map(urgent.map((r) => [r.authorId, r._count._all]));
      const currentBy = new Map<string, string>();
      for (const t of current) if (t.assigneeId && !currentBy.has(t.assigneeId)) currentBy.set(t.assigneeId, t.title);
      return members.map((m) => ({
        userId: m.user.id, name: m.user.name, role: m.role as StaffRole,
        lastActivityAt: lastBy.get(m.user.id) ?? null, currentTask: currentBy.get(m.user.id) ?? null,
        open: openBy.get(m.user.id) ?? 0, overdue: overdueBy.get(m.user.id) ?? 0, urgentReports: urgentBy.get(m.user.id) ?? 0,
      }));
    });
  }

  feed(actor: Actor, role: StaffRole | null, take: number): Promise<FeedItem[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      let actorIds: string[] | undefined;
      if (role) {
        const withRole = await tx.membership.findMany({ where: { organizationId: org, role }, select: { userId: true }, take: 500 });
        actorIds = withRole.map((m) => m.userId);
      }
      const rows = await tx.teamActivity.findMany({
        where: { organizationId: org, ...(actorIds ? { actorId: { in: actorIds } } : {}) },
        select: { id: true, kind: true, summary: true, occurredAt: true, actorId: true },
        orderBy: { occurredAt: "desc" }, take,
      });
      const people = await activeMembers(tx, org, rows.flatMap((r) => (r.actorId ? [r.actorId] : [])));
      return rows.map((r) => {
        const who = r.actorId ? people.get(r.actorId) : undefined;
        return { id: r.id, kind: r.kind, summary: r.summary, occurredAt: r.occurredAt, actorName: who?.name ?? (r.actorId ? "Antigo membro" : null), actorRole: who?.role ?? null };
      });
    });
  }

  monthRanking(actor: Actor, monthStart: Date): Promise<RankRow[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const members = await tx.membership.findMany({
        where: { organizationId: org, isActive: true, role: { notIn: ["CLIENT", "OWNER"] }, user: { deletedAt: null } },
        select: { user: { select: { id: true, name: true } } }, take: 200,
      });
      const done = await tx.task.findMany({
        where: { organizationId: org, status: "DONE", completedAt: { gte: monthStart }, assigneeId: { in: members.map((m) => m.user.id) } },
        select: { assigneeId: true, completedAt: true, dueAt: true }, take: 20_000,
      });
      return members.map((m) => {
        const mine = done.filter((t) => t.assigneeId === m.user.id);
        const withDue = mine.filter((t) => t.dueAt);
        return {
          userId: m.user.id, name: m.user.name, completed: mine.length, withDue: withDue.length,
          onTime: withDue.filter((t) => t.completedAt && t.dueAt && t.completedAt <= t.dueAt).length,
        };
      });
    });
  }

  revenueVsCosts(actor: Actor, months: readonly MonthWindow[]): Promise<MonthTotals[]> {
    const org = actor.organizationId;
    const first = months[0];
    const last = months[months.length - 1];
    if (!first || !last) return Promise.resolve([]);
    return withTenant(ctx(actor), async (tx) => {
      const totals = new Map(months.map((m) => [m.key, { key: m.key, revenueMinor: 0n, costsMinor: 0n }]));
      for (const inv of await invoicedBetween(tx, org, first.start, last.end)) {
        if (inv.currency !== "AOA" || !inv.issuedAt) continue;
        const row = totals.get(monthKeyOf(inv.issuedAt, months) ?? "");
        if (row) row.revenueMinor += inv.type === "CREDIT_NOTE" ? -inv.totalMinor : inv.totalMinor;
      }
      const expenses = await tx.expense.findMany({
        where: { organizationId: org, status: "APPROVED", currency: "AOA", spentOn: { gte: asDate(first.start), lt: asDate(last.end) } },
        select: { spentOn: true, amountMinor: true }, take: 20_000,
      });
      for (const e of expenses) {
        const row = totals.get(monthKeyOf(e.spentOn, months) ?? "");
        if (row) row.costsMinor += e.amountMinor;
      }
      return [...totals.values()];
    });
  }

  decideApproval(actor: Actor, id: string, decision: Decision, note: string | null, request: StorageRequestContext) {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx): Promise<"ok" | "not_found" | "own" | "conflict"> => {
      const a = await tx.approval.findFirst({ where: { organizationId: org, id }, select: { id: true, status: true, requestedById: true, kind: true, summary: true } });
      if (!a) return "not_found";
      if (a.requestedById === actor.userId) return "own";
      if (a.status !== "PENDING") return "conflict";
      const status = decision === "approve" ? "APPROVED" : "REJECTED";
      const updated = await tx.approval.updateMany({ where: { organizationId: org, id, status: "PENDING" }, data: { status, decisionNote: note } });
      if (updated.count !== 1) return "conflict";
      const verb = decision === "approve" ? "Aprovado" : "Rejeitado";
      await tx.auditLog.create({
        data: {
          organizationId: org, actorId: actor.userId, actorType: "USER", action: "approval.decide", entityType: "Approval", entityId: id,
          before: { status: "PENDING" }, after: { status, kind: a.kind }, reason: note, severity: "INFO",
          ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null,
        },
        select: { id: true },
      });
      await tx.teamActivity.create({
        data: { organizationId: org, actorId: actor.userId, kind: "APPROVAL_DECIDED", summary: clip(`${verb}: ${a.summary}`, 280), entityType: "Approval", entityId: id },
        select: { id: true },
      });
      if ((await activeMembers(tx, org, [a.requestedById])).size === 1) {
        await tx.teamNotification.createMany({
          data: [{
            organizationId: org, recipientId: a.requestedById, actorId: actor.userId, kind: "APPROVAL_DECIDED",
            title: clip(`${verb}: ${a.summary}`, WORK_LIMITS.notificationTitle), body: note ? clip(note, WORK_LIMITS.notificationBody) : null,
            entityType: "Approval", entityId: id,
          }],
        });
      }
      return "ok";
    });
  }

  decideExpense(actor: Actor, id: string, decision: Decision, note: string | null, request: StorageRequestContext) {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx): Promise<"ok" | "not_found" | "own" | "conflict"> => {
      const e = await tx.expense.findFirst({ where: { organizationId: org, id }, select: { id: true, status: true, submittedById: true, description: true } });
      if (!e) return "not_found";
      if (e.submittedById === actor.userId) return "own";
      if (e.status !== "SUBMITTED") return "conflict";
      const status = decision === "approve" ? "APPROVED" : "REJECTED";
      const updated = await tx.expense.updateMany({ where: { organizationId: org, id, status: "SUBMITTED" }, data: { status, decisionNote: note } });
      if (updated.count !== 1) return "conflict";
      const verb = decision === "approve" ? "aprovada" : "rejeitada";
      await tx.auditLog.create({
        data: {
          organizationId: org, actorId: actor.userId, actorType: "USER", action: "expense.decide", entityType: "Expense", entityId: id,
          before: { status: "SUBMITTED" }, after: { status }, reason: note, severity: "INFO",
          ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null,
        },
        select: { id: true },
      });
      // O feed é lido por toda a equipa com `activity:read_team`: sem valores.
      await tx.teamActivity.create({
        data: { organizationId: org, actorId: actor.userId, kind: "EXPENSE_DECIDED", summary: clip(`Despesa ${verb}: ${e.description}`, 280), entityType: "Expense", entityId: id },
        select: { id: true },
      });
      if ((await activeMembers(tx, org, [e.submittedById])).size === 1) {
        await tx.teamNotification.createMany({
          data: [{
            organizationId: org, recipientId: e.submittedById, actorId: actor.userId, kind: "EXPENSE_DECIDED",
            title: clip(`Despesa ${verb}: ${e.description}`, WORK_LIMITS.notificationTitle), body: note ? clip(note, WORK_LIMITS.notificationBody) : null,
            entityType: "Expense", entityId: id,
          }],
        });
      }
      return "ok";
    });
  }

  markReportRead(actor: Actor, id: string): Promise<boolean> {
    return withTenant(ctx(actor), async (tx) => {
      // readAt e readById reescreve-os a base (011); aqui só se pede a mudança.
      const r = await tx.teamReport.updateMany({ where: { organizationId: actor.organizationId, id, readAt: null }, data: { readAt: new Date(), readById: actor.userId } });
      return r.count === 1;
    });
  }

  findMember(actor: Actor, userId: string): Promise<{ userId: string; name: string; role: StaffRole } | null> {
    return withTenant(ctx(actor), async (tx) => {
      const m = (await activeMembers(tx, actor.organizationId, [userId])).get(userId);
      return m ? { userId, name: m.name, role: m.role } : null;
    });
  }

  comment(actor: Actor, recipientId: string, text: string): Promise<void> {
    return withTenant(ctx(actor), async (tx) => {
      const me = await tx.user.findUnique({ where: { id: actor.userId }, select: { name: true } });
      await tx.teamNotification.createMany({
        data: [{
          organizationId: actor.organizationId, recipientId, actorId: actor.userId, kind: "COMMENT",
          title: clip(`Comentário de ${me?.name ?? "quem supervisiona"}`, WORK_LIMITS.notificationTitle), body: text,
        }],
      });
    });
  }
}

export function commandDeps(): CommandDeps {
  return { store: new PrismaCommandStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}
