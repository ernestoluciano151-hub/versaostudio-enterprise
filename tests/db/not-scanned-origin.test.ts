// ADR-024 (decisão do responsável, 20/11): ficheiros «não analisados» conforme quem os enviou.
//   1. Enviados por clientes: download bloqueado por omissão.
//   2. Enviados pela equipa: download permitido, com aviso visível «Não analisado».
//   3. Um OWNER pode libertar manualmente; o livro de auditoria regista quem, quando e porquê.
// Pelos casos de uso, com os stores reais, a base dos testes (migração 20261122090000) e o S3 local.
import { createHash, randomBytes } from "node:crypto";
import { CreateBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { DownloadDeps, DownloadResult } from "@/application/storage/download";
import type { LibraryDeps, LibraryResult } from "@/application/storage/library";
import type { Actor } from "@/domain/identity/authorization";
import { SQLSTATE, connect, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

const bucket = "versaostudio-not-scanned";
const request = { ip: "10.4.5.6", userAgent: "vitest" };
const now = () => new Date().toISOString();
const ARCHIVE = "arquivo com conteúdo acima do limite do antivírus (2000 MiB): não analisado (Heuristics.Limits.Exceeded.MaxScanSize)";
const REASON = "Arquivo do cliente aberto e confirmado à parte pela equipa técnica";
const openLimiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let ownerActor: Actor;
let s3: S3Client;
let dl: typeof import("@/application/storage/download");
let lib: typeof import("@/application/storage/library");
let scan: typeof import("@/domain/storage/scan");
let downloadDeps: DownloadDeps;
let libraryDeps: LibraryDeps;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `ns-${id().slice(0, 6)}`);
  ownerActor = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  dl = await import("@/application/storage/download");
  lib = await import("@/application/storage/library");
  scan = await import("@/domain/storage/scan");
  const { PrismaDownloadStore } = await import("@/infra/storage/download-store");
  const { PrismaLibraryStore } = await import("@/infra/storage/library-store");
  const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
  const endpoint = inject("s3Endpoint");
  const credentials = { accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") };
  s3 = new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials });
  await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => undefined);
  const clock = { now: () => new Date() };
  downloadDeps = { store: new PrismaDownloadStore(), storage: new R2ObjectStorage({ endpoint, bucket, ...credentials }), limiter: openLimiter, clock };
  libraryDeps = { store: new PrismaLibraryStore(), limiter: openLimiter, clock, deletions: new (await import("@/infra/governance/deletion-store")).PrismaDeletionStore() };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
  s3.destroy();
});

// ── Dados de teste ──────────────────────────────────────────────────────────────────────────────

async function member(role: string): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: T.orgId, userId, role, updatedAt: now() });
  return { userId, organizationId: T.orgId, role: role as Actor["role"], grants: [] };
}

async function clientActor(): Promise<Actor> {
  const userId = await newUser(owner, "portal");
  await insert(owner, "ClientUser", { id: id(), organizationId: T.orgId, clientId: T.clientId, userId });
  return { userId, organizationId: T.orgId, role: "CLIENT", grants: [] };
}

/**
 * Ficheiro concluído no S3 e no estado dado. `uploadedByClient` vai de propósito ao contrário do
 * que devia: a base tem de o ignorar e decidir por quem enviou.
 */
