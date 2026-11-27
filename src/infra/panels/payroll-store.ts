import "server-only";
import type { Option } from "@/application/panels/business-common";
import type { NewSalaryPayable, PayrollDeps, PayrollStore } from "@/application/panels/payroll";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import { formatMinor } from "@/domain/delivery/deliverable-admin";
import { type PayrollMember, type SalaryEntry, type SalaryPayable, payrollMonthLabel } from "@/domain/panels/payroll";
import { WORK_LIMITS } from "@/domain/panels/work";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { pgError } from "@/infra/db/pg-error";
import { withTenant } from "@/infra/db/tenant";

// Salários (ADR-039). Lê e escreve com o contexto do actor (RLS) e o filtro da organização em cada consulta. A base
// volta a verificar tudo o que importa: só o titular define e autoriza (staff_salary_guard, payable_salary_guard), o
// valor autorizado é o salário em vigor no mês, e cada membro tem um salário por mês (índice Payable_salary_once).
// Os valores ficam nos salários, nas contas a pagar e no AuditLog; a tarefa e a notificação do gestor financeiro
// dizem o mês e quantos, nunca quanto (o administrador lê tarefas).

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (r: StorageRequestContext) => ({ ip: r.ip?.slice(0, 64) ?? null, userAgent: r.userAgent?.slice(0, 512) ?? null });
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const activeStaff = { isActive: true, role: { not: "CLIENT" as const }, user: { deletedAt: null } };

