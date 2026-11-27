import "server-only";
import type { Option, WriteOutcome } from "@/application/panels/business-common";
import type { ContentDeps, ContentStore, NewPost, PostFacts, PostRow, ReadyPiece } from "@/application/panels/content";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import {
  POST_STATUS_LABEL, PLATFORM_LABEL, type PostFormat, type PostMetrics, type PostStatus, type SocialPlatform,
} from "@/domain/panels/business";
import { OPEN_TASK_STATUSES, WORK_LIMITS, clip } from "@/domain/panels/work";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { pgError } from "@/infra/db/pg-error";
import { type TenantClient, withTenant } from "@/infra/db/tenant";

// Conteúdo (ADR-036 N6). Lê com o contexto do actor (RLS) e o filtro da organização. Cada escrita leva o AuditLog e
// o feed (sem o texto da publicação: só a rede, o cliente e a etapa) na mesma transacção. A guarda post_guard
// (014) repete as etapas, quem aprovou, as datas e as métricas; se a publicação mudou entre a leitura e a escrita,
// a guarda recusa (23514) e volta como «conflict».

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (r: StorageRequestContext) => ({ ip: r.ip?.slice(0, 64) ?? null, userAgent: r.userAgent?.slice(0, 512) ?? null });

async function conflictOn23514<T>(run: () => Promise<T>): Promise<T | "conflict"> {
  try {
    return await run();
  } catch (error) {
    if (pgError(error)?.code === "23514") return "conflict";
    throw error;
  }
}

async function audit(tx: TenantClient, actor: Actor, request: StorageRequestContext, action: string, entityId: string, before: Record<string, string> | null, after: Record<string, string>) {
  await tx.auditLog.create({
    data: {
      organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action, entityType: "SocialMediaPost", entityId,
      before: before ?? undefined, after, severity: "INFO", ...requestFields(request),
    },
    select: { id: true },
  });
}

async function feed(tx: TenantClient, actor: Actor, summary: string, postId: string) {
  await tx.teamActivity.create({
    data: { organizationId: actor.organizationId, actorId: actor.userId, kind: "POST_STATUS", summary: clip(summary, 500), entityType: "SocialMediaPost", entityId: postId },
    select: { id: true },
  });
}

const where = (platform: SocialPlatform, client: string | null) => `${PLATFORM_LABEL[platform]}${client ? ` · ${client}` : ""}`;

const postSelect = {
  id: true, status: true, platform: true, format: true, caption: true, hashtags: true, scheduledFor: true, publishedAt: true, externalUrl: true,
  impressions: true, reach: true, engagements: true, clicks: true, saves: true, shares: true, createdById: true, updatedAt: true,
  client: { select: { id: true, name: true } }, editJob: { select: { title: true } },
} as const;