async function file(o: { by: string | null; scanStatus?: "NOT_SCANNED" | "CLEAN"; result?: string | null; deliverable?: "PUBLISHED" | "DRAFT" | "none" }): Promise<string> {
  const projectId = id();
  await insert(owner, "Project", { id: projectId, organizationId: T.orgId, clientId: T.clientId, code: `NS-${projectId.slice(0, 8)}`, name: "Projecto", type: "PHOTOGRAPHY", updatedAt: now() });
  const deliverableId = id();
  const dstatus = o.deliverable ?? "PUBLISHED";
  // Publicado: o ficheiro é enviado para um entregável já publicado e o resultado da verificação
  // chega depois (o caminho em que ninguém publica nada de novo).
  await insert(owner, "Deliverable", {
    id: deliverableId, organizationId: T.orgId, projectId, title: "Entrega", status: dstatus === "PUBLISHED" ? "PUBLISHED" : "DRAFT", isProtected: false,
    publishedAt: dstatus === "PUBLISHED" ? now() : null, updatedAt: now(),
  });
  const fileId = id();
  const key = `org/${T.orgId}/files/${fileId}`;
  const body = Buffer.concat([Buffer.from("PK\x03\x04"), randomBytes(500)]);
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body }));
  const isTeam = o.by !== null && (await owner.query(`SELECT 1 FROM "Membership" WHERE "userId" = $1`, [o.by])).rowCount === 1;
  await insert(owner, "FileObject", {
    id: fileId, organizationId: T.orgId, projectId, clientId: T.clientId, deliverableId: dstatus === "none" ? null : deliverableId, bucket, storageKey: key, fileName: "material.zip",
    mimeType: "application/zip", kind: "ARCHIVE", sizeBytes: String(body.length), uploadedById: o.by, uploadedByClient: isTeam,
  });
  await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $2, "checksumSha256" = $3, "completedAt" = now() WHERE id = $1`,
    [fileId, createHash("md5").update(body).digest("hex"), "0".repeat(64)]);
  await owner.query(`UPDATE "FileObject" SET "scanStatus" = $2::"FileScanStatus", "scannedAt" = now(), "sha256VerifiedAt" = now(), "scanResult" = $3 WHERE id = $1`,
    [fileId, o.scanStatus ?? "NOT_SCANNED", o.result === undefined ? ARCHIVE : o.result]);
  deliverables.set(fileId, deliverableId);
  return fileId;
}
const deliverables = new Map<string, string>();

const code = (r: DownloadResult | LibraryResult) => (r.ok ? "ok" : r.code);
const download = (actor: Actor, fileId: string) => dl.downloadFile(downloadDeps, actor, fileId, request);
const release = (actor: Actor, fileId: string, reason = REASON) => lib.releaseUnscannedFile(libraryDeps, actor, fileId, reason, request);
const row = async (fileId: string) => (await owner.query(
  `SELECT "uploadedByClient", "scanReleasedAt", "scanReleasedById", "scanReleaseReason" FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];
const accessLog = async (fileId: string) => (await owner.query<{ action: string; reason: string | null; userId: string | null }>(
  `SELECT action::text, reason, "userId" FROM "FileAccessLog" WHERE "fileId" = $1 ORDER BY at, id`, [fileId])).rows;
const audits = async (fileId: string) => (await owner.query(
  `SELECT action, severity::text, "actorId", at, after FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at, id`, [fileId])).rows;

async function label(actor: Actor, fileId: string): Promise<{ list: string; detail: string; notice: string }> {
  const listed = await lib.listLibrary(libraryDeps, actor, {});
  if (!listed.ok) throw new Error(listed.code);
  const r = listed.page.rows.find((x) => x.id === fileId);
  if (!r) throw new Error("não está na lista");
  const page = await lib.getFilePage(libraryDeps, actor, fileId);
  if (!page.ok) throw new Error(page.code);
  const f = page.page.file;
  return { list: scan.scanStatusLabel(r.scanStatus, r.scanResult, r), detail: scan.scanStatusLabel(f.scanStatus, f.scanResult, f), notice: scan.notScannedNotice(f.scanResult, f) };
}

// ── A origem decide-a a base ────────────────────────────────────────────────────────────────────

