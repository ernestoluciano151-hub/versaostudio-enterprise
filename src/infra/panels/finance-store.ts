import "server-only";
import type { Amount, Option, WriteOutcome } from "@/application/panels/business-common";
import type { CashFlowFacts, FinanceDeps, FinanceKpiFacts, FinanceStore, InvoiceRow, NewPayable, PayableRow } from "@/application/panels/finance";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import { type PayableKind, type PayableStatus, type ProfitRow, luandaStartOfDate } from "@/domain/panels/business";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { pgError } from "@/infra/db/pg-error";
import { type TenantClient, withTenant } from "@/infra/db/tenant";

// Painel financeiro (ADR-036 N2 e N3). Lê com o contexto do actor (RLS) e o filtro da organização em cada consulta.
// As contas a pagar escrevem a conta e o AuditLog na mesma transacção; a guarda payable_guard (014) volta a
// verificar quem regista e paga, e que uma conta só se paga ou cancela uma vez. Nada disto vai ao feed da equipa.
//
// Facturação (como no Centro de Comando): FACTURAS emitidas menos NOTAS DE CRÉDITO, sem rascunhos nem anuladas.
// A receber: o que falta pagar das FACTURAS emitidas (os recibos e as pró-formas não são dívida).

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (r: StorageRequestContext) => ({ ip: r.ip?.slice(0, 64) ?? null, userAgent: r.userAgent?.slice(0, 512) ?? null });
const ISSUED = ["ISSUED", "PARTIALLY_PAID", "PAID", "OVERDUE"] as const;
const OPEN_INVOICE = ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] as const;
const CAPTURED = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;
/** `spentOn` é uma data (00:00 UTC do dia); o início de um dia de Luanda é às 23:00 UTC da véspera. */
const asDate = (luandaInstant: Date) => new Date(luandaInstant.getTime() + 3_600_000);

function sum(rows: readonly Amount[]): Amount[] {
  const m = new Map<string, bigint>();
  for (const r of rows) m.set(r.currency, (m.get(r.currency) ?? 0n) + r.amountMinor);
  return [...m].map(([currency, amountMinor]) => ({ currency, amountMinor }));
}

async function audit(tx: TenantClient, actor: Actor, request: StorageRequestContext, action: string, entityId: string, before: Record<string, string> | null, after: Record<string, string>) {
  await tx.auditLog.create({
    data: {
      organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action, entityType: "Payable", entityId,
      before: before ?? undefined, after, severity: "INFO", ...requestFields(request),
    },
    select: { id: true },
  });
}