export class PrismaContentStore implements ContentStore {
  readyPieces(actor: Actor, take: number): Promise<ReadyPiece[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.editJob.findMany({
        where: { organizationId: actor.organizationId, status: "APPROVED", sentToContentAt: { not: null }, posts: { none: { status: { not: "ARCHIVED" } } } },
        select: { id: true, title: true, format: true, sentToContentAt: true, project: { select: { code: true, name: true, client: { select: { id: true, name: true } } } } },
        orderBy: { sentToContentAt: "asc" }, take,
      });
      return rows.map((r) => ({
        id: r.id, title: r.title, format: r.format, project: `${r.project.code} · ${r.project.name}`, client: r.project.client, sentToContentAt: r.sentToContentAt!,
      }));
    });
  }

  posts(actor: Actor, q: { statuses: readonly PostStatus[]; from?: Date; to?: Date; clientId?: string | null; platform?: SocialPlatform | null; take: number }): Promise<PostRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const range = q.from || q.to ? { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } : null;
      const rows = await tx.socialMediaPost.findMany({
        where: {
          organizationId: actor.organizationId, status: { in: [...q.statuses] },
          ...(q.clientId ? { clientId: q.clientId } : {}), ...(q.platform ? { platform: q.platform } : {}),
          ...(range ? { OR: [{ status: "PUBLISHED" as const, publishedAt: range }, { status: { not: "PUBLISHED" as const }, scheduledFor: range }] } : {}),
        },
        select: postSelect,
        orderBy: [{ scheduledFor: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }], take: q.take,
      });
      const authors = await tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true } });
      const authorOf = new Map(authors.map((a) => [a.id, a.name]));
      const requests = rows.length === 0 ? [] : await tx.task.groupBy({
        by: ["sourceId"],
        where: { organizationId: actor.organizationId, source: "CONTENT_REQUEST", sourceId: { in: rows.map((r) => r.id) }, status: { in: [...OPEN_TASK_STATUSES] } },
        _count: { _all: true },
      });
      const requestsOf = new Map(requests.map((r) => [r.sourceId, r._count._all]));
      return rows.map((r) => ({
        id: r.id, status: r.status as PostStatus, platform: r.platform as SocialPlatform, format: r.format as PostFormat, caption: r.caption, hashtags: r.hashtags,
        client: r.client, scheduledFor: r.scheduledFor, publishedAt: r.publishedAt, externalUrl: r.externalUrl, piece: r.editJob?.title ?? null,
        createdBy: authorOf.get(r.createdById) ?? "—", updatedAt: r.updatedAt, openRequests: requestsOf.get(r.id) ?? 0,
        impressions: r.impressions, reach: r.reach, engagements: r.engagements, clicks: r.clicks, saves: r.saves, shares: r.shares,
      }));
    });
  }

  clientOptions(actor: Actor, allClients: boolean): Promise<Option[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      if (allClients) {
        const rows = await tx.client.findMany({ where: { organizationId: org, deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 300 });
        return rows.map((r) => ({ id: r.id, label: r.name }));
      }
      // Sem `client:read`: só os clientes que já lhe chegaram pelo trabalho (peças enviadas ao conteúdo e publicações).
      const jobs = await tx.editJob.findMany({
        where: { organizationId: org, sentToContentAt: { not: null } }, select: { project: { select: { client: { select: { id: true, name: true, deletedAt: true } } } } }, take: 500,
      });
      const posts = await tx.socialMediaPost.findMany({
        where: { organizationId: org, clientId: { not: null } }, select: { client: { select: { id: true, name: true, deletedAt: true } } }, distinct: ["clientId"], take: 300,
      });
      const m = new Map<string, string>();
      for (const c of [...jobs.map((j) => j.project.client), ...posts.map((p) => p.client)]) if (c && !c.deletedAt) m.set(c.id, c.name);
      return [...m].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
    });
  }

  producers(actor: Actor): Promise<Option[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.membership.findMany({
        where: { organizationId: actor.organizationId, role: "PRODUCER", isActive: true, user: { deletedAt: null } },
        select: { user: { select: { id: true, name: true } } }, orderBy: { user: { name: "asc" } }, take: 50,
      });
      return rows.map((r) => ({ id: r.user.id, label: r.user.name }));
    });
  }

  pieceFacts(actor: Actor, editJobId: string) {
    return withTenant(ctx(actor), async (tx) => {
      const j = await tx.editJob.findFirst({
        where: { organizationId: actor.organizationId, id: editJobId },
        select: { id: true, title: true, status: true, sentToContentAt: true, project: { select: { clientId: true } }, posts: { where: { status: { not: "ARCHIVED" } }, select: { id: true }, take: 1 } },
      });
      if (!j) return null;
      return { id: j.id, title: j.title, clientId: j.project.clientId, ready: j.status === "APPROVED" && j.sentToContentAt !== null && j.posts.length === 0 };
    });
  }

  postFacts(actor: Actor, id: string): Promise<PostFacts | null> {
    return withTenant(ctx(actor), async (tx) => {
      const p = await tx.socialMediaPost.findFirst({
        where: { organizationId: actor.organizationId, id }, select: { id: true, status: true, platform: true, scheduledFor: true, client: { select: { name: true } } },
      });
      return p ? { id: p.id, status: p.status as PostStatus, platform: p.platform as SocialPlatform, client: p.client?.name ?? null, scheduledFor: p.scheduledFor } : null;
    });
  }

  createIdea(actor: Actor, p: NewPost, request: StorageRequestContext): Promise<{ id: string }> {
    return withTenant(ctx(actor), async (tx) => {
      const row = await tx.socialMediaPost.create({
        data: {
          organizationId: actor.organizationId, clientId: p.clientId, platform: p.platform, format: p.format, caption: p.caption, hashtags: [...p.hashtags],
          status: "IDEA", createdById: actor.userId,
        },
        select: { id: true, client: { select: { name: true } } },
      });
      await audit(tx, actor, request, "post.create", row.id, null, { status: "IDEA", platform: p.platform, format: p.format, clientId: p.clientId ?? "" });
      await feed(tx, actor, `Nova ideia: ${where(p.platform, row.client?.name ?? null)}`, row.id);
      return { id: row.id };
    });
  }

  schedulePiece(actor: Actor, p: NewPost & { editJobId: string; scheduledFor: Date; pieceTitle: string }, request: StorageRequestContext): Promise<{ id: string } | "conflict"> {
    return conflictOn23514(() => withTenant(ctx(actor), async (tx) => {
      const row = await tx.socialMediaPost.create({
        data: {
          organizationId: actor.organizationId, clientId: p.clientId, platform: p.platform, format: p.format, caption: p.caption, hashtags: [...p.hashtags],
          status: "SCHEDULED", scheduledFor: p.scheduledFor, editJobId: p.editJobId, createdById: actor.userId,
        },
        select: { id: true, client: { select: { name: true } } },
      });
      await audit(tx, actor, request, "post.create", row.id, null, {
        status: "SCHEDULED", platform: p.platform, format: p.format, clientId: p.clientId ?? "", editJobId: p.editJobId, scheduledFor: p.scheduledFor.toISOString(),
      });
      await feed(tx, actor, `Agendou a peça «${clip(p.pieceTitle, 120)}»: ${where(p.platform, row.client?.name ?? null)}`, row.id);
      return { id: row.id };
    }));
  }

  advancePost(actor: Actor, post: PostFacts, to: PostStatus, extra: { scheduledFor: Date | null; externalUrl: string | null }, request: StorageRequestContext): Promise<WriteOutcome> {
    return conflictOn23514(() => withTenant(ctx(actor), async (tx) => {
      const n = await tx.socialMediaPost.updateMany({
        where: { organizationId: actor.organizationId, id: post.id, status: post.status },
        data: { status: to, scheduledFor: extra.scheduledFor, ...(to === "PUBLISHED" && extra.externalUrl ? { externalUrl: extra.externalUrl } : {}) },
      });
      if (n.count === 0) return "conflict" as const;
      await audit(tx, actor, request, "post.status", post.id, { status: post.status }, {
        status: to, ...(to === "SCHEDULED" && extra.scheduledFor ? { scheduledFor: extra.scheduledFor.toISOString() } : {}),
      });
      await feed(tx, actor, `${where(post.platform, post.client)}: ${POST_STATUS_LABEL[post.status]} → ${POST_STATUS_LABEL[to]}`, post.id);
      return "ok" as const;
    }));
  }

  updatePostText(actor: Actor, post: PostFacts, p: Omit<NewPost, "clientId">, request: StorageRequestContext): Promise<WriteOutcome> {
    return conflictOn23514(() => withTenant(ctx(actor), async (tx) => {
      const n = await tx.socialMediaPost.updateMany({
        where: { organizationId: actor.organizationId, id: post.id, status: post.status },
        data: { caption: p.caption, hashtags: [...p.hashtags], platform: p.platform, format: p.format },
      });
      if (n.count === 0) return "conflict" as const;
      await audit(tx, actor, request, "post.update", post.id, { platform: post.platform }, { platform: p.platform, format: p.format, hashtags: String(p.hashtags.length) });
      return "ok" as const;
    }));
  }

  setMetrics(actor: Actor, post: PostFacts, m: PostMetrics, externalUrl: string | null, request: StorageRequestContext): Promise<WriteOutcome> {
    return conflictOn23514(() => withTenant(ctx(actor), async (tx) => {
      const before = await tx.socialMediaPost.findFirst({
        where: { organizationId: actor.organizationId, id: post.id, status: "PUBLISHED" },
        select: { impressions: true, reach: true, engagements: true, clicks: true, saves: true, shares: true },
      });
      if (!before) return "conflict" as const;
      await tx.socialMediaPost.updateMany({
        where: { organizationId: actor.organizationId, id: post.id, status: "PUBLISHED" },
        data: { ...m, ...(externalUrl ? { externalUrl } : {}) },
      });
      const str = (x: PostMetrics) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, String(v)]));
      await audit(tx, actor, request, "post.metrics", post.id, str(before), str(m));
      return "ok" as const;
    }));
  }

  requestPiece(actor: Actor, r: { post: PostFacts; producerId: string; title: string; description: string | null; dueAt: Date | null }, request: StorageRequestContext) {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const task = await tx.task.create({
        data: {
          organizationId: org, title: r.title, description: r.description, priority: "NORMAL", dueAt: r.dueAt, assigneeId: r.producerId,
          createdById: actor.userId, source: "CONTENT_REQUEST", sourceId: r.post.id,
        },
        select: { id: true },
      });
      await tx.teamActivity.create({
        data: { organizationId: org, actorId: actor.userId, kind: "TASK_CREATED", summary: clip(`Pediu uma peça ao produtor: «${clip(r.title, 150)}» (${where(r.post.platform, r.post.client)})`, 280), entityType: "Task", entityId: task.id },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: org, actorId: actor.userId, actorType: "USER", action: "task.content_request", entityType: "Task", entityId: task.id,
          after: { assigneeId: r.producerId, postId: r.post.id, dueAt: r.dueAt?.toISOString() ?? null }, severity: "INFO", ...requestFields(request),
        },
        select: { id: true },
      });
      let notified = 0;
      if (r.producerId !== actor.userId) {
        await tx.teamNotification.createMany({
          data: [{
            organizationId: org, recipientId: r.producerId, actorId: actor.userId, kind: "TASK_ASSIGNED",
            title: clip(`Pedido de peça: ${r.title}`, WORK_LIMITS.notificationTitle),
            body: clip(`${where(r.post.platform, r.post.client)}${r.description ? `. ${r.description}` : ""}. Decida quem a faz (pode reatribuir a tarefa).`, WORK_LIMITS.notificationBody),
            entityType: "Task", entityId: task.id,
          }],
        });
        notified = 1;
      }
      return { id: task.id, notified };
    });
  }
}

export function contentDeps(): ContentDeps {
  return { store: new PrismaContentStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}