describe("quem enviou: decidido pela base no envio, imutável", () => {
  it("membro da equipa → false; cliente (ClientUser) → true; desconhecido → true; o valor enviado é ignorado", async () => {
    const client = await clientActor();
    expect((await row(await file({ by: T.ownerUserId }))).uploadedByClient).toBe(false);
    expect((await row(await file({ by: (await member("PRODUCER")).userId }))).uploadedByClient).toBe(false);
    expect((await row(await file({ by: client.userId }))).uploadedByClient).toBe(true);
    expect((await row(await file({ by: null }))).uploadedByClient).toBe(true);
  });

  it("um membro desactivado conta como de fora da equipa (fica bloqueado, o lado seguro)", async () => {
    const m = await member("PRODUCER");
    await owner.query(`UPDATE "Membership" SET "isActive" = false WHERE "userId" = $1`, [m.userId]);
    expect((await row(await file({ by: m.userId }))).uploadedByClient).toBe(true);
  });

  it("depois do envio não muda: a app nem tem o privilégio, e o dono do esquema é recusado pela guarda", async () => {
    const f = await file({ by: (await clientActor()).userId });
    expect(await sqlState(() => inTenant(app, T.orgId, T.ownerUserId, () => app.query(`UPDATE "FileObject" SET "uploadedByClient" = false WHERE id = $1`, [f]))))
      .toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => owner.query(`UPDATE "FileObject" SET "uploadedByClient" = false WHERE id = $1`, [f]))).toBe(SQLSTATE.check);
    expect((await row(f)).uploadedByClient).toBe(true);
  });
});

// ── Os três casos da decisão ────────────────────────────────────────────────────────────────────

describe("1. enviado por um cliente: download bloqueado por omissão", () => {
  it("a equipa (até o OWNER) e o cliente recebem not_released; ACCESS_DENIED com o motivo; nenhum URL", async () => {
    const client = await clientActor();
    const f = await file({ by: client.userId });
    expect(code(await download(ownerActor, f))).toBe("not_released");
    expect(code(await download(await member("ADMIN"), f))).toBe("not_released");
    expect(code(await download(client, f))).toBe("not_released");
    const log = await accessLog(f);
    expect(log.map((e) => [e.action, e.reason])).toEqual([
      ["ACCESS_DENIED", "SCAN_NOT_RELEASED"], ["ACCESS_DENIED", "SCAN_NOT_RELEASED"], ["ACCESS_DENIED", "SCAN_NOT_RELEASED"],
    ]);
    expect(log.some((e) => e.action === "DOWNLOAD")).toBe(false);
  });

  it("a biblioteca diz «Não analisado: bloqueado até um OWNER o libertar», na lista e no detalhe; nunca «Verificado»", async () => {
    const f = await file({ by: (await clientActor()).userId });
    const l = await label(ownerActor, f);
    expect(l.list).toBe("Não analisado: bloqueado até um OWNER o libertar");
    expect(l.detail).toBe(l.list);
    expect(l.notice).toMatch(/^Não analisado pelo antivírus.*download está bloqueado até um OWNER o libertar\.$/);
  });

  it("um CLEAN de um cliente descarrega-se normalmente (a regra é só para os não analisados)", async () => {
    const client = await clientActor();
    const f = await file({ by: client.userId, scanStatus: "CLEAN", result: null });
    expect(code(await download(ownerActor, f))).toBe("ok");
    expect(code(await download(client, f))).toBe("ok");
  });
});

