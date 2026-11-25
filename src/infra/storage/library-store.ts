import "server-only";
import { randomUUID } from "node:crypto";
import type {
  CategoryRow, CategoryStore, FileChangeOutcome, FileDetail, HistoryAction, HistoryEvent, LibraryFilters, LibraryListing,
  LibraryOptions, LibraryRow, LibraryStore, PurgeStore, PurgeTicket, StorageRequestContext,
} from "@/application/storage/ports";
import type { DeletionApproval } from "@/application/governance/deletions";
import type { Actor } from "@/domain/identity/authorization";
import { likePattern } from "@/domain/storage/library";
import { isReleasable, isRestorable, isShareConfirmable } from "@/domain/storage/scan";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { withTenant, type TenantClient } from "@/infra/db/tenant";
import { DeletionNotAuthorized, authorizeDeletion } from "@/infra/governance/deletion-store";
import { PUBLISHED } from "./download-store";
import { storageLimitError } from "./storage-admin-store";

// Biblioteca de ficheiros no Postgres (fase 7, ST-7.1 a ST-7.3; ADR-021). Tudo em withTenant, com o
// filtro por organização (e, no âmbito «own», pelos projectos atribuídos) explícito em cada query
// (CLAUDE.md regra 8), além do RLS. Cada alteração é condicional ao estado lido (updateMany … where),
// grava FileAccessLog (o histórico do ficheiro) e AuditLog na mesma transacção, e nunca apaga linhas
// (a aplicação nem tem DELETE na tabela). A quota acompanha as mudanças pelo trigger da migração 004.

type Scope = "all" | "own";

