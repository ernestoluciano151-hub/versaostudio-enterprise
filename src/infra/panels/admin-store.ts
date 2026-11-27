import "server-only";
import type {
  AdminDeps, AdminStore, AuditRow, BoardTask, EquipmentRow, MemberOption, MemberRow, NewTask, ProjectOption,
} from "@/application/panels/admin-panel";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import { type CalendarItem, type OperationalFacts, PROJECT_DONE_STATUSES } from "@/domain/panels/command";
import { OPEN_TASK_STATUSES, WORK_LIMITS, clip, type TaskPriority, type TaskStatus } from "@/domain/panels/work";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { withTenant } from "@/infra/db/tenant";
import { PrismaCommandStore } from "./command-store";

// Painel do Administrador (ADR-034, Fase 5). Nenhuma consulta daqui selecciona colunas de dinheiro: o
// administrador não tem `finance:amounts`, e o que não se lê não se pode mostrar por engano.

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const LIVE_BOOKINGS = ["PENDING", "CONFIRMED", "IN_PRODUCTION"] as const;

export class PrismaAdminStore implements AdminStore {
  private readonly command = new PrismaCommandStore();

  alertFacts(actor: Actor, now: Date, scope: { tasks: boolean; projects: boolean; deletions: boolean; storage: boolean }): Promise<OperationalFacts> {
    return this.command.alertFacts(actor, now, scope);
  }

