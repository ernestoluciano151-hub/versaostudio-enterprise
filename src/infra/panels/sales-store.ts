import "server-only";
import type { Amount, WriteOutcome } from "@/application/panels/business-common";
import type { ActivityType, FollowUpRow, LeadCard, SalesDeps, SalesKpiFacts, SalesStore, SellerTarget } from "@/application/panels/sales";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import { LEAD_STATUS_LABEL, type LeadStatus, NEGOTIATED_LEAD_STATUSES, OPEN_LEAD_STATUSES, formatBps, monthKey } from "@/domain/panels/business";
import { formatMinor } from "@/domain/delivery/deliverable-admin";
import { WORK_LIMITS, clip } from "@/domain/panels/work";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { pgError } from "@/infra/db/pg-error";
import { type TenantClient, withTenant } from "@/infra/db/tenant";

// Painel comercial e metas (ADR-036 N4 e N5). Lê com o contexto do actor (RLS) e o filtro da organização. Mudar de
// etapa escreve o negócio, o AuditLog e o feed (sem valor) na mesma transacção; a data de fecho escreve-a a base
// (lead_closed_guard, 014). Os follow-ups marca-os e fecha-os cada um em seu nome (activity_guard).

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (r: StorageRequestContext) => ({ ip: r.ip?.slice(0, 64) ?? null, userAgent: r.userAgent?.slice(0, 512) ?? null });
const CAPTURED = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;

function sum(rows: readonly Amount[]): Amount[] {
  const m = new Map<string, bigint>();
  for (const r of rows) m.set(r.currency, (m.get(r.currency) ?? 0n) + r.amountMinor);
  return [...m].map(([currency, amountMinor]) => ({ currency, amountMinor }));
}
const valued = (rows: readonly { currency: string; estimatedValueMinor: bigint | null }[]) =>
  sum(rows.filter((r) => r.estimatedValueMinor !== null).map((r) => ({ currency: r.currency, amountMinor: r.estimatedValueMinor! })));

async function audit(
  tx: TenantClient, actor: Actor, request: StorageRequestContext, action: string, entityType: string, entityId: string,
  before: Record<string, string> | null, after: Record<string, string>,
) {
  await tx.auditLog.create({
    data: {
      organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action, entityType, entityId,
      before: before ?? undefined, after, severity: "INFO", ...requestFields(request),
    },
    select: { id: true },
  });
}

const leadSelect = {
  id: true, name: true, company: true, status: true, currency: true, estimatedValueMinor: true, updatedAt: true, closedAt: true,
  activities: { where: { doneAt: null, dueAt: { not: null } }, orderBy: { dueAt: "asc" as const }, take: 1, select: { dueAt: true } },
} as const;
type LeadBits = {
  id: string; name: string; company: string | null; status: string; currency: string; estimatedValueMinor: bigint | null; updatedAt: Date; closedAt: Date | null;
  activities: { dueAt: Date | null }[];
};
const card = (l: LeadBits, withValues: boolean): LeadCard => ({
  id: l.id, name: l.name, company: l.company, status: l.status as LeadStatus, currency: l.currency,
  estimatedValueMinor: withValues ? l.estimatedValueMinor : null, updatedAt: l.updatedAt, closedAt: l.closedAt, nextFollowUpAt: l.activities[0]?.dueAt ?? null,
});