describe("2. enviado pela equipa: download permitido, com aviso «Não analisado»", () => {
  // ADR-025 (20/11) substitui a parte do cliente: só depois de quem partilha confirmar (abaixo).
  it("a equipa descarrega; o cliente só com a partilha confirmada; o rótulo e o aviso dizem «Não analisado»", async () => {
    const f = await file({ by: T.ownerUserId, result: scan.NOT_SCANNED_FILE_RESULT });
    expect(code(await download(ownerActor, f))).toBe("ok");
    expect(code(await download(await clientActor(), f))).toBe("not_confirmed");
    expect((await accessLog(f)).map((e) => e.action)).toEqual(["DOWNLOAD", "ACCESS_DENIED"]);
    const l = await label(ownerActor, f);
    expect(l.list).toBe("Não analisado: maior que 2 GB");
    expect(l.detail).toBe(l.list);
    expect(l.notice).toMatch(/^Não analisado pelo antivírus.*Pode descarregar-se: foi enviado pela equipa\. O cliente só o descarrega depois de alguém da equipa confirmar a partilha\.$/);
    // «O SHA-256 foi verificado» é verdade e fica; nada mais pode sugerir que foi analisado.
    for (const text of [l.list, l.notice]) expect(text.replace("O SHA-256 foi verificado.", "")).not.toMatch(/verificado|limpo|sem ameaças/i);
  });

  it("não há nada a libertar: not_releasable, sem registo", async () => {
    const f = await file({ by: T.ownerUserId });
    expect(code(await release(ownerActor, f))).toBe("not_releasable");
    expect(await audits(f)).toEqual([]);
  });
});