  boardTasks(actor: Actor, doneSince: Date): Promise<BoardTask[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.task.findMany({
        where: {
          organizationId: actor.organizationId,
          OR: [{ status: { in: [...OPEN_TASK_STATUSES] } }, { status: "DONE", completedAt: { gte: doneSince } }],
        },
        select: {
          id: true, title: true, status: true, priority: true, dueAt: true, assigneeId: true,
          assignee: { select: { name: true } }, project: { select: { code: true } },
        },
        orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
        take: 400,
      });
      return rows.map((r) => ({
        id: r.id, title: r.title, status: r.status as TaskStatus, priority: r.priority as TaskPriority, dueAt: r.dueAt,
        assigneeId: r.assigneeId, assignee: r.assignee?.name ?? null, project: r.project?.code ?? null,
      }));
    });
  }

  members(actor: Actor): Promise<MemberOption[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.membership.findMany({
        where: { organizationId: actor.organizationId, isActive: true, role: { not: "CLIENT" }, user: { deletedAt: null } },
        select: { role: true, user: { select: { id: true, name: true } } },
        orderBy: { user: { name: "asc" } }, take: 200,
      });
      return rows.map((r) => ({ userId: r.user.id, name: r.user.name, role: r.role as StaffRole }));
    });
  }

  openProjects(actor: Actor): Promise<ProjectOption[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.project.findMany({
        where: { organizationId: actor.organizationId, status: { notIn: [...PROJECT_DONE_STATUSES] } },
        select: { id: true, code: true, name: true }, orderBy: { code: "asc" }, take: 200,
      });
      return rows.map((r) => ({ id: r.id, label: `${r.code} · ${r.name}` }));
    });
  }

  calendar(actor: Actor, from: Date, to: Date, scope: { bookings: boolean; tasks: boolean; projects: boolean; meetings: boolean }): Promise<CalendarItem[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const items: CalendarItem[] = [];
      if (scope.bookings) {
        const bookings = await tx.booking.findMany({
          where: { organizationId: org, status: { in: [...LIVE_BOOKINGS] }, scheduledStart: { gte: from, lt: to } },
          select: { reference: true, scheduledStart: true, location: true, client: { select: { name: true } }, guestName: true },
          orderBy: { scheduledStart: "asc" }, take: 200,
        });
        for (const b of bookings) {
          items.push({ kind: "booking", at: b.scheduledStart, title: `Captação ${b.reference}`, detail: [b.client?.name ?? b.guestName, b.location].filter(Boolean).join(" · ") || null });
        }
      }
      if (scope.meetings) {
        const meetings = await tx.activity.findMany({
          where: { organizationId: org, type: "MEETING", doneAt: null, dueAt: { gte: from, lt: to } },
          select: { subject: true, dueAt: true, user: { select: { name: true } } },
          orderBy: { dueAt: "asc" }, take: 200,
        });
        for (const m of meetings) if (m.dueAt) items.push({ kind: "meeting", at: m.dueAt, title: m.subject, detail: m.user.name });
      }
      if (scope.tasks) {
        const tasks = await tx.task.findMany({
          where: { organizationId: org, status: { in: [...OPEN_TASK_STATUSES] }, dueAt: { gte: from, lt: to } },
          select: { title: true, dueAt: true, assignee: { select: { name: true } } },
          orderBy: { dueAt: "asc" }, take: 300,
        });
        for (const t of tasks) if (t.dueAt) items.push({ kind: "task", at: t.dueAt, title: t.title, detail: t.assignee?.name ?? "Sem responsável" });
      }
      if (scope.projects) {
        const projects = await tx.project.findMany({
          where: { organizationId: org, status: { notIn: [...PROJECT_DONE_STATUSES] }, targetDate: { gte: from, lt: to } },
          select: { code: true, name: true, targetDate: true }, take: 100,
        });
        for (const p of projects) if (p.targetDate) items.push({ kind: "project", at: p.targetDate, title: `Entrega prevista: ${p.name}`, detail: p.code });
      }
      return items;
    });
  }

  equipment(actor: Actor, from: Date, to: Date): Promise<EquipmentRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.resource.findMany({
        where: { organizationId: actor.organizationId, type: "EQUIPMENT" },
        select: {
          id: true, name: true, description: true, isActive: true,
          bookingResources: {
            where: { periodEnd: { gt: from }, periodStart: { lt: to }, booking: { status: { in: [...LIVE_BOOKINGS] } } },
            select: { periodStart: true, periodEnd: true, booking: { select: { reference: true } } },
            orderBy: { periodStart: "asc" }, take: 20,
          },
          // ADR-035: o equipamento reservado numa sessão de produção (não cancelada) também está ocupado.
          shootEquipment: {
            where: { shoot: { status: { not: "CANCELLED" }, endsAt: { gt: from }, startsAt: { lt: to } } },
            select: { shoot: { select: { title: true, startsAt: true, endsAt: true } } },
            take: 20,
          },
        },
        orderBy: { name: "asc" }, take: 300,
      });
      return rows.map((r) => ({
        id: r.id, name: r.name, description: r.description, isActive: r.isActive,
        periods: [
          ...r.bookingResources.map((b) => ({ start: b.periodStart, end: b.periodEnd, booking: b.booking.reference })),
          ...r.shootEquipment.map((e) => ({ start: e.shoot.startsAt, end: e.shoot.endsAt, booking: `Sessão: ${e.shoot.title}` })),
        ].sort((a, b) => a.start.getTime() - b.start.getTime()),
      }));
    });
  }

  memberDirectory(actor: Actor): Promise<MemberRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.membership.findMany({
        where: { organizationId: actor.organizationId, role: { not: "CLIENT" }, user: { deletedAt: null } },
        select: { role: true, isActive: true, user: { select: { id: true, name: true, email: true, twoFactorEnabled: true, lastLoginAt: true } } },
        orderBy: [{ isActive: "desc" }, { user: { name: "asc" } }], take: 200,
      });
      return rows.map((r) => ({
        userId: r.user.id, name: r.user.name, email: r.user.email, role: r.role as StaffRole, isActive: r.isActive,
        twoFactor: r.user.twoFactorEnabled === true, lastLoginAt: r.user.lastLoginAt,
      }));
    });
  }

  audit(actor: Actor, take: number): Promise<AuditRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.auditLog.findMany({
        where: { organizationId: actor.organizationId },
        select: { id: true, at: true, action: true, entityType: true, severity: true, actorType: true, actor: { select: { name: true } } },
        orderBy: { at: "desc" }, take,
      });
      return rows.map((r) => ({
        id: r.id, at: r.at, action: r.action, entityType: r.entityType, severity: r.severity,
        actor: r.actor?.name ?? (r.actorType === "USER" ? null : "Sistema"),
      }));
    });
  }

  projectExists(actor: Actor, projectId: string): Promise<boolean> {
    return withTenant(ctx(actor), async (tx) =>
      (await tx.project.count({ where: { organizationId: actor.organizationId, id: projectId, status: { notIn: [...PROJECT_DONE_STATUSES] } } })) === 1);
  }

  createTask(actor: Actor, task: NewTask, assigneeName: string | null, request: StorageRequestContext): Promise<{ id: string }> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const created = await tx.task.create({
        data: {
          organizationId: org, title: task.title, description: task.description, priority: task.priority, dueAt: task.dueAt,
          assigneeId: task.assigneeId, projectId: task.projectId, createdById: actor.userId, source: "MANUAL",
        },
        select: { id: true },
      });
      const line = `Criou a tarefa «${clip(task.title, 150)}»${assigneeName ? ` para ${assigneeName}` : ", sem responsável"}`;
      await tx.teamActivity.create({
        data: { organizationId: org, actorId: actor.userId, kind: "TASK_CREATED", summary: clip(line, 280), entityType: "Task", entityId: created.id },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: org, actorId: actor.userId, actorType: "USER", action: "task.create", entityType: "Task", entityId: created.id,
          after: { assigneeId: task.assigneeId, priority: task.priority, dueAt: task.dueAt?.toISOString() ?? null }, severity: "INFO",
          ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null,
        },
        select: { id: true },
      });
      if (task.assigneeId && task.assigneeId !== actor.userId) {
        await tx.teamNotification.createMany({
          data: [{
            organizationId: org, recipientId: task.assigneeId, actorId: actor.userId, kind: "TASK_ASSIGNED",
            title: clip(`Nova tarefa: ${task.title}`, WORK_LIMITS.notificationTitle), body: task.description ? clip(task.description, WORK_LIMITS.notificationBody) : null,
            entityType: "Task", entityId: created.id,
          }],
        });
      }
      return created;
    });
  }

  findOpenTask(actor: Actor, taskId: string) {
    return withTenant(ctx(actor), (tx) =>
      tx.task.findFirst({
        where: { organizationId: actor.organizationId, id: taskId, status: { in: [...OPEN_TASK_STATUSES] } },
        select: { id: true, title: true, assigneeId: true },
      }));
  }

  reassign(actor: Actor, task: { id: string; title: string; assigneeId: string | null }, to: MemberOption | null, request: StorageRequestContext): Promise<"ok" | "conflict"> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const updated = await tx.task.updateMany({
        where: { organizationId: org, id: task.id, assigneeId: task.assigneeId, status: { in: [...OPEN_TASK_STATUSES] } },
        data: { assigneeId: to?.userId ?? null },
      });
      if (updated.count !== 1) return "conflict";
      const line = `«${clip(task.title, 150)}»: ${to ? `atribuída a ${to.name}` : "sem responsável"}`;
      await tx.teamActivity.create({
        data: { organizationId: org, actorId: actor.userId, kind: "TASK_STATUS", summary: clip(line, 280), entityType: "Task", entityId: task.id },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: org, actorId: actor.userId, actorType: "USER", action: "task.assign", entityType: "Task", entityId: task.id,
          before: { assigneeId: task.assigneeId }, after: { assigneeId: to?.userId ?? null }, severity: "INFO",
          ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null,
        },
        select: { id: true },
      });
      if (to && to.userId !== actor.userId) {
        await tx.teamNotification.createMany({
          data: [{
            organizationId: org, recipientId: to.userId, actorId: actor.userId, kind: "TASK_ASSIGNED",
            title: clip(`Tarefa atribuída: ${task.title}`, WORK_LIMITS.notificationTitle), entityType: "Task", entityId: task.id,
          }],
        });
      }
      return "ok";
    });
  }
}

export function adminDeps(): AdminDeps {
  return { store: new PrismaAdminStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}