export class PrismaSalesStore implements SalesStore {
  kpis(actor: Actor, q: { ownerId: string; monthStart: Date; month: Date; since: Date }): Promise<SalesKpiFacts> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const mine = { organizationId: org, ownerId: q.ownerId, deletedAt: null };
      const negotiated = await tx.lead.findMany({ where: { ...mine, status: { in: [...NEGOTIATED_LEAD_STATUSES] } }, select: { currency: true, estimatedValueMinor: true }, take: 5_000 });
      const won = await tx.lead.findMany({ where: { ...mine, status: "WON", closedAt: { gte: q.monthStart } }, select: { currency: true, estimatedValueMinor: true }, take: 5_000 });
      const won90 = await tx.lead.count({ where: { ...mine, status: "WON", closedAt: { gte: q.since } } });
      const lost90 = await tx.lead.count({ where: { ...mine, status: "LOST", closedAt: { gte: q.since } } });
      const converted = await tx.lead.findMany({ where: { ...mine, convertedClientId: { not: null } }, select: { convertedClientId: true }, take: 5_000 });
      const clients = [...new Set(converted.map((c) => c.convertedClientId!))];
      const payments = clients.length === 0 ? [] : await tx.payment.findMany({
        where: {
          organizationId: org, status: { in: [...CAPTURED] }, capturedAt: { gte: q.monthStart },
          OR: [{ clientId: { in: clients } }, { invoice: { clientId: { in: clients } } }],
        },
        select: { currency: true, amountMinor: true, refundedMinor: true }, take: 20_000,
      });
      const target = await tx.salesTarget.findUnique({
        where: { organizationId_userId_month: { organizationId: org, userId: q.ownerId, month: q.month } },
        select: { targetMinor: true, currency: true, commissionBps: true },
      });
      return {
        negotiated: valued(negotiated),
        wonThisMonth: valued(won),
        won90, lost90,
        commissionBase: sum(payments.map((p) => ({ currency: p.currency, amountMinor: p.amountMinor - p.refundedMinor }))),
        target,
      };
    });
  }

  pipeline(actor: Actor, q: { ownerId: string; closedSince: Date; withValues: boolean }): Promise<LeadCard[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.lead.findMany({
        where: {
          organizationId: actor.organizationId, ownerId: q.ownerId, deletedAt: null,
          OR: [{ status: { in: [...OPEN_LEAD_STATUSES] } }, { closedAt: { gte: q.closedSince } }],
        },
        select: leadSelect, orderBy: { updatedAt: "desc" }, take: 200,
      });
      return rows.map((r) => card(r, q.withValues));
    });
  }

  unassigned(actor: Actor, q: { take: number; withValues: boolean }): Promise<LeadCard[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.lead.findMany({
        where: { organizationId: actor.organizationId, ownerId: null, deletedAt: null, status: { in: [...OPEN_LEAD_STATUSES] } },
        select: leadSelect, orderBy: { createdAt: "asc" }, take: q.take,
      });
      return rows.map((r) => card(r, q.withValues));
    });
  }

  followUps(actor: Actor, q: { userId: string; until: Date }): Promise<FollowUpRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.activity.findMany({
        where: { organizationId: actor.organizationId, userId: q.userId, doneAt: null, dueAt: { lt: q.until } },
        select: { id: true, type: true, subject: true, dueAt: true, lead: { select: { id: true, name: true } }, client: { select: { name: true } } },
        orderBy: { dueAt: "asc" }, take: 60,
      });
      return rows.map((r) => ({ id: r.id, type: r.type as ActivityType, subject: r.subject, dueAt: r.dueAt, lead: r.lead, client: r.client?.name ?? null }));
    });
  }

  pendingProposals(actor: Actor, requestedById: string) {
    return withTenant(ctx(actor), async (tx) =>
      tx.approval.findMany({
        where: { organizationId: actor.organizationId, kind: "PROPOSAL", status: "PENDING", requestedById },
        select: { id: true, summary: true, createdAt: true }, orderBy: { createdAt: "asc" }, take: 30,
      }));
  }

  leadFacts(actor: Actor, id: string) {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.lead.findFirst({ where: { organizationId: actor.organizationId, id, deletedAt: null }, select: { id: true, name: true, status: true, ownerId: true } });
      return r ? { ...r, status: r.status as LeadStatus } : null;
    });
  }

  moveLead(actor: Actor, lead: { id: string; name: string; status: LeadStatus }, to: LeadStatus, request: StorageRequestContext): Promise<WriteOutcome> {
    return withTenant(ctx(actor), async (tx) => {
      // A etapa mudou entretanto (outro separador, outra pessoa): não se escreve por cima.
      const n = await tx.lead.updateMany({ where: { organizationId: actor.organizationId, id: lead.id, status: lead.status, deletedAt: null }, data: { status: to } });
      if (n.count === 0) return "conflict";
      await audit(tx, actor, request, "lead.stage", "Lead", lead.id, { status: lead.status }, { status: to });
      await tx.teamActivity.create({
        data: {
          organizationId: actor.organizationId, actorId: actor.userId, kind: "LEAD_STAGE",
          summary: clip(`${lead.name}: ${LEAD_STATUS_LABEL[lead.status]} → ${LEAD_STATUS_LABEL[to]}`, 500), entityType: "Lead", entityId: lead.id,
        },
        select: { id: true },
      });
      return "ok";
    });
  }

  setLeadValue(actor: Actor, leadId: string, valueMinor: bigint | null, request: StorageRequestContext): Promise<WriteOutcome> {
    return withTenant(ctx(actor), async (tx) => {
      const before = await tx.lead.findFirst({ where: { organizationId: actor.organizationId, id: leadId, deletedAt: null }, select: { estimatedValueMinor: true, currency: true } });
      if (!before) return "conflict";
      await tx.lead.updateMany({ where: { organizationId: actor.organizationId, id: leadId }, data: { estimatedValueMinor: valueMinor } });
      await audit(tx, actor, request, "lead.value", "Lead", leadId,
        { estimatedValueMinor: before.estimatedValueMinor?.toString() ?? "", currency: before.currency },
        { estimatedValueMinor: valueMinor?.toString() ?? "", currency: before.currency });
      return "ok";
    });
  }

  claimLead(actor: Actor, leadId: string, request: StorageRequestContext): Promise<WriteOutcome> {
    return withTenant(ctx(actor), async (tx) => {
      const n = await tx.lead.updateMany({ where: { organizationId: actor.organizationId, id: leadId, ownerId: null, deletedAt: null }, data: { ownerId: actor.userId } });
      if (n.count === 0) return "conflict";
      await audit(tx, actor, request, "lead.assign", "Lead", leadId, { ownerId: "" }, { ownerId: actor.userId });
      return "ok";
    });
  }

  addFollowUp(actor: Actor, f: { leadId: string; type: ActivityType; subject: string; dueAt: Date }): Promise<{ id: string }> {
    return withTenant(ctx(actor), async (tx) =>
      tx.activity.create({
        data: { organizationId: actor.organizationId, type: f.type, subject: f.subject, dueAt: f.dueAt, leadId: f.leadId, userId: actor.userId },
        select: { id: true },
      }));
  }

  followUpFacts(actor: Actor, id: string) {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.activity.findFirst({ where: { organizationId: actor.organizationId, id }, select: { id: true, userId: true, doneAt: true } });
      return r ? { id: r.id, userId: r.userId, done: r.doneAt !== null } : null;
    });
  }

  async completeFollowUp(actor: Actor, id: string): Promise<WriteOutcome> {
    try {
      return await withTenant(ctx(actor), async (tx) => {
        // A data escreve-a a base (activity_guard): a enviada só diz «feito».
        const n = await tx.activity.updateMany({ where: { organizationId: actor.organizationId, id, userId: actor.userId, doneAt: null }, data: { doneAt: new Date() } });
        return n.count === 0 ? "conflict" : "ok";
      });
    } catch (error) {
      if (pgError(error)?.code === "23514") return "conflict";
      throw error;
    }
  }

  sellers(actor: Actor, month: Date): Promise<SellerTarget[]> {
    return withTenant(ctx(actor), async (tx) => {
      const members = await tx.membership.findMany({
        where: { organizationId: actor.organizationId, role: "SALES", isActive: true, user: { deletedAt: null } },
        select: { user: { select: { id: true, name: true } } }, orderBy: { user: { name: "asc" } }, take: 100,
      });
      const targets = await tx.salesTarget.findMany({
        where: { organizationId: actor.organizationId, month, userId: { in: members.map((m) => m.user.id) } },
        select: { userId: true, targetMinor: true, currency: true, commissionBps: true, updatedAt: true, setBy: { select: { name: true } } },
      });
      const byUser = new Map(targets.map((t) => [t.userId, t]));
      return members.map((m) => {
        const t = byUser.get(m.user.id);
        return {
          userId: m.user.id, name: m.user.name,
          target: t ? { targetMinor: t.targetMinor, currency: t.currency, commissionBps: t.commissionBps, setBy: t.setBy.name, updatedAt: t.updatedAt } : null,
        };
      });
    });
  }

  setTarget(actor: Actor, t: { userId: string; month: Date; targetMinor: bigint; commissionBps: number }, request: StorageRequestContext): Promise<"ok" | "not_seller"> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const seller = await tx.membership.findFirst({ where: { organizationId: org, userId: t.userId, role: "SALES", isActive: true, user: { deletedAt: null } }, select: { userId: true } });
      if (!seller) return "not_seller";
      const key = { organizationId_userId_month: { organizationId: org, userId: t.userId, month: t.month } };
      const before = await tx.salesTarget.findUnique({ where: key, select: { id: true, targetMinor: true, commissionBps: true } });
      const row = await tx.salesTarget.upsert({
        where: key,
        create: { organizationId: org, userId: t.userId, month: t.month, targetMinor: t.targetMinor, currency: "AOA", commissionBps: t.commissionBps, setById: actor.userId },
        update: { targetMinor: t.targetMinor, commissionBps: t.commissionBps, setById: actor.userId },
        select: { id: true },
      });
      const m = monthKey(t.month);
      await audit(tx, actor, request, "sales_target.set", "SalesTarget", row.id,
        before ? { targetMinor: before.targetMinor.toString(), commissionBps: String(before.commissionBps), month: m, userId: t.userId } : null,
        { targetMinor: t.targetMinor.toString(), commissionBps: String(t.commissionBps), month: m, userId: t.userId });
      // O aviso vai só ao próprio comercial (são os valores dele).
      if (t.userId !== actor.userId) {
        await tx.teamNotification.createMany({
          data: [{
            organizationId: org, recipientId: t.userId, actorId: actor.userId, kind: "SALES_TARGET",
            title: clip(`Meta de ${m} ${before ? "actualizada" : "definida"}`, WORK_LIMITS.notificationTitle),
            body: clip(`Meta: ${formatMinor(t.targetMinor, "AOA")}. Comissão: ${formatBps(t.commissionBps)} sobre os pagamentos dos clientes que converteu.`, WORK_LIMITS.notificationBody),
            entityType: "SalesTarget", entityId: row.id,
          }],
        });
      }
      return "ok";
    });
  }
}

export function salesDeps(): SalesDeps {
  return { store: new PrismaSalesStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}