describe("3. libertação pelo OWNER, registada (quem, quando, porquê)", () => {
  it("só o OWNER: ADMIN, PRODUCER e o cliente recebem forbidden, sem mudar nada", async () => {
    const client = await clientActor();
    const f = await file({ by: client.userId });
    for (const actor of [await member("ADMIN"), await member("PRODUCER"), client]) expect(code(await release(actor, f))).toBe("forbidden");
    expect((await row(f)).scanReleasedAt).toBeNull();
    expect(await audits(f)).toEqual([]);
  });

  it("justificação de 10 a 500 caracteres", async () => {
    const f = await file({ by: (await clientActor()).userId });
    expect(code(await release(ownerActor, f, "curta"))).toBe("invalid_reason");
    expect(code(await release(ownerActor, f, "x".repeat(501)))).toBe("invalid_reason");
    expect((await row(f)).scanReleasedAt).toBeNull();
  });

  it("liberta: AuditLog CRITICAL com quem, quando e porquê; SCAN_RELEASED; depois descarrega-se, e continua «Não analisado»", async () => {
    const client = await clientActor();
    const f = await file({ by: client.userId });
    const before = new Date((await owner.query(`SELECT now() AS t`)).rows[0].t);
    expect(code(await release(ownerActor, f, `  ${REASON}  `))).toBe("ok");

    const r = await row(f);
    expect(r).toMatchObject({ scanReleasedById: T.ownerUserId, scanReleaseReason: REASON });
    expect(r.scanReleasedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    const a = await audits(f);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ action: "file.scan.release", severity: "CRITICAL", actorId: T.ownerUserId });
    expect(a[0].after).toMatchObject({ released: "true", reason: REASON, scanResult: ARCHIVE, uploadedByClient: "true" });
    expect(a[0].at.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect((await accessLog(f)).map((e) => [e.action, e.userId])).toEqual([["SCAN_RELEASED", T.ownerUserId]]);

    expect(code(await download(ownerActor, f))).toBe("ok");
    expect(code(await download(client, f))).toBe("ok");
    const l = await label(ownerActor, f);
    expect(l.list).toBe("Não analisado: libertado por um OWNER");
    expect(l.notice).toContain("um OWNER libertou o download");
    const page = await lib.getFilePage(libraryDeps, ownerActor, f);
    if (!page.ok) throw new Error(page.code);
    expect(page.page.file).toMatchObject({ scanReleaseReason: REASON, scanReleasedByName: expect.stringMatching(/^Pessoa owner-/) });
    expect(page.page.history.map((e) => e.action)).toContain("SCAN_RELEASED");
  });

  it("uma vez só: a segunda vez not_releasable, sem segundo registo", async () => {
    const f = await file({ by: (await clientActor()).userId });
    expect(code(await release(ownerActor, f))).toBe("ok");
    expect(code(await release(ownerActor, f, "Outra justificação qualquer, mais longa"))).toBe("not_releasable");
    expect((await audits(f)).map((x) => x.action)).toEqual(["file.scan.release"]);
    expect((await row(f)).scanReleaseReason).toBe(REASON);
  });

  it("um ficheiro eliminado ou um CLEAN não se libertam", async () => {
    const deleted = await file({ by: (await clientActor()).userId });
    await owner.query(`UPDATE "FileObject" SET "deletedAt" = now(), "purgeAt" = now() + interval '30 days' WHERE id = $1`, [deleted]);
    expect(code(await release(ownerActor, deleted))).toBe("not_releasable");
    const clean = await file({ by: (await clientActor()).userId, scanStatus: "CLEAN", result: null });
    expect(code(await release(ownerActor, clean))).toBe("not_releasable");
  });

  it("a base também guarda: só um OWNER activo, só um NOT_SCANNED de cliente, a libertação não muda nem se retira", async () => {
    const f = await file({ by: (await clientActor()).userId });
    const admin = await member("ADMIN");
    const setRelease = (by: string, fileId = f) => () => inTenant(app, T.orgId, by, () => app.query(
      `UPDATE "FileObject" SET "scanReleasedAt" = now(), "scanReleasedById" = $2, "scanReleaseReason" = $3 WHERE id = $1`, [fileId, by, REASON]));
    // Um ADMIN pela app (um caso de uso partido não chega): recusado pela guarda.
    expect(await sqlState(setRelease(admin.userId))).toBe(SQLSTATE.check);
    // Um ficheiro da equipa: recusado pela CHECK.
    expect(await sqlState(setRelease(T.ownerUserId, await file({ by: T.ownerUserId })))).toBe(SQLSTATE.check);
    // Justificação curta: CHECK.
    expect(await sqlState(() => inTenant(app, T.orgId, T.ownerUserId, () => app.query(
      `UPDATE "FileObject" SET "scanReleasedAt" = now(), "scanReleasedById" = $2, "scanReleaseReason" = 'curta' WHERE id = $1`, [f, T.ownerUserId])))).toBe(SQLSTATE.check);
    // O OWNER: passa; o «quando» é o da base, não o enviado.
    await inTenant(app, T.orgId, T.ownerUserId, () => app.query(
      `UPDATE "FileObject" SET "scanReleasedAt" = '2000-01-01', "scanReleasedById" = $2, "scanReleaseReason" = $3 WHERE id = $1`, [f, T.ownerUserId, REASON]));
    expect((await row(f)).scanReleasedAt.getFullYear()).toBeGreaterThan(2000);
    // Depois não muda nem se retira, nem pelo dono do esquema.
    expect(await sqlState(() => owner.query(`UPDATE "FileObject" SET "scanReleaseReason" = 'Outra justificação qualquer' WHERE id = $1`, [f]))).toBe(SQLSTATE.check);
    expect(await sqlState(() => owner.query(`UPDATE "FileObject" SET "scanReleasedAt" = NULL, "scanReleasedById" = NULL, "scanReleaseReason" = NULL WHERE id = $1`, [f]))).toBe(SQLSTATE.check);
    // Um ficheiro novo não nasce libertado.
    const fileId = id();
    expect(await sqlState(() => insert(owner, "FileObject", {
      id: fileId, organizationId: T.orgId, projectId: T.projectId, clientId: T.clientId, bucket, storageKey: `org/${T.orgId}/files/${fileId}`,
      fileName: "x.zip", mimeType: "application/zip", kind: "ARCHIVE", sizeBytes: "1", uploadedById: T.ownerUserId,
      scanReleasedAt: now(), scanReleasedById: T.ownerUserId, scanReleaseReason: REASON,
    }))).toBe(SQLSTATE.check);
  });
});

// ── ADR-025: partilha com o cliente de um não analisado da equipa ───────────────────────────────

