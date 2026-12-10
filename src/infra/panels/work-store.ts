import "server-only";
import type {
  OwnFile, PanelActivity, PanelNotification, PanelTask, ReportDraft, TaskFacts, TimeEntryRow, WorkDeps, WorkStore,
} from "@/application/panels/work";
import { noticeHref } from "@/domain/conversations/links";
import type { Actor } from "@/domain/identity/authorization";
import { OPEN_TASK_STATUSES, REPORT_KIND_LABEL, TASK_STATUS_LABEL, WORK_LIMITS, clip, formatDuration, type TaskPriority, type TaskStatus } from "@/domain/panels/work";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { isConstraint } from "@/infra/db/pg-error";
import { type TenantClient, withTenant } from "@/infra/db/tenant";

// O trabalho nos painéis (ADR-034, Fase 4). Tudo com o contexto do actor (RLS) e o filtro da organização em cada
// consulta. As notificações escrevem-se com createMany: a política da 012 só deixa o destinatário ler a linha,
// por isso um INSERT … RETURNING de quem a cria falharia.

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });

/** Membros activos (não clientes) entre estes ids, por id → nome. */
async function activeMembers(tx: TenantClient, organizationId: string, userIds: readonly string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await tx.membership.findMany({
    where: { organizationId, userId: { in: [...new Set(userIds)] }, isActive: true, role: { not: "CLIENT" }, user: { deletedAt: null } },
    select: { user: { select: { id: true, name: true } } },
  });
  return new Map(rows.map((r) => [r.user.id, r.user.name]));
}