/** Desfaz a transacção (a autorização registada não fica sem a eliminação). */
class Conflict extends Error {}
const conflictOr = <T>(fallback: T) => (error: unknown): T => {
  if (error instanceof Conflict || error instanceof DeletionNotAuthorized) return fallback;
  throw error;
};

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (request: StorageRequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

/** Filtro de posse para o Prisma: no âmbito «own», só ficheiros de projectos atribuídos ao actor. */
const own = (actor: Actor, scope: Scope) =>
  scope === "own" ? { project: { assignments: { some: { organizationId: actor.organizationId, userId: actor.userId } } } } : {};

/** O mesmo filtro em SQL (f = FileObject). */
const ownSql = (actor: Actor, scope: Scope) =>
  scope === "own"
    ? Prisma.sql`AND EXISTS (SELECT 1 FROM "ProjectAssignment" a WHERE a."organizationId" = f."organizationId" AND a."projectId" = f."projectId" AND a."userId" = ${actor.userId})`
    : Prisma.empty;

/** Todas as linhas do grupo de versões (a primeira e as que apontam para ela). */
const group = (rootId: string) => ({ OR: [{ id: rootId }, { versionOfId: rootId }] });

type LogAction = "RENAMED" | "MOVED" | "CATEGORY_CHANGED" | "DELETE" | "RESTORED" | "PURGE_REQUESTED" | "PURGED" | "SCAN_RELEASED" | "SCAN_SHARE_CONFIRMED";

async function log(tx: TenantClient, organizationId: string, fileId: string, userId: string | null, action: LogAction, reason: string | null, request?: StorageRequestContext): Promise<void> {
  await tx.fileAccessLog.create({
    data: { organizationId, fileId, userId, action, reason: reason?.slice(0, 200) ?? null, ...(request ? requestFields(request) : {}) },
  });
}

async function audit(
  tx: TenantClient, actor: Actor, entityId: string, action: string, severity: "INFO" | "WARNING" | "CRITICAL", request: StorageRequestContext,
  before: Record<string, string | null> | null, after: Record<string, string | null>, entityType = "FileObject",
): Promise<void> {
  await tx.auditLog.create({
    data: {
      organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action, entityType, entityId, severity,
      ...(before ? { before } : {}), after, ...requestFields(request),
    },
  });
}

/** Uma linha activa (concluída, não eliminada do R2) que o actor pode ver. */
function activeFile(tx: TenantClient, actor: Actor, scope: Scope, fileId: string) {
  return tx.fileObject.findFirst({
    where: { organizationId: actor.organizationId, id: fileId, status: "COMPLETED", purgedAt: null, ...own(actor, scope) },
    select: {
      id: true, fileName: true, storageKey: true, sizeBytes: true, projectId: true, clientId: true, categoryId: true, versionOfId: true,
      deletedAt: true, purgeRequestedAt: true, deliverableId: true, scanStatus: true, scanResult: true, uploadedByClient: true, scanReleasedAt: true,
      clientShareConfirmedAt: true,
      deliverable: { select: { status: true, publishedAt: true } },
    },
  });
}

const isPublished = (d: { status: string; publishedAt: Date | null } | null) => d !== null && PUBLISHED.has(d.status) && d.publishedAt !== null;

type ListSql = Omit<LibraryRow, "kind"> & { kind: LibraryRow["kind"] };

export class PrismaLibraryStore implements LibraryStore {
  list(actor: Actor, scope: Scope, filters: LibraryFilters, cursor: { uploadedAt: Date; id: string } | null, limit: number): Promise<LibraryListing> {
    const org = actor.organizationId;
    const conds: Prisma.Sql[] = [
      Prisma.sql`f."organizationId" = ${org}`, Prisma.sql`f."status" = 'COMPLETED'`, Prisma.sql`f."purgedAt" IS NULL`,
    ];
    if (filters.deleted) {
      conds.push(Prisma.sql`f."deletedAt" IS NOT NULL`);
    } else {
      // A versão mais recente que não esteja eliminada: nenhuma outra do grupo, activa, com número maior.
      conds.push(Prisma.sql`f."deletedAt" IS NULL`, Prisma.sql`NOT EXISTS (
        SELECT 1 FROM "FileObject" n
         WHERE n."organizationId" = f."organizationId" AND n."versionOfId" = coalesce(f."versionOfId", f."id")
           AND n."version" > f."version" AND n."status" = 'COMPLETED' AND n."deletedAt" IS NULL AND n."purgedAt" IS NULL)`);
    }
    if (filters.clientId) conds.push(Prisma.sql`f."clientId" = ${filters.clientId}`);
    if (filters.projectId) conds.push(Prisma.sql`f."projectId" = ${filters.projectId}`);
    if (filters.categoryId) conds.push(Prisma.sql`f."categoryId" = ${filters.categoryId}`);
    if (filters.kind) conds.push(Prisma.sql`f."kind" = ${filters.kind}::"FileKind"`);
    if (filters.from) conds.push(Prisma.sql`f."uploadedAt" >= ${filters.from}`);
    if (filters.to) conds.push(Prisma.sql`f."uploadedAt" < ${filters.to}`);
    if (filters.minBytes !== null) conds.push(Prisma.sql`f."sizeBytes" >= ${filters.minBytes}`);
    if (filters.maxBytes !== null) conds.push(Prisma.sql`f."sizeBytes" <= ${filters.maxBytes}`);
    if (filters.text) conds.push(Prisma.sql`f."fileName" ILIKE ${likePattern(filters.text)}`);
    if (cursor) conds.push(Prisma.sql`(f."uploadedAt", f."id") < (${cursor.uploadedAt}, ${cursor.id})`);
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.$queryRaw<ListSql[]>`
        SELECT f."id", f."fileName", f."sizeBytes", f."kind"::text AS "kind", f."version", f."projectId", p."code" AS "projectCode",
               p."name" AS "projectName", f."clientId", c."name" AS "clientName", f."categoryId", k."name" AS "categoryName",
               f."uploadedAt", f."deletedAt", f."purgeAt", f."purgeRequestedAt", f."scanStatus"::text AS "scanStatus", f."scanResult",
               f."uploadedByClient", f."scanReleasedAt", f."clientShareConfirmedAt"
          FROM "FileObject" f
          JOIN "Project" p ON p."organizationId" = f."organizationId" AND p."id" = f."projectId"
          JOIN "Client" c ON c."organizationId" = f."organizationId" AND c."id" = f."clientId"
          LEFT JOIN "FileCategory" k ON k."organizationId" = f."organizationId" AND k."id" = f."categoryId"
         WHERE ${Prisma.join(conds, " AND ")} ${ownSql(actor, scope)}
         ORDER BY f."uploadedAt" DESC, f."id" DESC
         LIMIT ${limit + 1}`;
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return { rows: page, nextCursor: rows.length > limit && last ? { uploadedAt: last.uploadedAt, id: last.id } : null };
    });
  }

  options(actor: Actor, scope: Scope): Promise<LibraryOptions> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const projects = await tx.project.findMany({
        where: { organizationId: org, ...(scope === "own" ? { assignments: { some: { organizationId: org, userId: actor.userId } } } : {}) },
        orderBy: [{ updatedAt: "desc" }], take: 500,
        select: { id: true, code: true, name: true, clientId: true, client: { select: { name: true } } },
      });
      const categories = await tx.fileCategory.findMany({ where: { organizationId: org }, orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true } });
      const clients = new Map<string, string>();
      for (const p of projects) clients.set(p.clientId, p.client.name);
      return {
        clients: [...clients].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "pt")),
        projects: projects.map((p) => ({ id: p.id, code: p.code, name: p.name, clientId: p.clientId, clientName: p.client.name })),
        categories,
      };
    });
  }

  detail(actor: Actor, scope: Scope, fileId: string): Promise<FileDetail | null> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const f = await tx.fileObject.findFirst({
        where: { organizationId: org, id: fileId, status: "COMPLETED", ...own(actor, scope) },
        select: {
          id: true, fileName: true, sizeBytes: true, kind: true, version: true, versionOfId: true, projectId: true, clientId: true, categoryId: true,
          uploadedAt: true, deletedAt: true, purgeAt: true, purgeRequestedAt: true, purgedAt: true, mimeType: true, checksumSha256: true, completedAt: true,
          scanStatus: true, scanResult: true, scannedAt: true, sha256VerifiedAt: true,
          uploadedByClient: true, scanReleasedAt: true, scanReleaseReason: true, scanReleasedBy: { select: { name: true } },
          clientShareConfirmedAt: true, clientShareConfirmedBy: { select: { name: true } },
          project: { select: { code: true, name: true, client: { select: { name: true } } } },
          category: { select: { name: true } },
          uploadedBy: { select: { name: true } },
          deliverable: { select: { id: true, title: true, status: true, publishedAt: true, isProtected: true } },
        },
      });
      if (!f) return null;
      const rootId = f.versionOfId ?? f.id;
      const versions = await tx.fileObject.findMany({
        where: { organizationId: org, status: "COMPLETED", ...group(rootId) },
        orderBy: { version: "desc" },
        select: { id: true, version: true, fileName: true, sizeBytes: true, uploadedAt: true, deletedAt: true, purgedAt: true },
      });
      return {
        id: f.id, fileName: f.fileName, sizeBytes: f.sizeBytes, kind: f.kind, version: f.version,
        projectId: f.projectId, projectCode: f.project.code, projectName: f.project.name, clientId: f.clientId, clientName: f.project.client.name,
        categoryId: f.categoryId, categoryName: f.category?.name ?? null, uploadedAt: f.uploadedAt, deletedAt: f.deletedAt, purgeAt: f.purgeAt,
        purgeRequestedAt: f.purgeRequestedAt, purgedAt: f.purgedAt, mimeType: f.mimeType, checksumSha256: f.checksumSha256,
        uploadedByName: f.uploadedBy?.name ?? null, completedAt: f.completedAt,
        scanStatus: f.scanStatus, scanResult: f.scanResult, scannedAt: f.scannedAt, sha256VerifiedAt: f.sha256VerifiedAt,
        uploadedByClient: f.uploadedByClient, scanReleasedAt: f.scanReleasedAt,
        scanReleasedByName: f.scanReleasedBy?.name ?? null, scanReleaseReason: f.scanReleaseReason,
        clientShareConfirmedAt: f.clientShareConfirmedAt, clientShareConfirmedByName: f.clientShareConfirmedBy?.name ?? null,
        deliverable: f.deliverable && {
          id: f.deliverable.id, title: f.deliverable.title, published: isPublished(f.deliverable), status: f.deliverable.status, isProtected: f.deliverable.isProtected,
        },
        versions, rootId,
      };
    });
  }

  history(actor: Actor, scope: Scope, fileId: string, limit: number): Promise<HistoryEvent[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const f = await tx.fileObject.findFirst({ where: { organizationId: org, id: fileId, ...own(actor, scope) }, select: { id: true, versionOfId: true } });
      if (!f) return [];
      const files = await tx.fileObject.findMany({ where: { organizationId: org, ...group(f.versionOfId ?? f.id) }, select: { id: true, version: true } });
      const version = new Map(files.map((x) => [x.id, x.version]));
      const events = await tx.fileAccessLog.findMany({
        where: { organizationId: org, fileId: { in: [...version.keys()] } },
        orderBy: [{ at: "desc" }, { id: "desc" }], take: limit,
        select: { at: true, action: true, fileId: true, userId: true, reason: true },
      });
      const userIds = [...new Set(events.map((e) => e.userId).filter((u): u is string => u !== null))];
      const users = new Map((await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return events.map((e) => ({
        at: e.at, action: e.action as HistoryAction, version: version.get(e.fileId ?? "") ?? 1,
        who: e.userId ? users.get(e.userId) ?? "Utilizador removido" : null, detail: e.reason,
      }));
    });
  }

  rename(actor: Actor, scope: Scope, fileId: string, name: string, request: StorageRequestContext): Promise<FileChangeOutcome> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const f = await activeFile(tx, actor, scope, fileId);
      if (!f) return "not_found";
      if (f.deletedAt) return "conflict";
      if (f.fileName === name) return "unchanged";
      const { count } = await tx.fileObject.updateMany({ where: { organizationId: org, id: fileId, fileName: f.fileName, deletedAt: null }, data: { fileName: name } });
      if (count !== 1) return "conflict";
      await log(tx, org, fileId, actor.userId, "RENAMED", `${f.fileName} → ${name}`, request);
      await audit(tx, actor, fileId, "file.rename", "INFO", request, { fileName: f.fileName }, { fileName: name });
      return "ok";
    });
  }

  setCategory(actor: Actor, scope: Scope, fileId: string, categoryId: string | null, request: StorageRequestContext): Promise<FileChangeOutcome> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const f = await activeFile(tx, actor, scope, fileId);
      if (!f) return "not_found";
      if (f.deletedAt) return "conflict";
      let label = "sem categoria";
      if (categoryId !== null) {
        const c = await tx.fileCategory.findFirst({ where: { organizationId: org, id: categoryId, isActive: true }, select: { name: true } });
        if (!c) return "category_not_found";
        label = c.name;
      }
      if (f.categoryId === categoryId) return "unchanged";
      // A categoria é do ficheiro: todas as versões mudam juntas (as novas herdam-na no envio).
      await tx.fileObject.updateMany({ where: { organizationId: org, ...group(f.versionOfId ?? f.id) }, data: { categoryId } });
      await log(tx, org, fileId, actor.userId, "CATEGORY_CHANGED", label, request);
      await audit(tx, actor, fileId, "file.category", "INFO", request, { categoryId: f.categoryId }, { categoryId });
      return "ok";
    });
  }

  async move(actor: Actor, scope: Scope, fileId: string, projectId: string, request: StorageRequestContext): Promise<FileChangeOutcome> {
    const org = actor.organizationId;
    try {
      return await withTenant(ctx(actor), async (tx) => {
        const f = await activeFile(tx, actor, scope, fileId);
        if (!f) return "not_found";
        if (f.deletedAt) return "conflict";
        const target = await tx.project.findFirst({
          where: { organizationId: org, id: projectId, ...(scope === "own" ? { assignments: { some: { organizationId: org, userId: actor.userId } } } : {}) },
          select: { id: true, code: true, clientId: true },
        });
        if (!target) return "not_found";
        // Decisão D2: só entre projectos do mesmo cliente.
        if (target.clientId !== f.clientId) return "other_client";
        if (target.id === f.projectId) return "unchanged";
        const rootId = f.versionOfId ?? f.id;
        const rows = await tx.fileObject.findMany({
          where: { organizationId: org, ...group(rootId) },
          select: { deliverableId: true, deliverable: { select: { status: true, publishedAt: true } } },
        });
        // Um entregável pertence a um projecto (FK): o ficheiro só sai dele retirado do entregável.
        if (rows.some((r) => isPublished(r.deliverable))) return "in_published_deliverable";
        if (rows.some((r) => r.deliverableId !== null)) return "in_deliverable";
        const from = await tx.project.findFirstOrThrow({ where: { organizationId: org, id: f.projectId }, select: { code: true } });
        // O grupo inteiro muda (todas as linhas, qualquer estado). O trigger da quota passa o consumo
        // do projecto antigo para o novo e recusa (23514) se o novo ficar acima da quota.
        await tx.fileObject.updateMany({ where: { organizationId: org, ...group(rootId) }, data: { projectId: target.id } });
        await log(tx, org, fileId, actor.userId, "MOVED", `${from.code} → ${target.code}`, request);
        await audit(tx, actor, fileId, "file.move", "WARNING", request, { projectId: f.projectId }, { projectId: target.id, versions: String(rows.length) });
        return "ok" as const;
      });
    } catch (error) {
      throw storageLimitError(error) ?? error;
    }
  }

  /** ADR-033: com a autorização (directa ou aprovação) registada antes, na mesma transacção. */
  softDelete(actor: Actor, scope: Scope, fileId: string, purgeAt: Date, approval: DeletionApproval, request: StorageRequestContext): Promise<FileChangeOutcome> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx): Promise<FileChangeOutcome> => {
      const f = await activeFile(tx, actor, scope, fileId);
      if (!f) return "not_found";
      if (f.deletedAt) return "unchanged";
      if (isPublished(f.deliverable)) return "in_published_deliverable";
      const authorization = await authorizeDeletion(tx, actor, "FILE", fileId, approval, request);
      const { count } = await tx.fileObject.updateMany({ where: { organizationId: org, id: fileId, deletedAt: null }, data: { deletedAt: new Date(), purgeAt } });
      if (count !== 1) throw new Conflict();
      await log(tx, org, fileId, actor.userId, "DELETE", `restaura-se até ${purgeAt.toISOString().slice(0, 10)}`, request);
      await audit(tx, actor, fileId, "file.delete", "WARNING", request, null, { fileName: f.fileName, purgeAt: purgeAt.toISOString(), authorization });
      return "ok";
    }).catch(conflictOr<FileChangeOutcome>("conflict"));
  }

  restore(actor: Actor, scope: Scope, fileId: string, request: StorageRequestContext): Promise<FileChangeOutcome | "purge_requested" | "blocked"> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const f = await activeFile(tx, actor, scope, fileId);
      if (!f) return "not_found";
      if (!f.deletedAt) return "unchanged";
      if (f.purgeRequestedAt) return "purge_requested";
      // D4: bloqueado não volta (a base também recusa: file_object_scan_blocked).
      if (!isRestorable(f.scanStatus)) return "blocked";
      const { count } = await tx.fileObject.updateMany({
        where: { organizationId: org, id: fileId, deletedAt: { not: null }, purgeRequestedAt: null }, data: { deletedAt: null, purgeAt: null },
      });
      if (count !== 1) return "conflict";
      await log(tx, org, fileId, actor.userId, "RESTORED", null, request);
      await audit(tx, actor, fileId, "file.restore", "INFO", request, { deletedAt: f.deletedAt.toISOString() }, { fileName: f.fileName });
      return "ok";
    });
  }

  requestRescan(actor: Actor, scope: Scope, fileId: string, request: StorageRequestContext): Promise<"ok" | "not_found" | "not_error"> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const f = await activeFile(tx, actor, scope, fileId);
      if (!f) return "not_found";
      if (f.scanStatus !== "ERROR") return "not_error";
      // A aplicação não escreve as colunas da verificação: só esta função da base (ERROR → PENDING).
      const rows = await tx.$queryRaw<{ ok: boolean }[]>`SELECT app_request_rescan(${fileId}) AS "ok"`;
      if (rows[0]?.ok !== true) return "not_error";
      await tx.fileAccessLog.create({ data: { organizationId: org, fileId, userId: actor.userId, action: "SCAN_REQUESTED", reason: "repetir a verificação", ...requestFields(request) } });
      await audit(tx, actor, fileId, "file.scan.request", "INFO", request, { scanStatus: "ERROR" }, { scanStatus: "PENDING" });
      return "ok";
    });
  }

  releaseUnscanned(actor: Actor, scope: Scope, fileId: string, reason: string, request: StorageRequestContext): Promise<"ok" | "not_found" | "not_releasable"> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const f = await activeFile(tx, actor, scope, fileId);
      if (!f) return "not_found";
      if (f.deletedAt || f.purgeRequestedAt || !isReleasable(f)) return "not_releasable";
      // Condicional ao estado lido. A guarda da base (migração 008) confirma que quem liberta é OWNER
      // activo, põe o «quando» (now()) e não deixa mudar depois.
      const { count } = await tx.fileObject.updateMany({
        where: {
          organizationId: org, id: fileId, scanStatus: "NOT_SCANNED", uploadedByClient: true, scanReleasedAt: null,
          deletedAt: null, purgeRequestedAt: null, purgedAt: null,
        },
        data: { scanReleasedAt: new Date(), scanReleasedById: actor.userId, scanReleaseReason: reason },
      });
      if (count !== 1) return "not_releasable";
      await log(tx, org, fileId, actor.userId, "SCAN_RELEASED", reason, request);
      await audit(tx, actor, fileId, "file.scan.release", "CRITICAL", request,
        { scanStatus: "NOT_SCANNED", released: "false" },
        { scanStatus: "NOT_SCANNED", released: "true", reason, scanResult: f.scanResult, uploadedByClient: "true", fileName: f.fileName });
      return "ok";
    });
  }

  confirmShare(actor: Actor, scope: Scope, fileId: string, request: StorageRequestContext): Promise<"ok" | "not_found" | "not_confirmable"> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const f = await activeFile(tx, actor, scope, fileId);
      if (!f) return "not_found";
      if (f.deletedAt || f.purgeRequestedAt || !isShareConfirmable(f)) return "not_confirmable";
      // Condicional ao estado lido. A guarda da base (migração 009) confirma que é um membro activo
      // da equipa, põe o «quando» (now()) e não deixa mudar depois.
      const { count } = await tx.fileObject.updateMany({
        where: {
          organizationId: org, id: fileId, scanStatus: "NOT_SCANNED", uploadedByClient: false, clientShareConfirmedAt: null,
          deletedAt: null, purgeRequestedAt: null, purgedAt: null,
        },
        data: { clientShareConfirmedAt: new Date(), clientShareConfirmedById: actor.userId },
      });
      if (count !== 1) return "not_confirmable";
      await log(tx, org, fileId, actor.userId, "SCAN_SHARE_CONFIRMED", "partilha com o cliente confirmada (não analisado)", request);
      await audit(tx, actor, fileId, "file.scan.share_confirm", "WARNING", request,
        { scanStatus: "NOT_SCANNED", shareConfirmed: "false" },
        { scanStatus: "NOT_SCANNED", shareConfirmed: "true", scanResult: f.scanResult, clientId: f.clientId, fileName: f.fileName });
      return "ok";
    });
  }

  /** ADR-033: o pedido à mão leva a autorização registada antes, na mesma transacção. */
  requestPurge(actor: Actor, scope: Scope, fileId: string, approval: DeletionApproval, request: StorageRequestContext): Promise<PurgeTicket | "not_found" | "not_deleted" | "conflict"> {
    const org = actor.organizationId;
    type Result = PurgeTicket | "not_found" | "not_deleted" | "conflict";
    return withTenant(ctx(actor), async (tx): Promise<Result> => {
      const f = await activeFile(tx, actor, scope, fileId);
      if (!f) return "not_found";
      if (!f.deletedAt) return "not_deleted";
      const ticket = { fileId: f.id, storageKey: f.storageKey };
      if (f.purgeRequestedAt) return ticket; // já pedida (o R2 falhou da outra vez): só falta concluir
      const authorization = await authorizeDeletion(tx, actor, "FILE_PURGE", fileId, approval, request);
      const { count } = await tx.fileObject.updateMany({
        where: { organizationId: org, id: fileId, deletedAt: { not: null }, purgeRequestedAt: null, purgedAt: null }, data: { purgeRequestedAt: new Date() },
      });
      if (count !== 1) throw new Conflict(); // pedido ao mesmo tempo: a outra transacção conclui
      await log(tx, org, fileId, actor.userId, "PURGE_REQUESTED", "eliminação definitiva pedida à mão", request);
      await audit(tx, actor, fileId, "file.purge.request", "CRITICAL", request, null, { fileName: f.fileName, sizeBytes: f.sizeBytes.toString(), authorization });
      return ticket;
    }).catch(conflictOr<Result>("conflict"));
  }

  markPurged(actor: Actor, scope: Scope, fileId: string, request: StorageRequestContext): Promise<boolean> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const { count } = await tx.fileObject.updateMany({
        where: { organizationId: org, id: fileId, purgeRequestedAt: { not: null }, purgedAt: null, ...own(actor, scope) }, data: { purgedAt: new Date() },
      });
      if (count !== 1) return false;
      await log(tx, org, fileId, actor.userId, "PURGED", null, request);
      await audit(tx, actor, fileId, "file.purge", "CRITICAL", request, null, { purged: "true" });
      return true;
    });
  }
}

