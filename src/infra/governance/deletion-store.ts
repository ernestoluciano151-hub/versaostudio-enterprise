import "server-only";
import type {
  DeletionApproval, DeletionRequestRow, DeletionRequestStore, PendingSummary,
} from "@/application/governance/deletions";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { DeletionReasonInput, DeletionTarget } from "@/domain/governance/deletion";
import type { Actor } from "@/domain/identity/authorization";
import { Prisma } from "@/generated/prisma/client";
import { type TenantClient, withTenant } from "@/infra/db/tenant";

// Pedidos de eliminação (ADR-033). A base impõe quem pede, quem decide e as transições (trigger
// DeletionRequest_guard); aqui só se escreve o pedido e o AuditLog na mesma transacção. O AuditLog leva o tipo, o
// motivo e o canal, nunca a nota nem o nome da pessoa (o AuditLog não se apaga; os dados pessoais sim).

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (request: StorageRequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

const reasonFields = (reason: DeletionReasonInput) => ({
  reason: reason.reason,
  channel: reason.channel,
  subjectRequestedAt: reason.subjectRequestedAt?.toISOString().slice(0, 10) ?? null,
});

async function audit(
  tx: TenantClient, actor: Actor, requestId: string, action: string, severity: "INFO" | "WARNING" | "CRITICAL", request: StorageRequestContext,
  after: Record<string, string | boolean | null>,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action, entityType: "DeletionRequest", entityId: requestId,
      severity, after, ...requestFields(request),
    },
  });
}

export class DeletionNotAuthorized extends Error {
  constructor() {
    super("eliminação: a autorização não foi registada");
    this.name = "DeletionNotAuthorized";
  }
}

/**
 * Regista a autorização na transacção da eliminação, ANTES de eliminar: o trigger da eliminação só aceita
 * com uma autorização APPROVED decidida por este utilizador nesta transacção. Directa: o OWNER elimina o que é
 * seu de decidir. Aprovação: o pedido pendente passa a APPROVED (a base recusa quem pediu e quem não é OWNER).
 * Lança DeletionNotAuthorized se o pedido já não estiver pendente; a transacção inteira volta atrás.
 */
export async function authorizeDeletion(
  tx: TenantClient, actor: Actor, type: DeletionTarget, entityId: string, approval: DeletionApproval, request: StorageRequestContext,
): Promise<string> {
  if (approval.kind === "direct") {
    const r = approval.reason;
    const row = await tx.deletionRequest.create({
      data: {
        organizationId: actor.organizationId, entityType: type, entityId, reason: r.reason, subjectChannel: r.channel,
        subjectRequestedAt: r.subjectRequestedAt, note: r.note, status: "APPROVED", direct: true, requestedById: actor.userId,
        decidedById: actor.userId, decidedAt: new Date(),
      },
      select: { id: true },
    });
    await audit(tx, actor, row.id, "deletion.direct", "CRITICAL", request, { target: type, entityId, ...reasonFields(r) });
    return row.id;
  }
  const { count } = await tx.deletionRequest.updateMany({
    where: { organizationId: actor.organizationId, id: approval.requestId, entityType: type, entityId, status: "PENDING" },
    data: { status: "APPROVED", decidedById: actor.userId, decidedAt: new Date() },
  });
  if (count !== 1) throw new DeletionNotAuthorized();
  await audit(tx, actor, approval.requestId, "deletion.approve", "CRITICAL", request, { target: type, entityId, ...reasonFields(approval.reason) });
  return approval.requestId;
}

const rowSelect = {
  id: true, entityType: true, entityId: true, reason: true, subjectChannel: true, subjectRequestedAt: true, note: true, status: true, direct: true,
  requestedById: true, decidedAt: true, decisionNote: true, expiresAt: true, createdAt: true,
  requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } },
} satisfies Prisma.DeletionRequestSelect;

type RawRow = Prisma.DeletionRequestGetPayload<{ select: typeof rowSelect }>;