export class PrismaPayrollStore implements PayrollStore {
  members(actor: Actor): Promise<PayrollMember[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.membership.findMany({
        where: { organizationId: actor.organizationId, ...activeStaff },
        select: { role: true, user: { select: { id: true, name: true } } },
        orderBy: { user: { name: "asc" } }, take: 200,
      });
      return rows.map((r) => ({ userId: r.user.id, name: r.user.name, role: r.role as StaffRole }));
    });
  }

  salaries(actor: Actor): Promise<SalaryEntry[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.staffSalary.findMany({
        where: { organizationId: actor.organizationId },
        select: { userId: true, amountMinor: true, currency: true, effectiveFrom: true, createdAt: true, setBy: { select: { name: true } } },
        orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }], take: 2_000,
      });
      return rows.map((r) => ({ userId: r.userId, amountMinor: r.amountMinor, currency: r.currency, effectiveFrom: r.effectiveFrom, createdAt: r.createdAt, setBy: r.setBy.name }));
    });
  }

  salaryPayables(actor: Actor, month: Date): Promise<SalaryPayable[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.payable.findMany({
        where: { organizationId: actor.organizationId, kind: "SALARY", salaryMonth: month },
        select: { id: true, payeeUserId: true, payee: true, status: true, amountMinor: true, currency: true, paidAt: true },
        orderBy: { createdAt: "asc" }, take: 1_000,
      });
      return rows.map((r) => ({
        id: r.id, payeeUserId: r.payeeUserId!, payee: r.payee, status: r.status as SalaryPayable["status"], amountMinor: r.amountMinor, currency: r.currency, paidAt: r.paidAt,
      }));
    });
  }

  financeManagers(actor: Actor): Promise<Option[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.membership.findMany({
        where: { organizationId: actor.organizationId, ...activeStaff, role: "FINANCE_MANAGER" },
        select: { user: { select: { id: true, name: true } } }, orderBy: { user: { name: "asc" } }, take: 50,
      });
      return rows.map((r) => ({ id: r.user.id, label: r.user.name }));
    });
  }

  setSalary(actor: Actor, s: { userId: string; amountMinor: bigint; effectiveFrom: Date }, request: StorageRequestContext): Promise<"ok" | "not_member"> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const member = await tx.membership.findFirst({ where: { organizationId: org, userId: s.userId, ...activeStaff }, select: { userId: true } });
      if (!member) return "not_member";
      const row = await tx.staffSalary.create({
        data: { organizationId: org, userId: s.userId, amountMinor: s.amountMinor, currency: "AOA", effectiveFrom: s.effectiveFrom, setById: actor.userId },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: org, actorId: actor.userId, actorType: "USER", action: "staff_salary.set", entityType: "StaffSalary", entityId: row.id,
          after: { userId: s.userId, amountMinor: s.amountMinor.toString(), currency: "AOA", effectiveFrom: s.effectiveFrom.toISOString().slice(0, 10) },
          severity: "INFO", ...requestFields(request),
        },
        select: { id: true },
      });
      return "ok";
    });
  }

  async authorize(
    actor: Actor, a: { month: Date; dueOn: Date; lines: readonly NewSalaryPayable[]; assigneeId: string | null }, request: StorageRequestContext,
  ): Promise<{ payableIds: string[]; taskId: string | null } | "conflict"> {
    const org = actor.organizationId;
    const label = payrollMonthLabel(a.month);
    try {
      return await withTenant(ctx(actor), async (tx) => {
        const me = await tx.user.findUnique({ where: { id: actor.userId }, select: { name: true } });
        const payableIds: string[] = [];
        for (const l of a.lines) {
          const row = await tx.payable.create({
            data: {
              organizationId: org, kind: "SALARY", payee: clip(l.name, 200), description: clip(`${label}, autorizado por ${me?.name ?? "titular"}`, 500),
              amountMinor: l.amountMinor, currency: l.currency, dueOn: a.dueOn, createdById: actor.userId, payeeUserId: l.userId, salaryMonth: a.month,
            },
            select: { id: true },
          });
          payableIds.push(row.id);
        }
        const total = a.lines.reduce((n, l) => n + l.amountMinor, 0n);
        let taskId: string | null = null;
        if (a.assigneeId) {
          const n = a.lines.length;
          const title = `Creditar os salários de ${label}`;
          const description = `${n} ${n === 1 ? "salário autorizado" : "salários autorizados"} pelo titular. Os valores estão em «Contas a pagar» do seu painel: credite cada um e marque-o como pago.`;
          const due = new Date(a.dueOn.getTime() + 23 * 3_600_000); // 23:00 UTC = 00:00 do dia seguinte em Luanda: o fim do dia
          const task = await tx.task.create({
            data: { organizationId: org, title, description, priority: "HIGH", dueAt: due, assigneeId: a.assigneeId, createdById: actor.userId, source: "MANUAL" },
            select: { id: true },
          });
          taskId = task.id;
          await tx.teamNotification.createMany({
            data: [{
              organizationId: org, recipientId: a.assigneeId, actorId: actor.userId, kind: "TASK_ASSIGNED",
              title: clip(`Nova tarefa: ${title}`, WORK_LIMITS.notificationTitle), body: clip(description, WORK_LIMITS.notificationBody),
              entityType: "Task", entityId: task.id,
            }],
          });
        }
        await tx.auditLog.create({
          data: {
            organizationId: org, actorId: actor.userId, actorType: "USER", action: "payroll.authorize", entityType: "Payable", entityId: payableIds[0]!,
            after: {
              month: a.month.toISOString().slice(0, 10), count: String(payableIds.length), totalMinor: total.toString(), total: formatMinor(total, "AOA"),
              payableIds: payableIds.join(","), taskId: taskId ?? "", assigneeId: a.assigneeId ?? "",
            },
            severity: "INFO", ...requestFields(request),
          },
          select: { id: true },
        });
        return { payableIds, taskId };
      });
    } catch (error) {
      // Já autorizado entretanto (índice único, 23505) ou o salário mudou entre a leitura e a escrita (guarda, 23514).
      const code = pgError(error)?.code;
      if (code === "23505" || code === "23514") return "conflict";
      throw error;
    }
  }
}

export function payrollDeps(): PayrollDeps {
  return { store: new PrismaPayrollStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}
