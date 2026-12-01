import "server-only";
import type {
  EditJobFacts, EditJobRow, EquipmentRequestRow, NewEditJob, NewShoot, Option, Person, ProductionDeps, ProductionProjectRow,
  ProductionStore, ShootFacts, ShootFileRow, ShootRow, WriteOutcome,
} from "@/application/panels/production";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import {
  type EditStatus, type EquipmentRequestStatus, type ListItem, type ShootKind, type ShootStatus,
  EDIT_STATUS_LABEL, IN_PRODUCTION_STATUSES, SHOOT_KIND_LABEL, fileIsBackedUp, readList, shootStatusLabel,
} from "@/domain/panels/production";
import { WORK_LIMITS, clip, type TaskPriority } from "@/domain/panels/work";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { pgError } from "@/infra/db/pg-error";
import { type TenantClient, withTenant } from "@/infra/db/tenant";

// Produção (ADR-035, Fase 6). Tudo com o contexto do actor (RLS) e o filtro da organização em cada consulta; as
// guardas da migração 013 voltam a verificar quem escreve, os passos de estado, os ficheiros e o equipamento.
// Uma recusa esperada da base (equipamento ocupado, estado que mudou entretanto) apanha-se FORA da transacção
// (dentro, a transacção já está abortada) e volta como resultado; o resto sobe.
//
// As notificações escrevem-se com createMany (a política da 012 só deixa o destinatário ler a linha). O feed
// lê-o quem tem `activity:read_team`: sem valores e sem o texto das notas.

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (r: StorageRequestContext) => ({ ip: r.ip?.slice(0, 64) ?? null, userAgent: r.userAgent?.slice(0, 512) ?? null });
const OPEN_SHOOT: ShootStatus[] = ["SCHEDULED", "CAPTURED", "SELECTED", "RETOUCHED", "BACKED_UP"];
const OPEN_EDIT: EditStatus[] = ["NOT_STARTED", "EDITING", "INTERNAL_REVIEW", "CLIENT_REVIEW"];

class Refused extends Error {
  constructor(readonly outcome: "busy" | "conflict") {
    super(outcome);
  }
}

/**
 * Corre a escrita; uma recusa esperada da base (ou um `Refused`) volta como «busy»/«conflict». O adaptador pg
 * passa o SQLSTATE mas não o nome da restrição, por isso a separação é pelo código: 23P01 só o levantam as guardas
 * do equipamento ocupado; 23514 e 23505 aqui são o estado que mudou entre a leitura e a escrita (os casos de uso
 * já validaram os dados). Privilégios (42501) e o resto sobem: seriam um erro do código, não do utilizador.
 */
async function guarded<T>(run: () => Promise<T>): Promise<T | "busy" | "conflict"> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Refused) return error.outcome;
    const code = pgError(error)?.code;
    if (code === "23P01") return "busy";
    if (code === "23514" || code === "23505" || (error as { code?: unknown })?.code === "P2002") return "conflict";
    throw error;
  }
}

async function audit(
  tx: TenantClient, actor: Actor, request: StorageRequestContext, action: string, entityType: string, entityId: string,
  before: Record<string, string> | null, after: Record<string, string> | null, severity: "INFO" | "WARNING" = "INFO",
) {
  await tx.auditLog.create({
    data: {
      organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action, entityType, entityId,
      before: before ?? undefined, after: after ?? undefined, severity, ...requestFields(request),
    },
    select: { id: true },
  });
}

async function feed(tx: TenantClient, actor: Actor, kind: "SHOOT_CREATED" | "SHOOT_STATUS" | "EDIT_STATUS" | "PRODUCTION_NOTE", summary: string, entityType: string, entityId: string) {
  await tx.teamActivity.create({
    data: { organizationId: actor.organizationId, actorId: actor.userId, kind, summary: clip(summary, 500), entityType, entityId },
    select: { id: true },
  });
}

type NotifyKind = "SHOOT_ASSIGNED" | "EDIT_ASSIGNED" | "PRODUCTION_NOTE" | "EQUIPMENT_REQUEST" | "EQUIPMENT_DECIDED" | "READY_FOR_CONTENT";

