// Produção, Fase 6 (ADR-035), contra a base pelo papel da aplicação: a folha de produção, a sessão de fotografia e a
// captação de vídeo passo a passo, a fila de edição com versões e comentários, as requisições de equipamento, o
// orçamento de produção e o registo de horas. Depois, as recusas da própria base (guardas da migração 013), mesmo
// para quem passasse à frente dos casos de uso.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ProductionDeps } from "@/application/panels/production";
import type { WorkDeps } from "@/application/panels/work";
import type { Actor } from "@/domain/identity/authorization";
import { SQLSTATE, connect, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let deps: ProductionDeps;
let workDeps: WorkDeps;
let uc: typeof import("@/application/panels/production");
let work: typeof import("@/application/panels/work");
const now = () => new Date().toISOString();
const REQ = { ip: "127.0.0.1", userAgent: "vitest" };
type Who = "owner" | "admin" | "finance" | "producer" | "photographer" | "videographer" | "editor" | "content" | "staff";
const A = {} as Record<Who, Actor>;
let camera: string;
let lens: string;

async function member(role: Actor["role"], isActive = true): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: T.orgId, userId, role, isActive, updatedAt: now() });
  return { userId, organizationId: T.orgId, role, grants: [] };
}

/** Ficheiro do projecto já enviado (concluído, com soma de verificação), por `uploadedBy`. */
async function file(uploadedBy: string, over: { projectId?: string; completed?: boolean; name?: string } = {}): Promise<string> {
  const fileId = id();
  await insert(owner, "FileObject", {
    id: fileId, organizationId: T.orgId, projectId: over.projectId ?? T.projectId, clientId: T.clientId, bucket: "b", storageKey: `org/${T.orgId}/files/${fileId}`,
    fileName: over.name ?? `f-${fileId.slice(0, 6)}.jpg`, mimeType: "image/jpeg", kind: "PHOTO", sizeBytes: "1024", uploadedById: uploadedBy,
  });
  if (over.completed !== false) {
    await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $3, "checksumSha256" = $2, "completedAt" = now() WHERE id = $1`, [fileId, "b".repeat(64), "9e107d9d372bb6826bd81d3542a419d6"]);
  }
  return fileId;
}

/** «AAAA-MM-DDTHH:MM» em Luanda, daqui a `days` dias às `hour`. */
function local(days: number, hour: number): string {
  const d = new Date(Date.now() + days * 86_400_000 + 3_600_000);
  return `${d.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00`;
}

async function newShoot(kind: "PHOTO" | "VIDEO", over: Partial<Parameters<typeof uc.createShoot>[2]> = {}): Promise<string> {
  const r = await uc.createShoot(deps, A.producer, {
    projectId: T.projectId, kind, title: `${kind === "PHOTO" ? "Fotos" : "Vídeo"} ${id().slice(0, 5)}`, briefing: "Luz natural", location: "Ilha de Luanda",
    startsAt: local(3, 9), endsAt: local(3, 13), shotList: "Plano geral\nRetrato", checklist: "Baterias\nCartões",
    crew: [kind === "PHOTO" ? A.photographer.userId : A.videographer.userId], equipment: [], ...over,
  }, REQ);
  if (!r.ok) throw new Error(`createShoot: ${JSON.stringify(r)}`);
  return r.id;
}

const asUser = (userId: string | null, sql: string, params: unknown[] = []) => sqlState(() => inTenant(app, T.orgId, userId, () => app.query(sql, params)));

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `pr-${id().slice(0, 6)}`);
  A.owner = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  A.admin = await member("ADMIN");
  A.finance = await member("FINANCE_MANAGER");
  A.producer = await member("PRODUCER");
  A.photographer = await member("CONTENT_MANAGER");
  A.videographer = await member("PRODUCER");
  A.editor = await member("PRODUCER");
  A.content = await member("CONTENT_MANAGER");
  A.staff = await member("CONTENT_MANAGER");
  camera = id();
  lens = id();
  await insert(owner, "Resource", { id: camera, organizationId: T.orgId, type: "EQUIPMENT", name: "Câmara A" });
  await insert(owner, "Resource", { id: lens, organizationId: T.orgId, type: "EQUIPMENT", name: "Objectiva 50 mm" });
  uc = await import("@/application/panels/production");
  work = await import("@/application/panels/work");
  const { PrismaProductionStore } = await import("@/infra/panels/production-store");
  const { PrismaWorkStore } = await import("@/infra/panels/work-store");
  const limiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };
  deps = { store: new PrismaProductionStore(), limiter, clock: { now: () => new Date() } };
  workDeps = { store: new PrismaWorkStore(), limiter, clock: { now: () => new Date() } };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
});

describe("folha de produção", () => {
  it("o produtor cria a sessão com equipa e equipamento; auditoria, feed e aviso à equipa", async () => {
    const shootId = await newShoot("PHOTO", { equipment: [camera] });
    const audit = (await owner.query(`SELECT action, "actorId" FROM "AuditLog" WHERE "entityId" = $1`, [shootId])).rows;
    expect(audit).toEqual([{ action: "shoot.create", actorId: A.producer.userId }]);
    expect((await owner.query(`SELECT kind FROM "TeamActivity" WHERE "entityId" = $1`, [shootId])).rows).toEqual([{ kind: "SHOOT_CREATED" }]);
    const inbox = (await owner.query(`SELECT "recipientId", kind FROM "TeamNotification" WHERE "entityId" = $1`, [shootId])).rows;
    expect(inbox).toEqual([{ recipientId: A.photographer.userId, kind: "SHOOT_ASSIGNED" }]);

    // O fotógrafo vê-a (é da equipa); outro membro da Fotografia e conteúdo, fora da equipa, não. A Produção e
    // vídeo (ex-videógrafo incluído, ADR-040) vê todas.
    expect((await uc.loadShoots(deps, A.photographer))!.map((s) => s.id)).toContain(shootId);
    expect((await uc.loadShoots(deps, A.staff))!.map((s) => s.id)).not.toContain(shootId);
    expect((await uc.loadShoots(deps, A.videographer))!.map((s) => s.id)).toContain(shootId);
    const seen = (await uc.loadShoots(deps, A.photographer))!.find((s) => s.id === shootId)!;
    expect(seen).toMatchObject({ status: "SCHEDULED", equipment: [{ id: camera, name: "Câmara A" }], shotList: [{ text: "Plano geral", done: false }, { text: "Retrato", done: false }] });
  });

  it("equipamento ocupado no mesmo período: a sessão não se cria (nada fica a meio)", async () => {
    const t0 = local(10, 9);
    const t1 = local(10, 12);
    await newShoot("VIDEO", { equipment: [lens], startsAt: t0, endsAt: t1 });
    const before = (await owner.query(`SELECT count(*)::int AS n FROM "Shoot" WHERE "organizationId" = $1`, [T.orgId])).rows[0].n;
    const r = await uc.createShoot(deps, A.producer, {
      projectId: T.projectId, kind: "PHOTO", title: "Choque", briefing: "", location: "", startsAt: local(10, 11), endsAt: local(10, 14),
      shotList: "", checklist: "", crew: [], equipment: [lens],
    }, REQ);
    expect(r).toEqual({ ok: false, code: "busy" });
    expect((await owner.query(`SELECT count(*)::int AS n FROM "Shoot" WHERE "organizationId" = $1`, [T.orgId])).rows[0].n).toBe(before);
  });

  it("o fotógrafo não cria folhas de produção", async () => {
    const r = await uc.createShoot(deps, A.photographer, {
      projectId: T.projectId, kind: "PHOTO", title: "Minha", briefing: "", location: "", startsAt: local(2, 9), endsAt: local(2, 10), shotList: "", checklist: "", crew: [], equipment: [],
    }, REQ);
    expect(r).toEqual({ ok: false, code: "forbidden" });
  });
});

describe("sessão de fotografia: Agendada → Captada → Seleccionada → Retocada → Entregue", () => {
  it("o fotógrafo avança, marca a shot list, liga ficheiros, escolhe a favorita e envia para retoque", async () => {
    const shootId = await newShoot("PHOTO");
    expect(await uc.toggleShootItem(deps, A.photographer, shootId, "shotList", "1", true)).toEqual({ ok: true });
    expect(await uc.advanceShoot(deps, A.photographer, shootId, "CAPTURED", REQ)).toEqual({ ok: true, status: "CAPTURED" });

    // Seleccionada sem favorita: a aplicação explica e a base também recusa.
    const blocked = await uc.advanceShoot(deps, A.photographer, shootId, "SELECTED", REQ);
    expect(blocked).toMatchObject({ ok: false, code: "invalid" });
    expect(await asUser(A.photographer.userId, `UPDATE "Shoot" SET status = 'SELECTED' WHERE id = $1`, [shootId])).toBe(SQLSTATE.check);

    const mine = await file(A.photographer.userId);
    const someoneElses = await file(A.videographer.userId);
    expect(await uc.attachShootFile(deps, A.photographer, shootId, someoneElses)).toMatchObject({ ok: false, code: "invalid" });
    expect(await uc.attachShootFile(deps, A.photographer, shootId, mine)).toEqual({ ok: true });
    expect(await uc.setShootFavorite(deps, A.photographer, shootId, mine, true)).toEqual({ ok: true });
    expect(await uc.advanceShoot(deps, A.photographer, shootId, "SELECTED", REQ)).toEqual({ ok: true, status: "SELECTED" });

    // Saltar passos não: de Seleccionada só se vai a Retocada.
    expect(await uc.advanceShoot(deps, A.photographer, shootId, "DELIVERED", REQ)).toEqual({ ok: false, code: "conflict" });
    expect(await asUser(A.photographer.userId, `UPDATE "Shoot" SET status = 'DELIVERED' WHERE id = $1`, [shootId])).toBe(SQLSTATE.check);

    const sent = await uc.sendShootToEdit(deps, A.photographer, shootId, { editorId: A.editor.userId, format: "Galeria web", due: "" }, REQ);
    expect(sent.ok).toBe(true);
    // Uma vez só.
    expect(await uc.sendShootToEdit(deps, A.photographer, shootId, { editorId: "", format: "Galeria web", due: "" }, REQ)).toEqual({ ok: false, code: "conflict" });
    const queue = await uc.loadEditQueue(deps, A.editor);
    const job = queue!.find((j) => sent.ok && j.id === sent.id)!;
    expect(job).toMatchObject({ status: "NOT_STARTED", shoot: { id: shootId, kind: "PHOTO" }, received: [{ fileId: mine, favorite: true, backedUp: true }] });
    expect((await owner.query(`SELECT kind FROM "TeamNotification" WHERE "recipientId" = $1 AND "entityId" = $2`, [A.editor.userId, job.id])).rows).toEqual([{ kind: "EDIT_ASSIGNED" }]);

    expect(await uc.advanceShoot(deps, A.photographer, shootId, "RETOUCHED", REQ)).toEqual({ ok: true, status: "RETOUCHED" });
    expect(await uc.advanceShoot(deps, A.photographer, shootId, "DELIVERED", REQ)).toEqual({ ok: true, status: "DELIVERED" });
  });

  it("quem não é da equipa não mexe nem sabe que existe; só o produtor cancela", async () => {
    const shootId = await newShoot("PHOTO");
    const other = await member("CONTENT_MANAGER");
    expect(await uc.advanceShoot(deps, other, shootId, "CAPTURED", REQ)).toEqual({ ok: false, code: "not_found" });
    expect(await uc.advanceShoot(deps, A.photographer, shootId, "CANCELLED", REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await uc.advanceShoot(deps, A.producer, shootId, "CANCELLED", REQ)).toEqual({ ok: true, status: "CANCELLED" });
    expect((await owner.query(`SELECT action, severity FROM "AuditLog" WHERE "entityId" = $1 AND action = 'shoot.cancel'`, [shootId])).rows).toEqual([{ action: "shoot.cancel", severity: "WARNING" }]);
    // Cancelada não muda.
    expect(await asUser(A.producer.userId, `UPDATE "Shoot" SET title = 'outra' WHERE id = $1`, [shootId])).toBe(SQLSTATE.check);
  });

  it("um problema no local avisa os produtores e os titulares; a nota fica, sem se apagar", async () => {
    const shootId = await newShoot("PHOTO");
    const r = await uc.addProductionNote(deps, A.photographer, shootId, { kind: "PROBLEM", text: "Chuva forte, mudámos para o estúdio" });
    expect(r).toEqual({ ok: true, notified: 4 }); // o titular e os três da Produção e vídeo (ADR-040)
    const noteId = (await owner.query(`SELECT id FROM "ProductionNote" WHERE "shootId" = $1`, [shootId])).rows[0].id;
    const to = (await owner.query(`SELECT "recipientId" FROM "TeamNotification" WHERE "entityId" = $1 ORDER BY "recipientId"`, [noteId])).rows.map((x) => x.recipientId);
    expect(to.sort()).toEqual([A.owner.userId, A.producer.userId, A.videographer.userId, A.editor.userId].sort());
    // O feed não leva o texto da nota.
    expect((await owner.query(`SELECT summary FROM "TeamActivity" WHERE "entityId" = $1 AND kind = 'PRODUCTION_NOTE'`, [shootId])).rows[0].summary).not.toContain("Chuva");
    expect(await asUser(A.photographer.userId, `UPDATE "ProductionNote" SET text = 'x' WHERE id = $1`, [noteId])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(A.photographer.userId, `DELETE FROM "ProductionNote" WHERE id = $1`, [noteId])).toBe(SQLSTATE.insufficientPrivilege);
  });
});

describe("captação de vídeo: Agendado → Captado → Backup → Enviado para edição", () => {
  it("o backup exige um ficheiro no armazenamento; enviar para edição cria a edição e muda o estado de uma vez", async () => {
    const shootId = await newShoot("VIDEO");
    expect(await uc.advanceShoot(deps, A.videographer, shootId, "CAPTURED", REQ)).toEqual({ ok: true, status: "CAPTURED" });
    expect(await uc.advanceShoot(deps, A.videographer, shootId, "BACKED_UP", REQ)).toMatchObject({ ok: false, code: "invalid" });
    const pending = await file(A.videographer.userId, { completed: false });
    expect(await uc.attachShootFile(deps, A.videographer, shootId, pending)).toMatchObject({ ok: false, code: "invalid" });
    expect(await uc.attachShootFile(deps, A.videographer, shootId, await file(A.videographer.userId))).toEqual({ ok: true });
    expect(await uc.advanceShoot(deps, A.videographer, shootId, "BACKED_UP", REQ)).toEqual({ ok: true, status: "BACKED_UP" });
    // Ao estado do outro tipo não.
    expect(await asUser(A.videographer.userId, `UPDATE "Shoot" SET status = 'SELECTED' WHERE id = $1`, [shootId])).toBe(SQLSTATE.check);

    const r = await uc.sendShootToEdit(deps, A.videographer, shootId, { editorId: "", format: "Reels 9:16", due: "" }, REQ);
    expect(r.ok).toBe(true);
    expect((await owner.query(`SELECT status FROM "Shoot" WHERE id = $1`, [shootId])).rows[0].status).toBe("SENT_TO_EDIT");
    // Sem editor, o aviso vai para os outros da Produção e vídeo (quem enviou não se avisa a si mesmo).
    const jobId = r.ok ? r.id : "";
    expect((await owner.query(`SELECT "recipientId" FROM "TeamNotification" WHERE "entityId" = $1`, [jobId])).rows.map((x) => x.recipientId).sort())
      .toEqual([A.producer.userId, A.editor.userId].sort());
  });
});

describe("fila de edição", () => {
  it("o editor faz V1 e V2, recebe comentários por timecode, resolve-os, a edição é aprovada e vai para o conteúdo", async () => {
    const created = await uc.createEditJob(deps, A.producer, { projectId: T.projectId, title: "Spot 30 s", format: "16:9", priority: "HIGH", due: "", editorId: A.editor.userId }, REQ);
    expect(created.ok).toBe(true);
    const jobId = created.ok ? created.id : "";
    expect((await owner.query(`SELECT action FROM "AuditLog" WHERE "entityId" = $1`, [jobId])).rows).toEqual([{ action: "edit_job.create" }]);

    expect(await uc.advanceEdit(deps, A.editor, jobId, "EDITING")).toEqual({ ok: true, status: "EDITING" });
    expect(await uc.addEditVersion(deps, A.editor, jobId, { fileId: await file(A.editor.userId), note: "Primeiro corte" })).toEqual({ ok: true, number: 1 });
    expect(await uc.addEditVersion(deps, A.editor, jobId, { fileId: await file(A.editor.userId), note: "" })).toEqual({ ok: true, number: 2 });
    // A base dá o número, por muito que se peça outro.
    expect((await owner.query(`SELECT number FROM "EditVersion" WHERE "editJobId" = $1 ORDER BY number`, [jobId])).rows.map((x) => x.number)).toEqual([1, 2]);

    const v2 = (await owner.query(`SELECT id FROM "EditVersion" WHERE "editJobId" = $1 AND number = 2`, [jobId])).rows[0].id;
    expect(await uc.commentVersion(deps, A.producer, v2, { timecode: "00:12", text: "Cortar 2 s ao início" })).toEqual({ ok: true });
    expect(await uc.commentVersion(deps, A.producer, v2, { timecode: "abc", text: "x" })).toMatchObject({ ok: false, code: "invalid" });
    const commentId = (await owner.query(`SELECT id, "timecodeMs" FROM "ReviewComment" WHERE "versionId" = $1`, [v2])).rows[0];
    expect(commentId.timecodeMs).toBe(12_000);
    expect(await uc.resolveComment(deps, A.editor, commentId.id)).toEqual({ ok: true });
    expect(await uc.resolveComment(deps, A.editor, commentId.id)).toEqual({ ok: false, code: "conflict" });
    const resolved = (await owner.query(`SELECT "resolvedById" FROM "ReviewComment" WHERE id = $1`, [commentId.id])).rows[0];
    expect(resolved.resolvedById).toBe(A.editor.userId);
    expect(await asUser(A.editor.userId, `UPDATE "ReviewComment" SET text = 'outro' WHERE id = $1`, [commentId.id])).toBe(SQLSTATE.check);

    // Os passos: não se salta da edição para aprovada.
    expect(await uc.advanceEdit(deps, A.editor, jobId, "APPROVED")).toEqual({ ok: false, code: "conflict" });
    expect(await asUser(A.editor.userId, `UPDATE "EditJob" SET status = 'APPROVED' WHERE id = $1`, [jobId])).toBe(SQLSTATE.check);
    for (const to of ["INTERNAL_REVIEW", "CLIENT_REVIEW", "APPROVED"]) expect((await uc.advanceEdit(deps, A.editor, jobId, to)).ok).toBe(true);
    expect((await owner.query(`SELECT "approvedAt" FROM "EditJob" WHERE id = $1`, [jobId])).rows[0].approvedAt).not.toBeNull();
    // Fechada: sem versões novas.
    expect(await uc.addEditVersion(deps, A.editor, jobId, { fileId: await file(A.editor.userId), note: "" })).toEqual({ ok: false, code: "conflict" });

    // Vai a todos os activos da Fotografia e conteúdo (ADR-040: o ex-fotógrafo e o ex-colaborador incluídos).
    const contentTeam = (await owner.query(`SELECT "userId" FROM "Membership" WHERE "organizationId" = $1 AND role = 'CONTENT_MANAGER' AND "isActive"`, [T.orgId])).rows.map((x) => x.userId as string).sort();
    expect(contentTeam).toEqual(expect.arrayContaining([A.content.userId, A.photographer.userId, A.staff.userId]));
    expect(await uc.sendApprovedToContent(deps, A.editor, jobId)).toEqual({ ok: true, notified: contentTeam.length });
    expect(await uc.sendApprovedToContent(deps, A.editor, jobId)).toEqual({ ok: false, code: "conflict" });
    expect((await owner.query(`SELECT "recipientId", kind FROM "TeamNotification" WHERE "entityId" = $1 AND kind = 'READY_FOR_CONTENT' ORDER BY "recipientId"`, [jobId])).rows.map((x) => x.recipientId).sort())
      .toEqual(contentTeam);
  });

  it("aprovar sem versão: a base recusa; a Fotografia e conteúdo não toca na edição, a Produção e vídeo toda sim", async () => {
    const created = await uc.createEditJob(deps, A.producer, { projectId: T.projectId, title: "Sem versão", format: "1:1", priority: "NORMAL", due: "", editorId: A.editor.userId }, REQ);
    const jobId = created.ok ? created.id : "";
    for (const to of ["EDITING", "INTERNAL_REVIEW", "CLIENT_REVIEW"]) await uc.advanceEdit(deps, A.editor, jobId, to);
    expect(await uc.advanceEdit(deps, A.editor, jobId, "APPROVED")).toMatchObject({ ok: false, code: "invalid" });
    expect(await asUser(A.editor.userId, `UPDATE "EditJob" SET status = 'APPROVED' WHERE id = $1`, [jobId])).toBe(SQLSTATE.check);
    expect((await uc.advanceEdit(deps, A.staff, jobId, "EDITING")).ok).toBe(false);
    // ADR-040: o ex-editor é Produção e vídeo, com edit:update em toda a organização.
    const other = await member("PRODUCER");
    expect(await uc.advanceEdit(deps, other, jobId, "EDITING")).toEqual({ ok: true, status: "EDITING" });
    expect(await asUser(A.editor.userId, `DELETE FROM "EditJob" WHERE id = $1`, [jobId])).toBe(SQLSTATE.insufficientPrivilege);
  });
});

describe("requisições de equipamento", () => {
  it("o fotógrafo pede; o administrador é avisado e aprova; o equipamento fica reservado na sessão", async () => {
    const shootId = await newShoot("PHOTO", { startsAt: local(20, 9), endsAt: local(20, 12) });
    const r = await uc.requestEquipment(deps, A.photographer, { description: "Câmara A para a sessão", resourceId: camera, shootId, from: local(20, 9), until: local(20, 12) });
    expect(r).toEqual({ ok: true, notified: 1 });
    const reqId = (await owner.query(`SELECT id FROM "EquipmentRequest" WHERE "shootId" = $1`, [shootId])).rows[0].id;
    expect((await owner.query(`SELECT "recipientId" FROM "TeamNotification" WHERE "entityId" = $1`, [reqId])).rows).toEqual([{ recipientId: A.admin.userId }]);

    // Quem pede não decide; o fotógrafo não tem `resource:manage`.
    expect(await uc.decideEquipmentRequest(deps, A.photographer, reqId, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await asUser(A.photographer.userId, `UPDATE "EquipmentRequest" SET status = 'APPROVED', "decidedById" = $2 WHERE id = $1`, [reqId, A.photographer.userId])).toBe(SQLSTATE.insufficientPrivilege);
    // Recusar sem motivo não.
    expect(await uc.decideEquipmentRequest(deps, A.admin, reqId, { decision: "reject", note: "" }, REQ)).toMatchObject({ ok: false, code: "invalid" });

    expect(await uc.decideEquipmentRequest(deps, A.admin, reqId, { decision: "approve", note: "" }, REQ)).toEqual({ ok: true, decision: "approve" });
    expect((await owner.query(`SELECT "resourceId" FROM "ShootEquipment" WHERE "shootId" = $1`, [shootId])).rows).toEqual([{ resourceId: camera }]);
    expect((await owner.query(`SELECT action FROM "AuditLog" WHERE "entityId" = $1`, [reqId])).rows).toEqual([{ action: "equipment_request.decide" }]);
    expect((await owner.query(`SELECT kind FROM "TeamNotification" WHERE "recipientId" = $1 AND "entityId" = $2`, [A.photographer.userId, reqId])).rows).toEqual([{ kind: "EQUIPMENT_DECIDED" }]);
    expect(await uc.decideEquipmentRequest(deps, A.admin, reqId, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "conflict" });
  });

  it("o administrador não decide os próprios pedidos; equipamento já ocupado não se aprova", async () => {
    const own = await uc.requestEquipment(deps, A.admin, { description: "Para mim", resourceId: lens, shootId: "", from: local(25, 9), until: local(25, 10) });
    expect(own.ok).toBe(true);
    const ownId = (await owner.query(`SELECT id FROM "EquipmentRequest" WHERE "requesterId" = $1`, [A.admin.userId])).rows[0].id;
    expect(await uc.decideEquipmentRequest(deps, A.admin, ownId, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "own" });

    const a = await newShoot("PHOTO", { startsAt: local(30, 9), endsAt: local(30, 12), equipment: [lens] });
    const b = await newShoot("PHOTO", { startsAt: local(30, 10), endsAt: local(30, 11) });
    expect(a).toBeTruthy();
    await uc.requestEquipment(deps, A.photographer, { description: "Objectiva", resourceId: lens, shootId: b, from: local(30, 10), until: local(30, 11) });
    const reqId = (await owner.query(`SELECT id FROM "EquipmentRequest" WHERE "shootId" = $1`, [b])).rows[0].id;
    expect(await uc.decideEquipmentRequest(deps, A.admin, reqId, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "busy" });
    expect((await owner.query(`SELECT status FROM "EquipmentRequest" WHERE id = $1`, [reqId])).rows[0].status).toBe("PENDING");
  });

  it("o inventário do administrador mostra também as reservas das sessões", async () => {
    const shootId = await newShoot("VIDEO", { startsAt: local(5, 9), endsAt: local(5, 11), equipment: [lens] });
    const { PrismaAdminStore } = await import("@/infra/panels/admin-store");
    const { loadEquipment } = await import("@/application/panels/admin-panel");
    const adminDeps = { store: new PrismaAdminStore(), limiter: deps.limiter, clock: deps.clock };
    const items = await loadEquipment(adminDeps, A.admin);
    const title = (await owner.query(`SELECT title FROM "Shoot" WHERE id = $1`, [shootId])).rows[0].title;
    expect(items!.find((i) => i.id === lens)!.upcoming.map((p) => p.booking)).toContain(`Sessão: ${title}`);
  });

  it("uma reserva de cliente também ocupa o equipamento (também ao mudar as horas)", async () => {
    const bookingId = id();
    await insert(owner, "Booking", { id: bookingId, organizationId: T.orgId, clientId: T.clientId, reference: `VD-${bookingId.slice(0, 6)}`, scheduledStart: new Date(Date.now() + 40 * 86_400_000).toISOString(), scheduledEnd: new Date(Date.now() + 40 * 86_400_000 + 7_200_000).toISOString(), updatedAt: now() });
    const start = new Date(Date.now() + 40 * 86_400_000);
    await insert(owner, "BookingResource", { organizationId: T.orgId, bookingId, resourceId: camera, periodStart: start.toISOString(), periodEnd: new Date(start.getTime() + 7_200_000).toISOString() });
    const shootId = await newShoot("PHOTO", { startsAt: local(45, 9), endsAt: local(45, 10), equipment: [camera] });
    expect(await asUser(A.producer.userId, `UPDATE "Shoot" SET "startsAt" = $2, "endsAt" = $3 WHERE id = $1`,
      [shootId, start.toISOString(), new Date(start.getTime() + 3_600_000).toISOString()])).toBe(SQLSTATE.exclusion);
  });
});

describe("orçamento de produção (production:budget)", () => {
  it("o titular define-o (auditado); o produtor vê orçamento e gasto aprovado; o administrador e o produtor não o definem", async () => {
    expect(await uc.setProductionBudget(deps, A.producer, T.projectId, "500 000", REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await uc.setProductionBudget(deps, A.admin, T.projectId, "500 000", REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await uc.setProductionBudget(deps, A.owner, T.projectId, "500 000", REQ)).toEqual({ ok: true });
    expect((await owner.query(`SELECT "productionBudgetMinor"::text AS b FROM "Project" WHERE id = $1`, [T.projectId])).rows[0].b).toBe("50000000");
    expect((await owner.query(`SELECT action, before, after FROM "AuditLog" WHERE action = 'project.production_budget' AND "entityId" = $1`, [T.projectId])).rows)
      .toEqual([{ action: "project.production_budget", before: { productionBudgetMinor: "", currency: "AOA" }, after: { productionBudgetMinor: "50000000", currency: "AOA" } }]);

    // Uma despesa aprovada do projecto conta como gasto; uma por decidir não.
    for (const status of ["APPROVED", "SUBMITTED"] as const) {
      const e = id();
      await inTenant(app, T.orgId, A.photographer.userId, () => insert(app, "Expense", {
        id: e, organizationId: T.orgId, submittedById: A.photographer.userId, category: "TRANSPORT", description: "Táxi", amountMinor: "1500000", spentOn: "2026-11-20", projectId: T.projectId,
      }));
      if (status === "APPROVED") await inTenant(app, T.orgId, A.finance.userId, () => app.query(`UPDATE "Expense" SET status = 'APPROVED', "decidedById" = $2, "decidedAt" = now() WHERE id = $1`, [e, A.finance.userId]));
    }
    const producer = await uc.loadProductionProjects(deps, A.producer);
    expect(producer.canSeeBudget).toBe(true);
    expect(producer.projects!.find((p) => p.id === T.projectId)!.budget).toEqual({ currency: "AOA", budgetMinor: 50_000_000n, spentMinor: 1_500_000n });
    // O administrador não vê a produção com valores (D2): nem tem a vista.
    const admin = await uc.loadProductionProjects(deps, A.admin);
    expect(admin.canSeeBudget).toBe(false);
    for (const p of admin.projects ?? []) expect(p.budget).toBeNull();

    expect(await uc.setProductionBudget(deps, A.finance, T.projectId, "", REQ)).toEqual({ ok: true });
    expect((await owner.query(`SELECT "productionBudgetMinor" FROM "Project" WHERE id = $1`, [T.projectId])).rows[0].productionBudgetMinor).toBeNull();
    expect(await sqlState(() => owner.query(`UPDATE "Project" SET "productionBudgetMinor" = -1 WHERE id = $1`, [T.projectId]))).toBe(SQLSTATE.check);
  });
});

describe("registo de horas", () => {
  it("o colaborador regista as suas horas (feed com a duração); passar das 24 h num dia é recusado", async () => {
    const today = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
    expect(await work.logTime(workDeps, A.staff, { day: today, duration: "1h30", description: "Montagem do cenário" })).toEqual({ ok: true, minutes: 90 });
    const panel = await work.loadMemberPanel(workDeps, A.staff, { kind: "own", role: "CONTENT_MANAGER", showFinance: false });
    expect(panel.time).toMatchObject({ weekMinutes: 90, entries: [{ minutes: 90, description: "Montagem do cenário" }] });
    expect(panel.can.logTime).toBe(true);
    expect((await owner.query(`SELECT summary FROM "TeamActivity" WHERE "actorId" = $1 AND kind = 'TIME_LOGGED'`, [A.staff.userId])).rows[0].summary).toContain("1 h 30 min");

    expect(await work.logTime(workDeps, A.staff, { day: today, duration: "23h", description: "" })).toEqual({ ok: false, code: "invalid", message: "Esse dia já passa das 24 horas registadas." });
    // Em nome de outro, a base recusa.
    expect(await asUser(A.staff.userId, `INSERT INTO "TimeEntry" (id, "organizationId", "userId", "workedOn", minutes, "updatedAt") VALUES ($1, $2, $3, $4, 10, now())`,
      [id(), T.orgId, A.editor.userId, today])).toBe(SQLSTATE.insufficientPrivilege);
  });
});

describe("recusas da base", () => {
  it("escrever em nome de outro, ou por quem não é membro activo", async () => {
    const shootId = id();
    expect(await asUser(A.producer.userId, `INSERT INTO "Shoot" (id, "organizationId", "projectId", kind, title, "startsAt", "endsAt", "createdById", "updatedAt")
      VALUES ($1, $2, $3, 'PHOTO', 'Outra', now() + interval '1 day', now() + interval '1 day 1 hour', $4, now())`, [shootId, T.orgId, T.projectId, A.photographer.userId])).toBe(SQLSTATE.insufficientPrivilege);
    const gone = await member("PRODUCER", false);
    expect(await asUser(gone.userId, `INSERT INTO "Shoot" (id, "organizationId", "projectId", kind, title, "startsAt", "endsAt", "createdById", "updatedAt")
      VALUES ($1, $2, $3, 'PHOTO', 'Outra', now() + interval '1 day', now() + interval '1 day 1 hour', $4, now())`, [shootId, T.orgId, T.projectId, gone.userId])).not.toBe(SQLSTATE.ok);
  });

  it("o ficheiro de outro projecto não entra na sessão; as sessões não se apagam", async () => {
    const shootId = await newShoot("PHOTO");
    const otherProject = id();
    await insert(owner, "Project", { id: otherProject, organizationId: T.orgId, clientId: T.clientId, code: `P-${otherProject.slice(0, 6)}`, name: "Outro", type: "AUDIOVISUAL_PRODUCTION", updatedAt: now() });
    const f = await file(A.photographer.userId, { projectId: otherProject });
    expect(await asUser(A.photographer.userId, `INSERT INTO "ShootFile" ("organizationId", "shootId", "fileId", "addedById") VALUES ($1, $2, $3, $4)`, [T.orgId, shootId, f, A.photographer.userId])).toBe(SQLSTATE.check);
    expect(await asUser(A.producer.userId, `DELETE FROM "Shoot" WHERE id = $1`, [shootId])).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("dados de outra organização não se vêem", async () => {
    const shootId = await newShoot("PHOTO");
    const other = await seedTenant(owner, `pr2-${id().slice(0, 6)}`);
    const n = await inTenant(app, other.orgId, other.ownerUserId, () => app.query(`SELECT count(*)::int AS n FROM "Shoot" WHERE id = $1`, [shootId]));
    expect(n.rows[0].n).toBe(0);
  });
});