/** O nome do que se elimina, lido do registo enquanto existe. */
async function labels(tx: TenantClient, org: string, rows: readonly RawRow[]): Promise<Map<string, { label: string; href: string | null }>> {
  const ids = (t: DeletionTarget[]) => rows.filter((r) => t.includes(r.entityType)).map((r) => r.entityId);
  const out = new Map<string, { label: string; href: string | null }>();
  const leadIds = ids(["LEAD"]);
  if (leadIds.length) {
    for (const l of await tx.lead.findMany({ where: { organizationId: org, id: { in: leadIds } }, select: { id: true, name: true, serviceInterest: true } })) {
      out.set(`LEAD:${l.id}`, { label: l.serviceInterest ? `${l.name} · ${l.serviceInterest}` : l.name, href: `/admin/leads#lead-${l.id}` });
    }
  }
  const fileIds = ids(["FILE", "FILE_PURGE"]);
  if (fileIds.length) {
    for (const f of await tx.fileObject.findMany({ where: { organizationId: org, id: { in: fileIds } }, select: { id: true, fileName: true, purgedAt: true } })) {
      const v = { label: f.fileName, href: f.purgedAt ? null : `/admin/ficheiros/${f.id}` };
      out.set(`FILE:${f.id}`, v);
      out.set(`FILE_PURGE:${f.id}`, v);
    }
  }
  const deliverableIds = ids(["DELIVERABLE"]);
  if (deliverableIds.length) {
    for (const d of await tx.deliverable.findMany({ where: { organizationId: org, id: { in: deliverableIds } }, select: { id: true, title: true } })) {
      out.set(`DELIVERABLE:${d.id}`, { label: d.title, href: `/admin/entregaveis/${d.id}` });
    }
  }
  return out;
}

function toRow(r: RawRow, found: Map<string, { label: string; href: string | null }>): DeletionRequestRow {
  const target = found.get(`${r.entityType}:${r.entityId}`);
  return {
    id: r.id, entityType: r.entityType, entityId: r.entityId,
    reason: { reason: r.reason, channel: r.subjectChannel, subjectRequestedAt: r.subjectRequestedAt, note: r.note },
    status: r.status, direct: r.direct, requestedById: r.requestedById, requestedByName: r.requestedBy.name, decidedByName: r.decidedBy?.name ?? null,
    decidedAt: r.decidedAt, decisionNote: r.decisionNote, expiresAt: r.expiresAt, createdAt: r.createdAt,
    label: target?.label ?? null, href: target?.href ?? null,
  };
}

/** Os pendentes vencidos passam a EXPIRED (a base só o aceita depois de expiresAt). */
async function expireDue(tx: TenantClient, actor: Actor, now: Date, where: Prisma.DeletionRequestWhereInput = {}): Promise<void> {
  const due = await tx.deletionRequest.findMany({
    where: { organizationId: actor.organizationId, status: "PENDING", expiresAt: { lte: now }, ...where }, select: { id: true, entityType: true, entityId: true },
  });
  for (const d of due) {
    const { count } = await tx.deletionRequest.updateMany({ where: { organizationId: actor.organizationId, id: d.id, status: "PENDING" }, data: { status: "EXPIRED", decidedAt: now } });
    if (count === 1) {
      await tx.auditLog.create({
        data: {
          organizationId: actor.organizationId, actorId: null, actorType: "SYSTEM", action: "deletion.expire", entityType: "DeletionRequest", entityId: d.id,
          severity: "INFO", after: { target: d.entityType, entityId: d.entityId },
        },
      });
    }
  }
}

/**
 * O adaptador do Prisma passa o SQLSTATE da recusa, não o nome da constraint (storage-admin-store.ts). No INSERT de
 * um pedido, o trigger usa 23505 para «já há um pendente» e 23503 para «o registo não existe».
 */
function sqlState(error: unknown): string | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { code?: unknown; originalCode?: unknown } } } })?.meta?.driverAdapterError?.cause;
  const code = cause?.originalCode ?? cause?.code;
  return typeof code === "string" ? code : null;
}