export class PrismaFinanceStore implements FinanceStore {
  kpis(actor: Actor, monthStart: Date, now: Date): Promise<FinanceKpiFacts> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const payments = await tx.payment.findMany({
        where: { organizationId: org, status: { in: [...CAPTURED] }, capturedAt: { gte: monthStart, lte: now } },
        select: { currency: true, amountMinor: true, refundedMinor: true }, take: 20_000,
      });
      const open = await tx.invoice.findMany({
        where: { organizationId: org, type: "INVOICE", status: { in: [...OPEN_INVOICE] }, voidedAt: null, dueMinor: { gt: 0 } },
        select: { currency: true, dueMinor: true, dueAt: true, status: true }, take: 20_000,
      });
      const expenses = await tx.expense.findMany({
        where: { organizationId: org, status: "APPROVED", spentOn: { gte: asDate(monthStart) } },
        select: { currency: true, amountMinor: true }, take: 20_000,
      });
      const paid = await tx.payable.findMany({
        where: { organizationId: org, status: "PAID", paidAt: { gte: monthStart, lte: now } },
        select: { currency: true, amountMinor: true }, take: 20_000,
      });
      const overdue = (i: { status: string; dueAt: Date | null }) => i.status === "OVERDUE" || (i.dueAt !== null && i.dueAt < now);
      return {
        received: sum(payments.map((p) => ({ currency: p.currency, amountMinor: p.amountMinor - p.refundedMinor }))),
        receivable: sum(open.filter((i) => !overdue(i)).map((i) => ({ currency: i.currency, amountMinor: i.dueMinor }))),
        overdue: sum(open.filter(overdue).map((i) => ({ currency: i.currency, amountMinor: i.dueMinor }))),
        teamExpenses: sum(expenses),
        payablesPaid: sum(paid),
      };
    });
  }

  cashflow(actor: Actor, until: Date): Promise<CashFlowFacts> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const now = new Date();
      const invoices = await tx.invoice.findMany({
        where: { organizationId: org, type: "INVOICE", status: { in: [...OPEN_INVOICE] }, voidedAt: null, dueMinor: { gt: 0 }, OR: [{ dueAt: null }, { dueAt: { lt: until } }] },
        select: { currency: true, dueMinor: true, dueAt: true }, take: 20_000,
      });
      const payables = await tx.payable.findMany({
        where: { organizationId: org, status: "OPEN", dueOn: { lt: asDate(until) } },
        select: { currency: true, amountMinor: true, dueOn: true }, take: 20_000,
      });
      return {
        // Sem prazo: conta como devida já.
        inflows: invoices.map((i) => ({ at: i.dueAt ?? now, currency: i.currency, amountMinor: i.dueMinor })),
        outflows: payables.map((p) => ({ at: luandaStartOfDate(p.dueOn), currency: p.currency, amountMinor: p.amountMinor })),
      };
    });
  }

  invoices(actor: Actor, take: number): Promise<InvoiceRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.invoice.findMany({
        where: { organizationId: actor.organizationId },
        select: {
          id: true, number: true, type: true, status: true, currency: true, totalMinor: true, dueMinor: true, issuedAt: true, dueAt: true, vnInvoiceId: true,
          client: { select: { name: true } }, project: { select: { code: true } },
        },
        orderBy: [{ issuedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }], take,
      });
      return rows.map((r) => ({
        id: r.id, number: r.number, type: r.type, status: r.status, client: r.client.name, project: r.project?.code ?? null, currency: r.currency,
        totalMinor: r.totalMinor, dueMinor: r.dueMinor, issuedAt: r.issuedAt, dueAt: r.dueAt, vnInvoiceId: r.vnInvoiceId,
      }));
    });
  }

  payables(actor: Actor, q: { openOnly: boolean; take: number }): Promise<PayableRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.payable.findMany({
        where: { organizationId: actor.organizationId, ...(q.openOnly ? { status: "OPEN" as const } : {}) },
        select: {
          id: true, kind: true, payee: true, description: true, currency: true, amountMinor: true, dueOn: true, status: true, paidAt: true,
          project: { select: { code: true, name: true } }, createdBy: { select: { name: true } },
        },
        orderBy: [{ status: "asc" }, { dueOn: "asc" }], take: q.take,
      });
      return rows.map((r) => ({
        id: r.id, kind: r.kind as PayableKind, payee: r.payee, description: r.description, currency: r.currency, amountMinor: r.amountMinor,
        dueOn: r.dueOn, status: r.status as PayableStatus, project: r.project ? `${r.project.code} · ${r.project.name}` : null, paidAt: r.paidAt,
        createdBy: r.createdBy.name,
      }));
    });
  }

  profitability(actor: Actor, from: Date): Promise<{ projects: ProfitRow[]; clients: ProfitRow[] }> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const invoices = await tx.invoice.findMany({
        where: { organizationId: org, type: { in: ["INVOICE", "CREDIT_NOTE"] }, status: { in: [...ISSUED] }, voidedAt: null, issuedAt: { gte: from } },
        select: { type: true, currency: true, totalMinor: true, projectId: true, client: { select: { id: true, name: true } } }, take: 20_000,
      });
      const expenses = await tx.expense.findMany({
        where: { organizationId: org, status: "APPROVED", projectId: { not: null }, spentOn: { gte: asDate(from) } },
        select: { currency: true, amountMinor: true, projectId: true }, take: 20_000,
      });
      const payables = await tx.payable.findMany({
        where: { organizationId: org, status: "PAID", projectId: { not: null }, paidAt: { gte: from } },
        select: { currency: true, amountMinor: true, projectId: true }, take: 20_000,
      });
      const ids = [...new Set([...invoices.map((i) => i.projectId), ...expenses.map((e) => e.projectId), ...payables.map((p) => p.projectId)].filter((x): x is string => !!x))];
      const projects = ids.length === 0 ? [] : await tx.project.findMany({
        where: { organizationId: org, id: { in: ids } }, select: { id: true, code: true, name: true, client: { select: { id: true, name: true } } },
      });
      const projectOf = new Map(projects.map((p) => [p.id, p]));
      const byProject = new Map<string, { key: string; label: string; currency: string; invoicedMinor: bigint; expensesMinor: bigint; payablesMinor: bigint }>();
      const byClient = new Map<string, { key: string; label: string; currency: string; invoicedMinor: bigint; expensesMinor: bigint; payablesMinor: bigint }>();
      const bucket = (m: typeof byProject, key: string, label: string, currency: string) => {
        const k = `${key}|${currency}`;
        let row = m.get(k);
        if (!row) {
          row = { key, label, currency, invoicedMinor: 0n, expensesMinor: 0n, payablesMinor: 0n };
          m.set(k, row);
        }
        return row;
      };
      for (const i of invoices) {
        const value = i.type === "CREDIT_NOTE" ? -i.totalMinor : i.totalMinor;
        bucket(byClient, i.client.id, i.client.name, i.currency).invoicedMinor += value;
        const p = i.projectId ? projectOf.get(i.projectId) : undefined;
        if (p) bucket(byProject, p.id, `${p.code} · ${p.name}`, i.currency).invoicedMinor += value;
      }
      for (const [rows, field] of [[expenses, "expensesMinor"], [payables, "payablesMinor"]] as const) {
        for (const r of rows) {
          const p = r.projectId ? projectOf.get(r.projectId) : undefined;
          if (!p) continue;
          bucket(byProject, p.id, `${p.code} · ${p.name}`, r.currency)[field] += r.amountMinor;
          bucket(byClient, p.client.id, p.client.name, r.currency)[field] += r.amountMinor;
        }
      }
      const order = (a: ProfitRow, b: ProfitRow) => Number(b.invoicedMinor - a.invoicedMinor) || a.label.localeCompare(b.label);
      return { projects: [...byProject.values()].sort(order).slice(0, 50), clients: [...byClient.values()].sort(order).slice(0, 50) };
    });
  }

  projectOptions(actor: Actor): Promise<Option[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.project.findMany({
        where: { organizationId: actor.organizationId, status: { notIn: ["CLOSED", "CANCELLED"] } },
        select: { id: true, code: true, name: true }, orderBy: { updatedAt: "desc" }, take: 100,
      });
      return rows.map((r) => ({ id: r.id, label: `${r.code} · ${r.name}` }));
    });
  }

  projectExists(actor: Actor, projectId: string): Promise<boolean> {
    return withTenant(ctx(actor), async (tx) => (await tx.project.count({ where: { organizationId: actor.organizationId, id: projectId } })) > 0);
  }

  payableFacts(actor: Actor, id: string) {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.payable.findFirst({ where: { organizationId: actor.organizationId, id }, select: { id: true, status: true, payee: true, currency: true, amountMinor: true } });
      return r ? { ...r, status: r.status as PayableStatus } : null;
    });
  }

  createPayable(actor: Actor, p: NewPayable, request: StorageRequestContext): Promise<{ id: string }> {
    return withTenant(ctx(actor), async (tx) => {
      const row = await tx.payable.create({
        data: {
          organizationId: actor.organizationId, kind: p.kind, payee: p.payee, description: p.description, amountMinor: p.amountMinor, currency: p.currency,
          dueOn: p.dueOn, projectId: p.projectId, createdById: actor.userId,
        },
        select: { id: true },
      });
      await audit(tx, actor, request, "payable.create", row.id, null, {
        kind: p.kind, payee: p.payee, amountMinor: p.amountMinor.toString(), currency: p.currency, dueOn: p.dueOn.toISOString().slice(0, 10), projectId: p.projectId ?? "",
      });
      return row;
    });
  }

  async settlePayable(actor: Actor, id: string, to: "PAID" | "CANCELLED", request: StorageRequestContext): Promise<WriteOutcome> {
    try {
      return await withTenant(ctx(actor), async (tx) => {
        const n = await tx.payable.updateMany({
          where: { organizationId: actor.organizationId, id, status: "OPEN" },
          data: to === "PAID" ? { status: "PAID", paidById: actor.userId } : { status: "CANCELLED" },
        });
        if (n.count === 0) return "conflict";
        await audit(tx, actor, request, to === "PAID" ? "payable.pay" : "payable.cancel", id, { status: "OPEN" }, { status: to });
        return "ok";
      });
    } catch (error) {
      // A conta mudou entre a leitura e a escrita: a guarda recusa (23514).
      if (pgError(error)?.code === "23514") return "conflict";
      throw error;
    }
  }
}

export function financeDeps(): FinanceDeps {
  return { store: new PrismaFinanceStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}