/** Eliminação definitiva automática: tarefa de sistema (TenantContext.userId = null, por decisão explícita). */
export class PrismaPurgeStore implements PurgeStore {
  constructor(private readonly prisma: () => PrismaClient) {}

  async organizations(): Promise<string[]> {
    const rows = await this.prisma().$queryRaw<{ id: string }[]>`SELECT app_storage_organizations() AS "id"`;
    return rows.map((r) => r.id);
  }

  due(organizationId: string, now: Date, limit: number): Promise<{ id: string; storageKey: string; requested: boolean }[]> {
    return withTenant({ organizationId, userId: null }, async (tx) => (await tx.fileObject.findMany({
      where: {
        organizationId, status: "COMPLETED", deletedAt: { not: null }, purgedAt: null,
        OR: [{ purgeRequestedAt: { not: null } }, { purgeAt: { lte: now } }],
      },
      orderBy: [{ purgeAt: "asc" }, { id: "asc" }], take: limit,
      select: { id: true, storageKey: true, purgeRequestedAt: true },
    })).map((f) => ({ id: f.id, storageKey: f.storageKey, requested: f.purgeRequestedAt !== null })));
  }

  requestPurge(organizationId: string, fileId: string, now: Date): Promise<boolean> {
    return withTenant({ organizationId, userId: null }, async (tx) => {
      const { count } = await tx.fileObject.updateMany({
        where: { organizationId, id: fileId, deletedAt: { not: null }, purgeRequestedAt: null, purgedAt: null, purgeAt: { lte: now } },
        data: { purgeRequestedAt: now },
      });
      if (count !== 1) return false;
      await log(tx, organizationId, fileId, null, "PURGE_REQUESTED", "prazo de restauro de 30 dias terminado");
      await tx.auditLog.create({
        data: { organizationId, actorId: null, actorType: "CRON", action: "file.purge.request", entityType: "FileObject", entityId: fileId, severity: "WARNING", after: { reason: "restore_window_expired" } },
      });
      return true;
    });
  }