/** Avisa estes membros (sem o actor e só os activos). Devolve quantos. */
async function notify(tx: TenantClient, actor: Actor, recipients: readonly string[], kind: NotifyKind, title: string, body: string | null, entityType: string, entityId: string): Promise<number> {
  const ids = [...new Set(recipients)].filter((id) => id !== actor.userId);
  if (ids.length === 0) return 0;
  const active = await tx.membership.findMany({
    where: { organizationId: actor.organizationId, userId: { in: ids }, isActive: true, role: { not: "CLIENT" }, user: { deletedAt: null } },
    select: { userId: true },
  });
  if (active.length === 0) return 0;
  await tx.teamNotification.createMany({
    data: active.map((m) => ({
      organizationId: actor.organizationId, recipientId: m.userId, actorId: actor.userId, kind,
      title: clip(title, WORK_LIMITS.notificationTitle), body: body ? clip(body, WORK_LIMITS.notificationBody) : null, entityType, entityId,
    })),
  });
  return active.length;
}

/** Membros activos com estes papéis (sem o actor). */
async function membersWith(tx: TenantClient, actor: Actor, roles: readonly StaffRole[]): Promise<string[]> {
  const rows = await tx.membership.findMany({
    where: { organizationId: actor.organizationId, role: { in: [...roles] }, isActive: true, user: { deletedAt: null }, userId: { not: actor.userId } },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

async function roleMap(tx: TenantClient, organizationId: string, userIds: readonly string[]): Promise<Map<string, StaffRole>> {
  if (userIds.length === 0) return new Map();
  const rows = await tx.membership.findMany({
    where: { organizationId, userId: { in: [...new Set(userIds)] }, isActive: true, role: { not: "CLIENT" } },
    select: { userId: true, role: true },
  });
  return new Map(rows.map((r) => [r.userId, r.role as StaffRole]));
}

const fileSelect = { id: true, fileName: true, kind: true, sizeBytes: true, status: true, checksumSha256: true, deletedAt: true } as const;
type FileBits = { id: string; fileName: string; kind: string; sizeBytes: bigint; status: string; checksumSha256: string | null; deletedAt: Date | null };
const shootFile = (f: { favorite: boolean; file: FileBits }): ShootFileRow => ({
  fileId: f.file.id, name: f.file.fileName, kind: f.file.kind, sizeBytes: f.file.sizeBytes, favorite: f.favorite, backedUp: fileIsBackedUp(f.file),
});
const projectSelect = { id: true, code: true, name: true, client: { select: { name: true } } } as const;
const projectRef = (p: { id: string; code: string; name: string; client: { name: string } | null }) => ({ id: p.id, code: p.code, name: p.name, client: p.client?.name ?? null });

export class PrismaProductionStore implements ProductionStore {
  // ── Leituras ────────────────────────────────────────────────────────────────────────────────

  projects(actor: Actor, withBudget: boolean): Promise<ProductionProjectRow[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.project.findMany({
        where: { organizationId: org, status: { in: [...IN_PRODUCTION_STATUSES] } },
        select: {
          ...projectSelect, status: true, targetDate: true, currency: true, productionBudgetMinor: true,
          shoots: { where: { status: { in: OPEN_SHOOT } }, select: { crew: { select: { user: { select: { name: true } } } } } },
          editJobs: { where: { status: { in: OPEN_EDIT } }, select: { editor: { select: { name: true } } } },
        },
        orderBy: [{ targetDate: { sort: "asc", nulls: "last" } }, { code: "asc" }],
        take: 50,
      });
      const spent = new Map<string, bigint>();
      if (withBudget && rows.length > 0) {
        const sums = await tx.expense.groupBy({
          by: ["projectId", "currency"],
          where: { organizationId: org, status: "APPROVED", projectId: { in: rows.map((r) => r.id) } },
          _sum: { amountMinor: true },
        });
        for (const s of sums) if (s.projectId) spent.set(`${s.projectId}:${s.currency}`, s._sum.amountMinor ?? 0n);
      }
      return rows.map((r) => {
        const people = new Set<string>();
        for (const s of r.shoots) for (const c of s.crew) people.add(c.user.name);
        for (const e of r.editJobs) if (e.editor) people.add(e.editor.name);
        return {
          ...projectRef(r), status: r.status, targetDate: r.targetDate, people: [...people].sort(),
          openShoots: r.shoots.length, openEdits: r.editJobs.length,
          budget: withBudget ? { currency: r.currency, budgetMinor: r.productionBudgetMinor, spentMinor: spent.get(`${r.id}:${r.currency}`) ?? 0n } : null,
        };
      });
    });
  }

  shoots(actor: Actor, q: { crewOf: string | null; from: Date; kinds: readonly ShootKind[]; take: number }): Promise<ShootRow[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.shoot.findMany({
        where: {
          organizationId: org, kind: { in: [...q.kinds] },
          OR: [{ endsAt: { gte: q.from } }, { status: { in: OPEN_SHOOT } }],
          ...(q.crewOf ? { crew: { some: { userId: q.crewOf } } } : {}),
        },
        select: {
          id: true, kind: true, title: true, status: true, briefing: true, location: true, startsAt: true, endsAt: true,
          shotList: true, checklist: true, createdById: true, project: { select: projectSelect },
          crew: { select: { user: { select: { id: true, name: true } } }, orderBy: { assignedAt: "asc" } },
          equipment: { select: { resource: { select: { id: true, name: true } } } },
          files: { select: { favorite: true, file: { select: fileSelect } }, orderBy: { addedAt: "asc" }, take: 100 },
          notes: { select: { id: true, kind: true, text: true, createdAt: true, author: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 10 },
        },
        orderBy: [{ startsAt: "asc" }],
        take: q.take,
      });
      const roles = await roleMap(tx, org, rows.flatMap((r) => r.crew.map((c) => c.user.id)));
      return rows.map((r) => ({
        id: r.id, kind: r.kind as ShootKind, title: r.title, status: r.status as ShootStatus, briefing: r.briefing, location: r.location,
        startsAt: r.startsAt, endsAt: r.endsAt, project: projectRef(r.project), createdById: r.createdById,
        crew: r.crew.map((c) => ({ userId: c.user.id, name: c.user.name, role: roles.get(c.user.id) ?? "CONTENT_MANAGER" })),
        equipment: r.equipment.map((e) => ({ id: e.resource.id, name: e.resource.name })),
        shotList: readList(r.shotList), checklist: readList(r.checklist),
        files: r.files.map(shootFile),
        notes: r.notes.map((n) => ({ id: n.id, kind: n.kind as "NOTE" | "PROBLEM", text: n.text, author: n.author.name, createdAt: n.createdAt })),
      }));
    });
  }

  editJobs(actor: Actor, q: { editorOf: string | null; openOnly: boolean; take: number }): Promise<EditJobRow[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.editJob.findMany({
        where: {
          organizationId: org,
          ...(q.editorOf ? { editorId: q.editorOf } : {}),
          ...(q.openOnly ? { OR: [{ status: { in: OPEN_EDIT } }, { status: "APPROVED", sentToContentAt: null }] } : {}),
        },
        select: {
          id: true, title: true, format: true, status: true, priority: true, dueAt: true, approvedAt: true, sentToContentAt: true,
          project: { select: projectSelect }, editor: { select: { id: true, name: true } },
          shoot: { select: { id: true, title: true, kind: true, files: { select: { favorite: true, file: { select: fileSelect } }, take: 100 } } },
          versions: {
            select: {
              id: true, number: true, note: true, createdAt: true, file: { select: { id: true, fileName: true } }, createdBy: { select: { name: true } },
              comments: { select: { id: true, timecodeMs: true, text: true, resolvedAt: true, createdAt: true, author: { select: { name: true } } }, orderBy: [{ timecodeMs: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 100 },
            },
            orderBy: { number: "desc" },
            take: 10,
          },
        },
        orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
        take: q.take,
      });
      return rows.map((r) => ({
        id: r.id, title: r.title, format: r.format, status: r.status as EditStatus, priority: r.priority as TaskPriority, dueAt: r.dueAt,
        project: projectRef(r.project), editor: r.editor ? { userId: r.editor.id, name: r.editor.name } : null,
        shoot: r.shoot ? { id: r.shoot.id, title: r.shoot.title, kind: r.shoot.kind as ShootKind } : null,
        received: r.shoot ? r.shoot.files.map(shootFile) : [],
        versions: r.versions.map((v) => ({
          id: v.id, number: v.number, fileId: v.file.id, fileName: v.file.fileName, note: v.note, author: v.createdBy.name, createdAt: v.createdAt,
          comments: v.comments.map((c) => ({ id: c.id, author: c.author.name, timecodeMs: c.timecodeMs, text: c.text, resolvedAt: c.resolvedAt, createdAt: c.createdAt })),
        })),
        approvedAt: r.approvedAt, sentToContentAt: r.sentToContentAt,
      }));
    });
  }

  equipmentRequests(actor: Actor, q: { requesterId: string | null; pendingOnly: boolean; take: number }): Promise<EquipmentRequestRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.equipmentRequest.findMany({
        where: { organizationId: actor.organizationId, ...(q.requesterId ? { requesterId: q.requesterId } : {}), ...(q.pendingOnly ? { status: "PENDING" } : {}) },
        select: {
          id: true, requesterId: true, description: true, neededFrom: true, neededUntil: true, status: true, decisionNote: true, createdAt: true,
          requester: { select: { name: true } }, shoot: { select: { title: true } }, resource: { select: { name: true } },
        },
        orderBy: q.pendingOnly ? { neededFrom: "asc" } : { createdAt: "desc" },
        take: q.take,
      });
      return rows.map((r) => ({
        id: r.id, requesterId: r.requesterId, requester: r.requester.name, description: r.description, neededFrom: r.neededFrom, neededUntil: r.neededUntil,
        status: r.status as EquipmentRequestStatus, shoot: r.shoot?.title ?? null, resource: r.resource?.name ?? null, decisionNote: r.decisionNote, createdAt: r.createdAt,
      }));
    });
  }

  people(actor: Actor, roles: readonly StaffRole[]): Promise<Person[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.membership.findMany({
        where: { organizationId: actor.organizationId, isActive: true, user: { deletedAt: null }, role: roles.length ? { in: [...roles] } : { not: "CLIENT" } },
        select: { role: true, user: { select: { id: true, name: true } } },
        orderBy: { user: { name: "asc" } },
        take: 200,
      });
      return rows.map((r) => ({ userId: r.user.id, name: r.user.name, role: r.role as StaffRole }));
    });
  }

  equipmentOptions(actor: Actor): Promise<Option[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.resource.findMany({
        where: { organizationId: actor.organizationId, type: "EQUIPMENT", isActive: true },
        select: { id: true, name: true }, orderBy: { name: "asc" }, take: 200,
      });
      return rows.map((r) => ({ id: r.id, label: r.name }));
    });
  }

  projectOptions(actor: Actor): Promise<Option[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.project.findMany({
        where: { organizationId: actor.organizationId, status: { in: [...IN_PRODUCTION_STATUSES] } },
        select: { id: true, code: true, name: true }, orderBy: { code: "asc" }, take: 200,
      });
      return rows.map((r) => ({ id: r.id, label: `${r.code} · ${r.name}` }));
    });
  }

  projectFiles(actor: Actor, projectId: string, uploadedBy: string | null): Promise<Option[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.fileObject.findMany({
        where: { organizationId: actor.organizationId, projectId, status: "COMPLETED", deletedAt: null, isPreview: false, ...(uploadedBy ? { uploadedById: uploadedBy } : {}) },
        select: { id: true, fileName: true }, orderBy: { completedAt: "desc" }, take: 50,
      });
      return rows.map((r) => ({ id: r.id, label: r.fileName }));
    });
  }

  brandAssets(actor: Actor, projectIds: readonly string[]): Promise<{ projectId: string; files: Option[] }[]> {
    if (projectIds.length === 0) return Promise.resolve([]);
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.fileObject.findMany({
        where: {
          organizationId: actor.organizationId, projectId: { in: [...projectIds] }, status: "COMPLETED", deletedAt: null, isPreview: false,
          category: { slug: { startsWith: "marca" }, isActive: true },
        },
        select: { id: true, fileName: true, projectId: true }, orderBy: { fileName: "asc" }, take: 200,
      });
      return projectIds.map((projectId) => ({ projectId, files: rows.filter((r) => r.projectId === projectId).map((r) => ({ id: r.id, label: r.fileName })) }));
    });
  }

  shootFacts(actor: Actor, shootId: string): Promise<ShootFacts | null> {
    return withTenant(ctx(actor), async (tx) => {
      const s = await tx.shoot.findFirst({
        where: { organizationId: actor.organizationId, id: shootId },
        select: {
          id: true, kind: true, status: true, title: true, projectId: true, startsAt: true, endsAt: true, shotList: true, checklist: true,
          crew: { select: { userId: true } }, files: { select: { favorite: true, file: { select: fileSelect } } },
        },
      });
      if (!s) return null;
      return {
        id: s.id, kind: s.kind as ShootKind, status: s.status as ShootStatus, title: s.title, projectId: s.projectId, startsAt: s.startsAt, endsAt: s.endsAt,
        crewIds: s.crew.map((c) => c.userId), shotList: readList(s.shotList), checklist: readList(s.checklist),
        favorites: s.files.filter((f) => f.favorite).length, backedUp: s.files.filter((f) => fileIsBackedUp(f.file)).length,
      };
    });
  }

  editJobFacts(actor: Actor, editJobId: string): Promise<EditJobFacts | null> {
    return withTenant(ctx(actor), async (tx) => {
      const j = await tx.editJob.findFirst({
        where: { organizationId: actor.organizationId, id: editJobId },
        select: { id: true, title: true, status: true, projectId: true, editorId: true, _count: { select: { versions: true } } },
      });
      return j ? { id: j.id, title: j.title, status: j.status as EditStatus, projectId: j.projectId, editorId: j.editorId, versions: j._count.versions } : null;
    });
  }

  versionJob(actor: Actor, versionId: string): Promise<EditJobFacts | null> {
    return withTenant(ctx(actor), async (tx) => {
      const v = await tx.editVersion.findFirst({ where: { organizationId: actor.organizationId, id: versionId }, select: { editJobId: true } });
      if (!v) return null;
      const j = await tx.editJob.findFirst({
        where: { organizationId: actor.organizationId, id: v.editJobId },
        select: { id: true, title: true, status: true, projectId: true, editorId: true, _count: { select: { versions: true } } },
      });
      return j ? { id: j.id, title: j.title, status: j.status as EditStatus, projectId: j.projectId, editorId: j.editorId, versions: j._count.versions } : null;
    });
  }

  commentJob(actor: Actor, commentId: string): Promise<(EditJobFacts & { resolved: boolean }) | null> {
    return withTenant(ctx(actor), async (tx) => {
      const c = await tx.reviewComment.findFirst({
        where: { organizationId: actor.organizationId, id: commentId },
        select: { resolvedAt: true, version: { select: { editJob: { select: { id: true, title: true, status: true, projectId: true, editorId: true, _count: { select: { versions: true } } } } } } },
      });
      if (!c) return null;
      const j = c.version.editJob;
      return { id: j.id, title: j.title, status: j.status as EditStatus, projectId: j.projectId, editorId: j.editorId, versions: j._count.versions, resolved: c.resolvedAt !== null };
    });
  }

  projectExists(actor: Actor, projectId: string): Promise<boolean> {
    return withTenant(ctx(actor), async (tx) =>
      (await tx.project.count({ where: { organizationId: actor.organizationId, id: projectId, status: { in: [...IN_PRODUCTION_STATUSES] } } })) === 1);
  }

  fileInProject(actor: Actor, fileId: string, projectId: string, uploadedBy: string | null): Promise<boolean> {
    return withTenant(ctx(actor), async (tx) =>
      (await tx.fileObject.count({
        where: { organizationId: actor.organizationId, id: fileId, projectId, status: "COMPLETED", deletedAt: null, ...(uploadedBy ? { uploadedById: uploadedBy } : {}) },
      })) === 1);
  }

  equipmentExists(actor: Actor, resourceId: string): Promise<boolean> {
    return withTenant(ctx(actor), async (tx) =>
      (await tx.resource.count({ where: { organizationId: actor.organizationId, id: resourceId, type: "EQUIPMENT", isActive: true } })) === 1);
  }

  requestFacts(actor: Actor, requestId: string) {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.equipmentRequest.findFirst({
        where: { organizationId: actor.organizationId, id: requestId },
        select: { id: true, requesterId: true, status: true, shootId: true, resourceId: true, description: true },
      });
      return r ? { ...r, status: r.status as EquipmentRequestStatus } : null;
    });
  }

  // ── Folha de produção ───────────────────────────────────────────────────────────────────────

  async createShoot(actor: Actor, s: NewShoot, request: StorageRequestContext): Promise<{ id: string } | "busy"> {
    const org = actor.organizationId;
    const r = await guarded(() => withTenant(ctx(actor), async (tx) => {
      const row = await tx.shoot.create({
        data: {
          organizationId: org, projectId: s.projectId, kind: s.kind, title: s.title, briefing: s.briefing, location: s.location,
          startsAt: s.startsAt, endsAt: s.endsAt, shotList: s.shotList.map((i) => ({ ...i })), checklist: s.checklist.map((i) => ({ ...i })), createdById: actor.userId,
        },
        select: { id: true },
      });
      if (s.crew.length) await tx.shootCrew.createMany({ data: s.crew.map((p) => ({ organizationId: org, shootId: row.id, userId: p.userId, assignedById: actor.userId })) });
      if (s.equipmentIds.length) await tx.shootEquipment.createMany({ data: s.equipmentIds.map((id) => ({ organizationId: org, shootId: row.id, resourceId: id, addedById: actor.userId })) });
      await audit(tx, actor, request, "shoot.create", "Shoot", row.id, null, {
        projectId: s.projectId, kind: s.kind, startsAt: s.startsAt.toISOString(), endsAt: s.endsAt.toISOString(),
        crew: s.crew.map((p) => p.userId).join(","), equipment: s.equipmentIds.join(","),
      });
      await feed(tx, actor, "SHOOT_CREATED", `${SHOOT_KIND_LABEL[s.kind]} agendada: ${s.title}`, "Shoot", row.id);
      await notify(tx, actor, s.crew.map((p) => p.userId), "SHOOT_ASSIGNED", `Escalado: ${s.title}`, s.location ? `Local: ${s.location}` : null, "Shoot", row.id);
      return row;
    }));
    if (r === "conflict") throw new Error("createShoot: recusa inesperada da base");
    return r;
  }

  async advanceShoot(actor: Actor, shoot: ShootFacts, to: ShootStatus, request: StorageRequestContext): Promise<WriteOutcome> {
    return guarded(() => withTenant(ctx(actor), async (tx) => {
      const u = await tx.shoot.updateMany({ where: { organizationId: actor.organizationId, id: shoot.id, status: shoot.status }, data: { status: to } });
      if (u.count !== 1) throw new Refused("conflict");
      await feed(tx, actor, "SHOOT_STATUS", `${shoot.title}: ${shootStatusLabel(shoot.kind, to)}`, "Shoot", shoot.id);
      if (to === "CANCELLED") {
        await audit(tx, actor, request, "shoot.cancel", "Shoot", shoot.id, { status: shoot.status }, { status: to }, "WARNING");
        await notify(tx, actor, shoot.crewIds, "SHOOT_ASSIGNED", `Cancelada: ${shoot.title}`, null, "Shoot", shoot.id);
      }
      return "ok" as const;
    }));
  }

  async setShootList(actor: Actor, shoot: ShootFacts, field: "shotList" | "checklist", items: readonly ListItem[]): Promise<WriteOutcome> {
    const current = (field === "shotList" ? shoot.shotList : shoot.checklist).map((i) => ({ ...i }));
    return guarded(() => withTenant(ctx(actor), async (tx) => {
      // Concorrência optimista: só grava se a lista ainda for a que a pessoa viu.
      const u = await tx.shoot.updateMany({
        where: { organizationId: actor.organizationId, id: shoot.id, status: shoot.status, [field]: { equals: current } },
        data: { [field]: items.map((i) => ({ ...i })) },
      });
      return u.count === 1 ? ("ok" as const) : ("conflict" as const);
    }));
  }

  async attachFile(actor: Actor, shoot: ShootFacts, fileId: string): Promise<WriteOutcome> {
    return guarded(() => withTenant(ctx(actor), async (tx) => {
      await tx.shootFile.create({ data: { organizationId: actor.organizationId, shootId: shoot.id, fileId, addedById: actor.userId }, select: { fileId: true } });
      return "ok" as const;
    }));
  }

  async setFavorite(actor: Actor, shootId: string, fileId: string, favorite: boolean): Promise<WriteOutcome> {
    return guarded(() => withTenant(ctx(actor), async (tx) => {
      const u = await tx.shootFile.updateMany({ where: { organizationId: actor.organizationId, shootId, fileId }, data: { favorite } });
      return u.count === 1 ? ("ok" as const) : ("conflict" as const);
    }));
  }

  addNote(actor: Actor, shoot: ShootFacts, kind: "NOTE" | "PROBLEM", text: string): Promise<{ notified: number }> {
    return withTenant(ctx(actor), async (tx) => {
      const row = await tx.productionNote.create({ data: { organizationId: actor.organizationId, shootId: shoot.id, authorId: actor.userId, kind, text }, select: { id: true } });
      await feed(tx, actor, "PRODUCTION_NOTE", `${kind === "PROBLEM" ? "Problema" : "Nota"} em ${shoot.title}`, "Shoot", shoot.id);
      if (kind !== "PROBLEM") return { notified: 0 };
      const to = await membersWith(tx, actor, ["PRODUCER", "OWNER"]);
      return { notified: await notify(tx, actor, to, "PRODUCTION_NOTE", `Problema em ${shoot.title}`, text, "ProductionNote", row.id) };
    });
  }

  // ── Edição ──────────────────────────────────────────────────────────────────────────────────

  async sendToEdit(actor: Actor, shoot: ShootFacts, job: NewEditJob, request: StorageRequestContext): Promise<{ id: string } | "conflict"> {
    const r = await guarded(() => withTenant(ctx(actor), async (tx) => {
      // Uma sessão vai uma vez para a edição (salvo se a anterior foi cancelada).
      const open = await tx.editJob.count({ where: { organizationId: actor.organizationId, shootId: shoot.id, status: { not: "CANCELLED" } } });
      if (open > 0) throw new Refused("conflict");
      if (shoot.kind === "VIDEO") {
        const u = await tx.shoot.updateMany({ where: { organizationId: actor.organizationId, id: shoot.id, status: "BACKED_UP" }, data: { status: "SENT_TO_EDIT" } });
        if (u.count !== 1) throw new Refused("conflict");
        await feed(tx, actor, "SHOOT_STATUS", `${shoot.title}: ${shootStatusLabel("VIDEO", "SENT_TO_EDIT")}`, "Shoot", shoot.id);
      }
      return this.insertJob(tx, actor, job, request);
    }));
    if (r === "busy") throw new Error("sendToEdit: recusa inesperada da base");
    return r;
  }

  createEditJob(actor: Actor, job: NewEditJob, request: StorageRequestContext): Promise<{ id: string }> {
    return withTenant(ctx(actor), (tx) => this.insertJob(tx, actor, job, request));
  }

  private async insertJob(tx: TenantClient, actor: Actor, job: NewEditJob, request: StorageRequestContext): Promise<{ id: string }> {
    const row = await tx.editJob.create({
      data: {
        organizationId: actor.organizationId, projectId: job.projectId, shootId: job.shootId, title: job.title, format: job.format,
        priority: job.priority, dueAt: job.dueAt, editorId: job.editor?.userId ?? null, createdById: actor.userId,
      },
      select: { id: true },
    });
    await audit(tx, actor, request, "edit_job.create", "EditJob", row.id, null, {
      projectId: job.projectId, shootId: job.shootId ?? "", editorId: job.editor?.userId ?? "", format: job.format,
    });
    await feed(tx, actor, "EDIT_STATUS", `Na fila de edição: ${job.title}`, "EditJob", row.id);
    const to = job.editor ? [job.editor.userId] : await membersWith(tx, actor, ["PRODUCER"]);
    await notify(tx, actor, to, "EDIT_ASSIGNED", job.editor ? `Para editar: ${job.title}` : `Sem editor: ${job.title}`, `Formato: ${job.format}`, "EditJob", row.id);
    return row;
  }

  async advanceEdit(actor: Actor, job: EditJobFacts, to: EditStatus): Promise<WriteOutcome> {
    return guarded(() => withTenant(ctx(actor), async (tx) => {
      const u = await tx.editJob.updateMany({ where: { organizationId: actor.organizationId, id: job.id, status: job.status }, data: { status: to } });
      if (u.count !== 1) throw new Refused("conflict");
      await feed(tx, actor, "EDIT_STATUS", `${job.title}: ${EDIT_STATUS_LABEL[to]}`, "EditJob", job.id);
      return "ok" as const;
    }));
  }

  async addVersion(actor: Actor, job: EditJobFacts, fileId: string, note: string | null): Promise<{ number: number } | "conflict"> {
    const r = await guarded(() => withTenant(ctx(actor), async (tx) => {
      // O número dá-o a base (o seguinte, sob bloqueio); o 0 é substituído.
      const v = await tx.editVersion.create({
        data: { organizationId: actor.organizationId, editJobId: job.id, number: 0, fileId, note, createdById: actor.userId },
        select: { number: true },
      });
      await feed(tx, actor, "EDIT_STATUS", `${job.title}: versão V${v.number}`, "EditJob", job.id);
      return { number: v.number };
    }));
    if (r === "busy") throw new Error("addVersion: recusa inesperada da base");
    return r;
  }

  async addComment(actor: Actor, versionId: string, timecodeMs: number | null, text: string): Promise<void> {
    await withTenant(ctx(actor), (tx) =>
      tx.reviewComment.create({ data: { organizationId: actor.organizationId, versionId, authorId: actor.userId, timecodeMs, text }, select: { id: true } }));
  }

  async resolveComment(actor: Actor, commentId: string): Promise<WriteOutcome> {
    return guarded(() => withTenant(ctx(actor), async (tx) => {
      // A base escreve quem e quando; aqui só se pede.
      const u = await tx.reviewComment.updateMany({
        where: { organizationId: actor.organizationId, id: commentId, resolvedAt: null },
        data: { resolvedAt: new Date(), resolvedById: actor.userId },
      });
      return u.count === 1 ? ("ok" as const) : ("conflict" as const);
    }));
  }

  async sendApproved(actor: Actor, job: EditJobFacts): Promise<{ notified: number } | "conflict"> {
    const r = await guarded(() => withTenant(ctx(actor), async (tx) => {
      const u = await tx.editJob.updateMany({
        where: { organizationId: actor.organizationId, id: job.id, status: "APPROVED", sentToContentAt: null },
        data: { sentToContentAt: new Date() },
      });
      if (u.count !== 1) throw new Refused("conflict");
      await feed(tx, actor, "EDIT_STATUS", `${job.title}: enviada ao conteúdo`, "EditJob", job.id);
      const to = await membersWith(tx, actor, ["CONTENT_MANAGER"]);
      return { notified: await notify(tx, actor, to, "READY_FOR_CONTENT", `Pronta para publicar: ${job.title}`, null, "EditJob", job.id) };
    }));
    if (r === "busy") throw new Error("sendApproved: recusa inesperada da base");
    return r;
  }

  // ── Equipamento ─────────────────────────────────────────────────────────────────────────────

  requestEquipment(actor: Actor, q: { shootId: string | null; resourceId: string | null; description: string; neededFrom: Date; neededUntil: Date }): Promise<{ notified: number }> {
    return withTenant(ctx(actor), async (tx) => {
      const row = await tx.equipmentRequest.create({
        data: { organizationId: actor.organizationId, requesterId: actor.userId, ...q },
        select: { id: true },
      });
      // Decide quem gere os recursos: os administradores; sem nenhum activo, os titulares.
      let to = await membersWith(tx, actor, ["ADMIN"]);
      if (to.length === 0) to = await membersWith(tx, actor, ["OWNER"]);
      return { notified: await notify(tx, actor, to, "EQUIPMENT_REQUEST", `Pedido de equipamento: ${q.description}`, null, "EquipmentRequest", row.id) };
    });
  }

  async decideEquipment(actor: Actor, requestId: string, decision: "approve" | "reject", note: string | null, request: StorageRequestContext): Promise<WriteOutcome> {
    const status = decision === "approve" ? "APPROVED" : "REJECTED";
    return guarded(() => withTenant(ctx(actor), async (tx) => {
      const r = await tx.equipmentRequest.findFirst({
        where: { organizationId: actor.organizationId, id: requestId, status: "PENDING" },
        select: { requesterId: true, description: true, shootId: true, resourceId: true },
      });
      if (!r) throw new Refused("conflict");
      const u = await tx.equipmentRequest.updateMany({
        where: { organizationId: actor.organizationId, id: requestId, status: "PENDING" },
        data: { status, decidedById: actor.userId, decidedAt: new Date(), decisionNote: note },
      });
      if (u.count !== 1) throw new Refused("conflict");
      // Aprovar um pedido de um equipamento para uma sessão reserva-o nela (a base recusa se estiver ocupado).
      let reserved = false;
      if (decision === "approve" && r.shootId && r.resourceId) {
        const already = await tx.shootEquipment.count({ where: { organizationId: actor.organizationId, shootId: r.shootId, resourceId: r.resourceId } });
        if (already === 0) {
          await tx.shootEquipment.create({ data: { organizationId: actor.organizationId, shootId: r.shootId, resourceId: r.resourceId, addedById: actor.userId }, select: { shootId: true } });
          reserved = true;
        }
      }
      await audit(tx, actor, request, "equipment_request.decide", "EquipmentRequest", requestId, { status: "PENDING" }, { status, reserved: String(reserved) });
      await notify(tx, actor, [r.requesterId], "EQUIPMENT_DECIDED", `${decision === "approve" ? "Aprovado" : "Recusado"}: ${r.description}`, note, "EquipmentRequest", requestId);
      return "ok" as const;
    }));
  }

  // ── Orçamento de produção ───────────────────────────────────────────────────────────────────

  setBudget(actor: Actor, projectId: string, budgetMinor: bigint | null, request: StorageRequestContext): Promise<"ok" | "not_found"> {
    return withTenant(ctx(actor), async (tx) => {
      const p = await tx.project.findFirst({ where: { organizationId: actor.organizationId, id: projectId }, select: { productionBudgetMinor: true, currency: true } });
      if (!p) return "not_found";
      await tx.project.updateMany({ where: { organizationId: actor.organizationId, id: projectId }, data: { productionBudgetMinor: budgetMinor } });
      await audit(tx, actor, request, "project.production_budget", "Project", projectId,
        { productionBudgetMinor: p.productionBudgetMinor?.toString() ?? "", currency: p.currency },
        { productionBudgetMinor: budgetMinor?.toString() ?? "", currency: p.currency });
      return "ok";
    });
  }
}

export function productionDeps(): ProductionDeps {
  return { store: new PrismaProductionStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}