export class PrismaDeletionStore implements DeletionRequestStore {
  async create(actor: Actor, type: DeletionTarget, entityId: string, reason: DeletionReasonInput, expiresAt: Date | null, request: StorageRequestContext) {
    try {
      return await withTenant(ctx(actor), async (tx) => {
        await expireDue(tx, actor, new Date(), { entityType: type, entityId });
        const row = await tx.deletionRequest.create({
          data: {
            organizationId: actor.organizationId, entityType: type, entityId, reason: reason.reason, subjectChannel: reason.channel,
            subjectRequestedAt: reason.subjectRequestedAt, note: reason.note, expiresAt, requestedById: actor.userId,
          },
          select: { id: true },
        });
        await audit(tx, actor, row.id, "deletion.request", "WARNING", request, { target: type, entityId, ...reasonFields(reason) });
        return row;
      });
    } catch (error) {
      const code = sqlState(error);
      if (code === "23505") return "duplicate" as const;
      if (code === "23503") return "not_found" as const;
      throw error;
    }
  }

  get(actor: Actor, requestId: string): Promise<DeletionRequestRow | null> {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.deletionRequest.findFirst({ where: { organizationId: actor.organizationId, id: requestId }, select: rowSelect });
      return r ? toRow(r, await labels(tx, actor.organizationId, [r])) : null;
    });
  }

  async decide(actor: Actor, requestId: string, decision: "REJECTED" | "CANCELLED", note: string | null, request: StorageRequestContext) {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.deletionRequest.findFirst({ where: { organizationId: actor.organizationId, id: requestId }, select: { entityType: true, entityId: true } });
      if (!r) return "not_found" as const;
      const { count } = await tx.deletionRequest.updateMany({
        where: { organizationId: actor.organizationId, id: requestId, status: "PENDING" },
        data: { status: decision, decidedById: actor.userId, decidedAt: new Date(), decisionNote: decision === "REJECTED" ? note : null },
      });
      if (count !== 1) return "conflict" as const;
      await audit(tx, actor, requestId, decision === "REJECTED" ? "deletion.reject" : "deletion.cancel", "INFO", request, { target: r.entityType, entityId: r.entityId });
      return "ok" as const;
    });
  }

  list(actor: Actor, now: Date) {
    return withTenant(ctx(actor), async (tx) => {
      await expireDue(tx, actor, now);
      const org = actor.organizationId;
      const pending = await tx.deletionRequest.findMany({ where: { organizationId: org, status: "PENDING" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 200, select: rowSelect });
      const recent = await tx.deletionRequest.findMany({ where: { organizationId: org, status: { not: "PENDING" } }, orderBy: [{ decidedAt: "desc" }, { id: "desc" }], take: 30, select: rowSelect });
      const found = await labels(tx, org, [...pending, ...recent]);
      // Os do titular dos dados à frente: têm o prazo da lei.
      const rows = pending.map((r) => toRow(r, found)).sort((a, b) => Number(b.reason.reason === "SUBJECT_REQUEST") - Number(a.reason.reason === "SUBJECT_REQUEST"));
      return { pending: rows, recent: recent.map((r) => toRow(r, found)) };
    });
  }

  pendingFor(actor: Actor, type: DeletionTarget, ids: readonly string[], now: Date): Promise<ReadonlyMap<string, PendingSummary>> {
    if (ids.length === 0) return Promise.resolve(new Map());
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.deletionRequest.findMany({
        where: { organizationId: actor.organizationId, entityType: type, entityId: { in: [...ids] }, status: "PENDING", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        select: { id: true, entityId: true, createdAt: true, requestedBy: { select: { name: true } } },
      });
      return new Map(rows.map((r) => [r.entityId, { requestId: r.id, requestedByName: r.requestedBy.name, createdAt: r.createdAt }]));
    });
  }

  countPending(actor: Actor, now: Date): Promise<number> {
    return withTenant(ctx(actor), (tx) =>
      tx.deletionRequest.count({ where: { organizationId: actor.organizationId, status: "PENDING", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } }));
  }
}