  markPurged(organizationId: string, fileId: string): Promise<boolean> {
    return withTenant({ organizationId, userId: null }, async (tx) => {
      const { count } = await tx.fileObject.updateMany({
        where: { organizationId, id: fileId, purgeRequestedAt: { not: null }, purgedAt: null }, data: { purgedAt: new Date() },
      });
      if (count !== 1) return false;
      await log(tx, organizationId, fileId, null, "PURGED", null);
      await tx.auditLog.create({
        data: { organizationId, actorId: null, actorType: "CRON", action: "file.purge", entityType: "FileObject", entityId: fileId, severity: "WARNING", after: { purged: "true" } },
      });
      return true;
    });
  }
}

export class PrismaCategoryStore implements CategoryStore {
  list(actor: Actor): Promise<CategoryRow[]> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), (tx) => tx.$queryRaw<CategoryRow[]>`
      SELECT k."id", k."slug", k."name", k."isActive",
             (SELECT count(*)::int FROM "FileObject" f
               WHERE f."organizationId" = k."organizationId" AND f."categoryId" = k."id" AND f."status" = 'COMPLETED' AND f."purgedAt" IS NULL) AS "fileCount"
        FROM "FileCategory" k
       WHERE k."organizationId" = ${org}
       ORDER BY k."isActive" DESC, k."name"`);
  }

  create(actor: Actor, slug: string, name: string, request: StorageRequestContext): Promise<boolean> {
    const org = actor.organizationId;
    const id = randomUUID();
    return withTenant(ctx(actor), async (tx) => {
      const n = await tx.$executeRaw`
        INSERT INTO "FileCategory" ("id", "organizationId", "slug", "name", "updatedAt") VALUES (${id}, ${org}, ${slug}, ${name}, now())
        ON CONFLICT ("organizationId", "slug") DO NOTHING`;
      if (n !== 1) return false;
      await audit(tx, actor, id, "file_category.create", "INFO", request, null, { slug, name }, "FileCategory");
      return true;
    });
  }

  rename(actor: Actor, categoryId: string, name: string, request: StorageRequestContext): Promise<boolean> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const c = await tx.fileCategory.findFirst({ where: { organizationId: org, id: categoryId }, select: { name: true } });
      if (!c) return false;
      if (c.name === name) return true;
      await tx.fileCategory.updateMany({ where: { organizationId: org, id: categoryId }, data: { name } });
      await audit(tx, actor, categoryId, "file_category.rename", "INFO", request, { name: c.name }, { name }, "FileCategory");
      return true;
    });
  }

  setActive(actor: Actor, categoryId: string, active: boolean, request: StorageRequestContext): Promise<boolean> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const c = await tx.fileCategory.findFirst({ where: { organizationId: org, id: categoryId }, select: { isActive: true } });
      if (!c) return false;
      if (c.isActive === active) return true;
      await tx.fileCategory.updateMany({ where: { organizationId: org, id: categoryId }, data: { isActive: active } });
      await audit(tx, actor, categoryId, active ? "file_category.activate" : "file_category.deactivate", "INFO", request, { isActive: String(c.isActive) }, { isActive: String(active) }, "FileCategory");
      return true;
    });
  }
}