export class PrismaWorkStore implements WorkStore {
  listTasks(actor: Actor, assigneeId: string, doneSince: Date): Promise<PanelTask[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.task.findMany({
        where: {
          organizationId: actor.organizationId, assigneeId,
          OR: [{ status: { in: [...OPEN_TASK_STATUSES] } }, { status: "DONE", completedAt: { gte: doneSince } }],
        },
        select: {
          id: true, title: true, status: true, priority: true, dueAt: true, completedAt: true, createdById: true,
          project: { select: { code: true, name: true, client: { select: { name: true } } } },
        },
        orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
        take: 300,
      });
      const names = await activeMembers(tx, actor.organizationId, rows.map((r) => r.createdById).filter((id) => id !== "system"));
      return rows.map((r) => ({
        id: r.id, title: r.title, status: r.status as TaskStatus, priority: r.priority as TaskPriority, dueAt: r.dueAt, completedAt: r.completedAt,
        project: r.project ? { code: r.project.code, name: r.project.name, clientName: r.project.client.name } : null,
        assignedBy: names.get(r.createdById) ?? null,
      }));
    });
  }

  findTask(actor: Actor, taskId: string): Promise<TaskFacts | null> {
    return withTenant(ctx(actor), async (tx) => {
      const t = await tx.task.findFirst({
        where: { organizationId: actor.organizationId, id: taskId },
        select: { id: true, title: true, status: true, assigneeId: true, createdById: true },
      });
      return t ? { ...t, status: t.status as TaskStatus } : null;
    });
  }

  changeTaskStatus(actor: Actor, task: TaskFacts, to: TaskStatus): Promise<"ok" | "conflict"> {
    return withTenant(ctx(actor), async (tx) => {
      const updated = await tx.task.updateMany({ where: { organizationId: actor.organizationId, id: task.id, status: task.status }, data: { status: to } });
      if (updated.count !== 1) return "conflict";
      const line = `«${clip(task.title, 150)}»: ${TASK_STATUS_LABEL[to]}`;
      await tx.teamActivity.create({
        data: { organizationId: actor.organizationId, actorId: actor.userId, kind: "TASK_STATUS", summary: line, entityType: "Task", entityId: task.id },
        select: { id: true },
      });
      if (task.createdById !== "system" && task.createdById !== actor.userId && (await activeMembers(tx, actor.organizationId, [task.createdById])).size === 1) {
        await tx.teamNotification.createMany({
          data: [{ organizationId: actor.organizationId, recipientId: task.createdById, actorId: actor.userId, kind: "TASK_STATUS", title: clip(`Tarefa ${line}`, WORK_LIMITS.notificationTitle), entityType: "Task", entityId: task.id }],
        });
      }
      return "ok";
    });
  }

  logWork(actor: Actor, summary: string): Promise<void> {
    return withTenant(ctx(actor), async (tx) => {
      await tx.teamActivity.create({ data: { organizationId: actor.organizationId, actorId: actor.userId, kind: "WORK_LOG", summary }, select: { id: true } });
    });
  }

  listActivities(actor: Actor, userId: string, since: Date): Promise<PanelActivity[]> {
    return withTenant(ctx(actor), (tx) =>
      tx.teamActivity.findMany({
        where: { organizationId: actor.organizationId, actorId: userId, occurredAt: { gte: since } },
        select: { id: true, kind: true, summary: true, occurredAt: true },
        orderBy: { occurredAt: "desc" },
        take: 50,
      }));
  }

  lastActivityAt(actor: Actor, userId: string): Promise<Date | null> {
    return withTenant(ctx(actor), async (tx) => {
      const last = await tx.teamActivity.findFirst({
        where: { organizationId: actor.organizationId, actorId: userId },
        select: { occurredAt: true },
        orderBy: { occurredAt: "desc" },
      });
      return last?.occurredAt ?? null;
    });
  }

  listOwnFiles(actor: Actor): Promise<OwnFile[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.fileObject.findMany({
        where: { organizationId: actor.organizationId, uploadedById: actor.userId, deletedAt: null, status: "COMPLETED", scanStatus: "CLEAN" },
        select: { id: true, fileName: true, sizeBytes: true },
        orderBy: { uploadedAt: "desc" },
        take: 20,
      });
      return rows.map((r) => ({ id: r.id, fileName: r.fileName, sizeBytes: Number(r.sizeBytes) }));
    });
  }

  sendReport(actor: Actor, draft: ReportDraft): Promise<{ notified: number }> {
    return withTenant(ctx(actor), async (tx) => {
      const report = await tx.teamReport.create({
        data: { organizationId: actor.organizationId, authorId: actor.userId, kind: draft.kind, urgent: draft.urgent, message: draft.message, attachmentFileId: draft.attachmentFileId },
        select: { id: true },
      });
      const label = `${REPORT_KIND_LABEL[draft.kind]}${draft.urgent ? " urgente" : ""}`;
      await tx.teamActivity.create({
        data: { organizationId: actor.organizationId, actorId: actor.userId, kind: "REPORT_SENT", summary: `Reportou ao titular: ${label.toLowerCase()}`, entityType: "TeamReport", entityId: report.id },
        select: { id: true },
      });
      const owners = await tx.membership.findMany({
        where: { organizationId: actor.organizationId, role: "OWNER", isActive: true, userId: { not: actor.userId }, user: { deletedAt: null } },
        select: { userId: true },
      });
      const author = await tx.user.findUnique({ where: { id: actor.userId }, select: { name: true } });
      if (owners.length > 0) {
        await tx.teamNotification.createMany({
          data: owners.map((o) => ({
            organizationId: actor.organizationId, recipientId: o.userId, actorId: actor.userId, kind: "REPORT_RECEIVED" as const,
            title: clip(`${label} de ${author?.name ?? "um membro da equipa"}`, WORK_LIMITS.notificationTitle),
            body: clip(draft.message, WORK_LIMITS.notificationBody), entityType: "TeamReport", entityId: report.id,
          })),
        });
      }
      return { notified: owners.length };
    });
  }

  listNotifications(actor: Actor, take: number): Promise<{ items: PanelNotification[]; unread: number }> {
    return withTenant(ctx(actor), async (tx) => {
      const where = { organizationId: actor.organizationId, recipientId: actor.userId };
      // Em sequência: uma transacção interactiva usa uma só ligação.
      const rows = await tx.teamNotification.findMany({
        where, orderBy: { createdAt: "desc" }, take,
        select: { id: true, kind: true, title: true, body: true, createdAt: true, readAt: true, entityType: true, entityId: true, actor: { select: { name: true } } },
      });
      const unread = await tx.teamNotification.count({ where: { ...where, readAt: null } });
      return {
        items: rows.map(({ actor: from, entityType, entityId, ...r }) => ({ ...r, from: from?.name ?? null, href: noticeHref(entityType, entityId) })),
        unread,
      };
    });
  }

  markNotificationsRead(actor: Actor, notificationId: string | null): Promise<number> {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.teamNotification.updateMany({
        where: { organizationId: actor.organizationId, recipientId: actor.userId, readAt: null, ...(notificationId ? { id: notificationId } : {}) },
        data: { readAt: new Date() },
      });
      return r.count;
    });
  }

  listTimeEntries(actor: Actor, userId: string, since: Date): Promise<TimeEntryRow[]> {
    return withTenant(ctx(actor), (tx) =>
      tx.timeEntry.findMany({
        where: { organizationId: actor.organizationId, userId, workedOn: { gte: since } },
        select: { id: true, workedOn: true, minutes: true, description: true },
        orderBy: [{ workedOn: "desc" }, { createdAt: "desc" }],
        take: 60,
      }));
  }

  async logTime(actor: Actor, entry: { workedOn: Date; minutes: number; description: string | null }): Promise<"ok" | "over_day"> {
    try {
      await withTenant(ctx(actor), async (tx) => {
        const row = await tx.timeEntry.create({
          data: { organizationId: actor.organizationId, userId: actor.userId, workedOn: entry.workedOn, minutes: entry.minutes, description: entry.description },
          select: { id: true },
        });
        const day = entry.workedOn.toISOString().slice(0, 10).split("-").reverse().join("/");
        await tx.teamActivity.create({
          data: {
            organizationId: actor.organizationId, actorId: actor.userId, kind: "TIME_LOGGED",
            summary: `Registou ${formatDuration(entry.minutes)} (${day})`, entityType: "TimeEntry", entityId: row.id,
          },
          select: { id: true },
        });
      });
      return "ok";
    } catch (error) {
      // time_entry_guard (011): «mais de 24 horas no mesmo dia».
      if (isConstraint(error, "time_entry_day_total") || isConstraint(error, "mais de 24 horas no mesmo dia")) return "over_day";
      throw error;
    }
  }
}

export function workDeps(): WorkDeps {
  return { store: new PrismaWorkStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}