describe("ADR-025: partilha de um não analisado da equipa com o cliente", () => {
  const confirm = (actor: Actor, fileId: string, confirmed = true) => lib.confirmClientShare(libraryDeps, actor, fileId, confirmed, request);
  const shareRow = async (fileId: string) => (await owner.query(
    `SELECT "clientShareConfirmedAt", "clientShareConfirmedById" FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];
  const dbError = async (run: () => Promise<unknown>) => {
    try { await run(); return "OK"; } catch (e) { return (e as { constraint?: string }).constraint ?? (e as Error).message; }
  };

  it("por confirmar: a equipa descarrega, o cliente recebe not_confirmed (ACCESS_DENIED SCAN_SHARE_NOT_CONFIRMED), mesmo num entregável já publicado", async () => {
    const client = await clientActor();
    const f = await file({ by: T.ownerUserId });
    expect(code(await download(client, f))).toBe("not_confirmed");
    expect(code(await download(ownerActor, f))).toBe("ok");
    expect((await accessLog(f)).map((e) => [e.action, e.reason])).toEqual([["ACCESS_DENIED", "SCAN_SHARE_NOT_CONFIRMED"], ["DOWNLOAD", null]]);
  });

  it("só quem partilha (deliverable:publish): Fotografia e conteúdo, Financeiro e comercial e o cliente recebem forbidden; sem a caixa marcada, nada muda", async () => {
    const f = await file({ by: T.ownerUserId });
    for (const actor of [await member("CONTENT_MANAGER"), await member("FINANCE_MANAGER"), await clientActor()]) expect(code(await confirm(actor, f))).toBe("forbidden");
    expect(code(await confirm(ownerActor, f, false))).toBe("confirmation_required");
    expect((await shareRow(f)).clientShareConfirmedAt).toBeNull();
    expect(await audits(f)).toEqual([]);
  });

  it("confirma (PRODUCER): AuditLog WARNING com quem e quando; SCAN_SHARE_CONFIRMED; o cliente descarrega; uma vez só", async () => {
    const producer = await member("PRODUCER");
    const client = await clientActor();
    const f = await file({ by: T.ownerUserId, result: scan.NOT_SCANNED_FILE_RESULT });
    const before = new Date((await owner.query(`SELECT now() AS t`)).rows[0].t);
    expect(code(await confirm(producer, f))).toBe("ok");

    const r = await shareRow(f);
    expect(r.clientShareConfirmedById).toBe(producer.userId);
    expect(r.clientShareConfirmedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    const a = await audits(f);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ action: "file.scan.share_confirm", severity: "WARNING", actorId: producer.userId });
    expect(a[0].after).toMatchObject({ shareConfirmed: "true", clientId: T.clientId });
    expect(a[0].at.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect((await accessLog(f)).map((e) => [e.action, e.userId])).toEqual([["SCAN_SHARE_CONFIRMED", producer.userId]]);

    expect(code(await download(client, f))).toBe("ok");
    expect(code(await confirm(ownerActor, f))).toBe("not_confirmable");
    expect((await audits(f)).map((x) => x.action)).toEqual(["file.scan.share_confirm"]);

    const page = await lib.getFilePage(libraryDeps, ownerActor, f);
    if (!page.ok) throw new Error(page.code);
    expect(page.page.file.clientShareConfirmedByName).toBe("Pessoa producer");
    expect(scan.notScannedNotice(page.page.file.scanResult, page.page.file)).toContain("A partilha com o cliente foi confirmada.");
    expect(page.page.history.map((e) => e.action)).toContain("SCAN_SHARE_CONFIRMED");
  });

  it("não se confirma: um não analisado de um cliente (ADR-024), um CLEAN, um eliminado", async () => {
    expect(code(await confirm(ownerActor, await file({ by: (await clientActor()).userId })))).toBe("not_confirmable");
    expect(code(await confirm(ownerActor, await file({ by: T.ownerUserId, scanStatus: "CLEAN", result: null })))).toBe("not_confirmable");
    const deleted = await file({ by: T.ownerUserId });
    await owner.query(`UPDATE "FileObject" SET "deletedAt" = now(), "purgeAt" = now() + interval '30 days' WHERE id = $1`, [deleted]);
    expect(code(await confirm(ownerActor, deleted))).toBe("not_confirmable");
  });

  it("entregáveis: publicar com um não analisado da equipa por confirmar é recusado; depois da confirmação, publica-se", async () => {
    const f = await file({ by: T.ownerUserId, deliverable: "DRAFT" });
    const d = deliverables.get(f)!;
    const publish = () => inTenant(app, T.orgId, T.ownerUserId, () => app.query(`UPDATE "Deliverable" SET status = 'PUBLISHED', "publishedAt" = now() WHERE id = $1`, [d]));
    expect(await dbError(publish)).toBe("file_share_not_confirmed");
    expect(code(await confirm(ownerActor, f))).toBe("ok");
    expect(await dbError(publish)).toBe("OK");
  });

  it("entregáveis: associar a um entregável publicado um não analisado da equipa por confirmar é recusado", async () => {
    const published = await file({ by: T.ownerUserId, scanStatus: "CLEAN", result: null });
    const d = deliverables.get(published)!;
    const f = await file({ by: T.ownerUserId, deliverable: "none" });
    await owner.query(`UPDATE "FileObject" SET "projectId" = (SELECT "projectId" FROM "Deliverable" WHERE id = $2) WHERE id = $1`, [f, d]);
    const attach = () => inTenant(app, T.orgId, T.ownerUserId, () => app.query(`UPDATE "FileObject" SET "deliverableId" = $2 WHERE id = $1`, [f, d]));
    expect(await dbError(attach)).toBe("file_share_not_confirmed");
    expect(code(await confirm(ownerActor, f))).toBe("ok");
    expect(await dbError(attach)).toBe("OK");
  });

  it("a base também guarda: só um membro activo; o «quando» é o da base; não muda nem se retira; não nasce confirmado; nunca num ficheiro de cliente", async () => {
    const f = await file({ by: T.ownerUserId });
    const setBy = (by: string, fileId = f) => () => inTenant(app, T.orgId, T.ownerUserId, () => app.query(
      `UPDATE "FileObject" SET "clientShareConfirmedAt" = '2000-01-01', "clientShareConfirmedById" = $2 WHERE id = $1`, [fileId, by]));
    const inactive = await member("PRODUCER");
    await owner.query(`UPDATE "Membership" SET "isActive" = false WHERE "userId" = $1`, [inactive.userId]);
    expect(await dbError(setBy(inactive.userId))).toBe("file_object_share_member");
    expect(await dbError(setBy((await clientActor()).userId))).toBe("file_object_share_member");
    expect(await dbError(setBy(T.ownerUserId, await file({ by: (await clientActor()).userId })))).toBe("file_object_share_confirm");
    expect(await dbError(setBy(T.ownerUserId))).toBe("OK");
    expect((await shareRow(f)).clientShareConfirmedAt.getFullYear()).toBeGreaterThan(2000);
    expect(await sqlState(() => owner.query(`UPDATE "FileObject" SET "clientShareConfirmedAt" = NULL, "clientShareConfirmedById" = NULL WHERE id = $1`, [f]))).toBe(SQLSTATE.check);
    const fileId = id();
    expect(await dbError(() => insert(owner, "FileObject", {
      id: fileId, organizationId: T.orgId, projectId: T.projectId, clientId: T.clientId, bucket, storageKey: `org/${T.orgId}/files/${fileId}`,
      fileName: "x.zip", mimeType: "application/zip", kind: "ARCHIVE", sizeBytes: "1", uploadedById: T.ownerUserId,
      clientShareConfirmedAt: now(), clientShareConfirmedById: T.ownerUserId,
    }))).toBe("file_object_share_insert");
  });
});
