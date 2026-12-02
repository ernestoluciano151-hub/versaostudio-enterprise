// Fluxo automático entre painéis, Fase 8 (ADR-037), contra a base pelo papel da aplicação: «Passar para Produção»
// de um negócio ganho, as fases à mão, a passagem automática a Edição, «pronto a facturar» e o Mapa de Fluxo.
// Depois, as recusas da própria base (guardas e triggers da migração 015), mesmo para quem passasse à frente.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { FlowDeps } from "@/application/panels/flow";
import type { ProductionDeps } from "@/application/panels/production";
import type { Actor } from "@/domain/identity/authorization";
import { SQLSTATE, connect, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let flow: FlowDeps;
let prod: ProductionDeps;
let FL: typeof import("@/application/panels/flow");
let P: typeof import("@/application/panels/production");
const now = () => new Date().toISOString();
const REQ = { ip: "10.8.8.8", userAgent: "vitest-fase8" };
type Who = "owner" | "admin" | "finance" | "sales" | "sales2" | "content" | "producer" | "videographer" | "editor";
const A = {} as Record<Who, Actor>;
let clientEmail: string;
const YEAR = Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Luanda", year: "numeric" }).format(new Date()));

async function member(role: Actor["role"]): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: T.orgId, userId, role, isActive: true, updatedAt: now() });
  return { userId, organizationId: T.orgId, role, grants: [] };
}

const one = async <R>(sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows[0] as R;
const rows = async (sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows;
const asUser = (userId: string | null, sql: string, params: unknown[] = []) => sqlState(() => inTenant(app, T.orgId, userId, () => app.query(sql, params)));

async function lead(o: { ownerId?: string | null; status?: string; email?: string | null; company?: string | null } = {}): Promise<string> {
  const leadId = id();
  await insert(owner, "Lead", {
    id: leadId, organizationId: T.orgId, name: `Negócio ${leadId.slice(0, 5)}`, status: o.status ?? "WON", ownerId: o.ownerId === undefined ? A.sales.userId : o.ownerId,
    email: o.email === undefined ? clientEmail : o.email, company: o.company ?? null, updatedAt: now(),
  });
  return leadId;
}

const form = (o: Partial<{ name: string; type: string; target: string; email: string }> = {}) =>
  ({ name: o.name ?? "Campanha institucional", type: o.type ?? "AUDIOVISUAL_PRODUCTION", target: o.target ?? "", email: o.email ?? "" });

/** Um projecto novo do cliente do tenant (para os ficheiros das sessões), passado à produção pelo Comercial. */
async function project(): Promise<string> {
  const r = await FL.startProduction(flow, A.sales, await lead(), form(), REQ);
  if (!r.ok) throw new Error(`startProduction: ${JSON.stringify(r)}`);
  return r.projectId;
}

const move = (by: Actor, projectId: string, direction: "next" | "back") => FL.moveProjectStage(flow, by, projectId, direction, REQ);
const status = async (projectId: string) => (await one<{ s: string }>(`SELECT status::text AS s FROM "Project" WHERE id = $1`, [projectId])).s;

async function file(uploadedBy: string, projectId: string): Promise<string> {
  const fileId = id();
  await insert(owner, "FileObject", {
    id: fileId, organizationId: T.orgId, projectId, clientId: T.clientId, bucket: "b", storageKey: `org/${T.orgId}/files/${fileId}`,
    fileName: `v-${fileId.slice(0, 6)}.mp4`, mimeType: "video/mp4", kind: "VIDEO", sizeBytes: "1024", uploadedById: uploadedBy,
  });
  await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $3, "checksumSha256" = $2, "completedAt" = now() WHERE id = $1`, [fileId, "c".repeat(64), "9e107d9d372bb6826bd81d3542a419d6"]);
  return fileId;
}

/** «AAAA-MM-DDTHH:MM» em Luanda, daqui a `days` dias às `hour`. */
function local(days: number, hour: number): string {
  const d = new Date(Date.now() + days * 86_400_000 + 3_600_000);
  return `${d.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00`;
}

/** Uma captação de vídeo do projecto, com backup, enviada para edição pelo videógrafo. */
async function sendVideoToEdit(projectId: string): Promise<string> {
  const s = await P.createShoot(prod, A.producer, {
    projectId, kind: "VIDEO", title: `Vídeo ${id().slice(0, 5)}`, briefing: "", location: "Talatona", startsAt: local(2, 9), endsAt: local(2, 12),
    shotList: "", checklist: "", crew: [A.videographer.userId], equipment: [],
  }, REQ);
  if (!s.ok) throw new Error(`createShoot: ${JSON.stringify(s)}`);
  expect(await P.advanceShoot(prod, A.videographer, s.id, "CAPTURED", REQ)).toMatchObject({ ok: true });
  expect(await P.attachShootFile(prod, A.videographer, s.id, await file(A.videographer.userId, projectId))).toEqual({ ok: true });
  expect(await P.advanceShoot(prod, A.videographer, s.id, "BACKED_UP", REQ)).toMatchObject({ ok: true });
  const r = await P.sendShootToEdit(prod, A.videographer, s.id, { editorId: A.editor.userId, format: "Reels 9:16", due: "" }, REQ);
  if (!r.ok) throw new Error(`sendShootToEdit: ${JSON.stringify(r)}`);
  return r.id;
}

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `fl-${id().slice(0, 6)}`);
  clientEmail = (await one<{ email: string }>(`SELECT email FROM "Client" WHERE id = $1`, [T.clientId])).email;
  A.owner = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  A.admin = await member("ADMIN");
  A.finance = await member("FINANCE_MANAGER");
  A.sales = await member("FINANCE_MANAGER");
  A.sales2 = await member("FINANCE_MANAGER");
  A.content = await member("CONTENT_MANAGER");
  A.producer = await member("PRODUCER");
  A.videographer = await member("PRODUCER");
  A.editor = await member("PRODUCER");
  FL = await import("@/application/panels/flow");
  P = await import("@/application/panels/production");
  const { PrismaFlowStore } = await import("@/infra/panels/flow-store");
  const { PrismaProductionStore } = await import("@/infra/panels/production-store");
  const limiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };
  const clock = { now: () => new Date() };
  flow = { store: new PrismaFlowStore(), limiter, clock };
  prod = { store: new PrismaProductionStore(), limiter, clock };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
});

describe("Proposta ganha → Passar para Produção", () => {
  it("cria o cliente do pedido e o projecto em Briefing; histórico e feed pela base; avisa produtores e titulares", async () => {
    const leadId = await lead({ email: `novo-${id().slice(0, 6)}@exemplo.ao`, company: "Banco Angolano de Investimentos" });
    expect((await FL.loadWonToProduce(flow, A.sales))!.map((l) => l.id)).toContain(leadId);
    const r = await FL.startProduction(flow, A.sales, leadId, form({ target: "" }), REQ);
    expect(r).toMatchObject({ ok: true, clientCreated: true, code: `BAI-${YEAR}-1` });
    if (!r.ok) return;

    const p = await one<{ status: string; leadId: string; clientId: string; contract: string }>(
      `SELECT status::text, "leadId", "clientId", "contractValueMinor"::text AS contract FROM "Project" WHERE id = $1`, [r.projectId]);
    expect(p).toMatchObject({ status: "BRIEFING", leadId, contract: "0" });
    expect(await one(`SELECT name, type::text AS type FROM "Client" WHERE id = $1`, [p.clientId])).toEqual({ name: "Banco Angolano de Investimentos", type: "COMPANY" });
    expect(await one(`SELECT "convertedClientId" AS c, "convertedAt" IS NOT NULL AS at FROM "Lead" WHERE id = $1`, [leadId])).toEqual({ c: p.clientId, at: true });

    expect(await rows(`SELECT "fromStatus" AS f, "toStatus"::text AS t, cause::text AS c, "actorId" AS a FROM "ProjectStageTransition" WHERE "projectId" = $1`, [r.projectId]))
      .toEqual([{ f: null, t: "BRIEFING", c: "LEAD_WON", a: A.sales.userId }]);
    expect(await rows(`SELECT kind::text AS k, "actorId" AS a, summary FROM "TeamActivity" WHERE "entityId" = $1`, [r.projectId]))
      .toEqual([{ k: "PROJECT_STAGE", a: A.sales.userId, summary: `Novo projecto BAI-${YEAR}-1 · Campanha institucional (Briefing)` }]);
    const to = (await rows(`SELECT "recipientId" AS r, kind::text AS k FROM "TeamNotification" WHERE "entityId" = $1`, [r.projectId]));
    // ADR-040: os três membros de Produção e vídeo (ex-videógrafo e ex-editor incluídos) e o titular.
    expect(to.map((x) => x.r).sort()).toEqual([A.owner.userId, A.producer.userId, A.videographer.userId, A.editor.userId].sort());
    expect(new Set(to.map((x) => x.k))).toEqual(new Set(["NEW_PROJECT"]));
    expect((await rows(`SELECT action, ip FROM "AuditLog" WHERE "entityId" IN ($1, $2) ORDER BY action`, [r.projectId, p.clientId])))
      .toEqual([{ action: "client.create_from_lead", ip: REQ.ip }, { action: "project.create_from_lead", ip: REQ.ip }]);

    // Uma vez só: o negócio sai da lista e a segunda tentativa é conflito.
    expect((await FL.loadWonToProduce(flow, A.sales))!.map((l) => l.id)).not.toContain(leadId);
    expect(await FL.startProduction(flow, A.sales, leadId, form(), REQ)).toEqual({ ok: false, code: "conflict" });
  });

  it("sem e-mail no pedido, pede-o; com o de um cliente que existe, usa-o; o código segue o do cliente", async () => {
    const noEmail = await lead({ email: null });
    expect(await FL.startProduction(flow, A.sales, noEmail, form(), REQ)).toMatchObject({ ok: false, code: "invalid" });
    const a = await FL.startProduction(flow, A.sales, noEmail, form({ email: clientEmail.toUpperCase() }), REQ);
    expect(a).toMatchObject({ ok: true, clientCreated: false });
    const b = await FL.startProduction(flow, A.sales, await lead(), form({ name: "Segunda campanha" }), REQ);
    expect(b).toMatchObject({ ok: true, clientCreated: false });
    if (!a.ok || !b.ok) return;
    expect((await one<{ c: string }>(`SELECT "clientId" AS c FROM "Project" WHERE id = $1`, [a.projectId])).c).toBe(T.clientId);
    const [base, year, n] = a.code.split("-");
    expect(year).toBe(String(YEAR));
    expect(b.code).toBe(`${base}-${year}-${Number(n) + 1}`);
  });

  it("só o responsável, só ganho, só quem tem project:create; prazo no passado e tipo fora da lista não", async () => {
    expect(await FL.startProduction(flow, A.sales2, await lead(), form(), REQ)).toEqual({ ok: false, code: "not_found" });
    expect(await FL.startProduction(flow, A.sales, await lead({ status: "NEGOTIATION" }), form(), REQ)).toEqual({ ok: false, code: "conflict" });
    expect(await FL.startProduction(flow, A.producer, await lead({ ownerId: A.producer.userId }), form(), REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await FL.startProduction(flow, A.content, await lead({ ownerId: A.content.userId }), form(), REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await FL.loadWonToProduce(flow, A.content)).toBeNull();
    expect(await FL.startProduction(flow, A.sales, await lead(), form({ target: "2020-01-01" }), REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await FL.startProduction(flow, A.sales, await lead(), form({ type: "PADARIA" }), REQ)).toMatchObject({ ok: false, code: "invalid" });
  });

  it("a base recusa: negócio que não está ganho, sem project:create, outro cliente, dois projectos do mesmo negócio, mudar o negócio", async () => {
    const insertFrom = (by: Actor, leadId: string, clientId = T.clientId, st = "BRIEFING") => asUser(by.userId,
      `INSERT INTO "Project" (id, "organizationId", "clientId", "leadId", code, name, type, status, "updatedAt") VALUES ($1, $2, $3, $4, $5, 'X', 'PHOTOGRAPHY', $6::"ProjectStatus", now())`,
      [id(), T.orgId, clientId, leadId, `X-${id().slice(0, 8)}`, st]);
    const converted = async (status = "WON") => {
      const l = await lead({ status });
      await owner.query(`UPDATE "Lead" SET "convertedClientId" = $2 WHERE id = $1`, [l, T.clientId]);
      return l;
    };
    expect(await insertFrom(A.sales, await converted("NEGOTIATION"))).toBe(SQLSTATE.check);
    expect(await insertFrom(A.producer, await converted())).toBe(SQLSTATE.insufficientPrivilege);
    expect(await insertFrom(A.sales, await lead())).toBe(SQLSTATE.check); // não convertido no cliente do projecto
    expect(await insertFrom(A.sales, await converted(), T.clientId, "PRODUCTION")).toBe(SQLSTATE.check);
    const l = await converted();
    expect(await insertFrom(A.sales, l)).toBe(SQLSTATE.ok);
    expect(await insertFrom(A.sales, l)).toBe("23505");
    const p = await project();
    expect(await asUser(A.owner.userId, `UPDATE "Project" SET "leadId" = NULL WHERE id = $1`, [p])).toBe(SQLSTATE.check);
  });
});

describe("fases à mão, «pronto a facturar» e histórico", () => {
  it("o produtor avança e volta um passo; Entrega avisa o financeiro e aparece em «Prontos a facturar» até haver factura", async () => {
    const p = await project();
    expect(await move(A.producer, p, "back")).toEqual({ ok: false, code: "conflict" });
    for (const to of ["PRE_PRODUCTION", "PRODUCTION", "POST_PRODUCTION", "CLIENT_REVIEW"]) {
      expect(await move(A.producer, p, "next")).toMatchObject({ ok: true, to, notified: 0 });
    }
    expect(await move(A.producer, p, "back")).toMatchObject({ ok: true, to: "POST_PRODUCTION" });
    expect(await move(A.producer, p, "next")).toMatchObject({ ok: true, to: "CLIENT_REVIEW" });
    expect(await move(A.producer, p, "next")).toEqual({ ok: true, to: "DELIVERED", notified: 3 }); // os três do Financeiro e comercial
    expect(await move(A.producer, p, "next")).toEqual({ ok: false, code: "conflict" });

    expect(await rows(`SELECT "recipientId" AS r, kind::text AS k FROM "TeamNotification" WHERE "entityId" = $1 AND kind = 'READY_TO_INVOICE' ORDER BY "recipientId"`, [p]))
      .toEqual([A.finance, A.sales, A.sales2].map((a) => a.userId).sort().map((r) => ({ r, k: "READY_TO_INVOICE" })));
    const hist = await rows(`SELECT "fromStatus"::text AS f, "toStatus"::text AS t, cause::text AS c, "actorId" AS a FROM "ProjectStageTransition" WHERE "projectId" = $1 ORDER BY at, id`, [p]);
    expect(hist.map((h) => h.t)).toEqual(["BRIEFING", "PRE_PRODUCTION", "PRODUCTION", "POST_PRODUCTION", "CLIENT_REVIEW", "POST_PRODUCTION", "CLIENT_REVIEW", "DELIVERED"]);
    expect(hist.slice(1).every((h) => h.c === "MANUAL" && h.a === A.producer.userId)).toBe(true);
    expect((await rows(`SELECT action FROM "AuditLog" WHERE "entityId" = $1 AND action = 'project.stage'`, [p])).length).toBe(7);
    expect((await rows(`SELECT summary FROM "TeamActivity" WHERE "entityId" = $1 ORDER BY "occurredAt" DESC LIMIT 1`, [p]))[0]!.summary).toMatch(/: Revisão → Entrega$/);

    const ready = await FL.loadReadyToInvoice(flow, A.finance);
    expect(ready!.find((x) => x.id === p)).toMatchObject({ id: p, deliveredAt: expect.any(Date) });
    expect(await FL.loadReadyToInvoice(flow, A.admin)).toBeNull(); // D2: o administrador não vê facturação
    expect(await FL.loadReadyToInvoice(flow, A.content)).toBeNull();
    await inTenant(app, T.orgId, T.ownerUserId, () => insert(app, "Invoice", {
      id: id(), organizationId: T.orgId, clientId: T.clientId, projectId: p, type: "INVOICE", currency: "AOA", subtotalMinor: "100", taxRate: 0, taxMinor: "0", totalMinor: "100", updatedAt: now(),
    }));
    expect((await FL.loadReadyToInvoice(flow, A.owner))!.map((x) => x.id)).not.toContain(p);
  });

  it("sem gestor financeiro, o aviso vai aos titulares", async () => {
    const p = await project();
    const fins = [A.finance, A.sales, A.sales2].map((a) => a.userId);
    await owner.query(`UPDATE "Membership" SET "isActive" = false WHERE "organizationId" = $1 AND "userId" = ANY($2)`, [T.orgId, fins]);
    try {
      for (let i = 0; i < 5; i++) expect(await move(A.producer, p, "next")).toMatchObject({ ok: true });
      expect(await rows(`SELECT "recipientId" AS r FROM "TeamNotification" WHERE "entityId" = $1 AND kind = 'READY_TO_INVOICE'`, [p])).toEqual([{ r: A.owner.userId }]);
    } finally {
      await owner.query(`UPDATE "Membership" SET "isActive" = true WHERE "organizationId" = $1 AND "userId" = ANY($2)`, [T.orgId, fins]);
    }
  });

  it("só quem tem project:update em toda a organização muda a fase; a base recusa saltos e quem passe à frente", async () => {
    const p = await project();
    expect(await move(A.content, p, "next")).toEqual({ ok: false, code: "forbidden" });
    expect(await move(A.sales, p, "next")).toEqual({ ok: false, code: "forbidden" });
    expect(await move(A.producer, p, "sideways" as "next")).toMatchObject({ ok: false, code: "invalid" });
    expect(await move(A.admin, p, "next")).toMatchObject({ ok: true, to: "PRE_PRODUCTION" });
    expect(await asUser(A.producer.userId, `UPDATE "Project" SET status = 'CLIENT_REVIEW' WHERE id = $1`, [p])).toBe(SQLSTATE.check);
    expect(await asUser(A.content.userId, `UPDATE "Project" SET status = 'PRODUCTION' WHERE id = $1`, [p])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(A.sales.userId, `UPDATE "Project" SET status = 'PRODUCTION' WHERE id = $1`, [p])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(null, `UPDATE "Project" SET status = 'PRODUCTION' WHERE id = $1`, [p])).toBe(SQLSTATE.insufficientPrivilege);
    // Concessão pontual: o financeiro e comercial com project:update (e o papel sem ela, não).
    await owner.query(`UPDATE "Membership" SET "grantedPermissions" = '{project:update}' WHERE "organizationId" = $1 AND "userId" = $2`, [T.orgId, A.sales.userId]);
    try {
      expect(await asUser(A.sales.userId, `UPDATE "Project" SET status = 'PRODUCTION' WHERE id = $1`, [p])).toBe(SQLSTATE.ok);
    } finally {
      await owner.query(`UPDATE "Membership" SET "grantedPermissions" = '{}' WHERE "organizationId" = $1 AND "userId" = $2`, [T.orgId, A.sales.userId]);
    }
  });

  it("o histórico só o escreve a base: a app não insere, não muda e não apaga; outra organização não o vê", async () => {
    const p = await project();
    const t = (await one<{ id: string }>(`SELECT id FROM "ProjectStageTransition" WHERE "projectId" = $1`, [p])).id;
    expect(await asUser(A.owner.userId, `INSERT INTO "ProjectStageTransition" (id, "organizationId", "projectId", "toStatus", cause) VALUES ($1, $2, $3, 'DELIVERED', 'MANUAL')`, [id(), T.orgId, p]))
      .toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(A.owner.userId, `UPDATE "ProjectStageTransition" SET cause = 'MANUAL' WHERE id = $1`, [t])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(A.owner.userId, `DELETE FROM "ProjectStageTransition" WHERE id = $1`, [t])).toBe(SQLSTATE.insufficientPrivilege);
    const other = await seedTenant(app, `fx-${id().slice(0, 6)}`);
    const seen = await inTenant(app, other.orgId, other.ownerUserId, () => app.query(`SELECT 1 FROM "ProjectStageTransition" WHERE id = $1`, [t]));
    expect(seen.rowCount).toBe(0);
  });
});

describe("passagem automática a Edição", () => {
  it("enviar uma captação para edição passa o projecto a Edição, pela base, em nome de quem enviou; o editor é avisado", async () => {
    const p = await project();
    expect(await move(A.producer, p, "next")).toMatchObject({ ok: true, to: "PRE_PRODUCTION" });
    const jobId = await sendVideoToEdit(p);
    expect(await status(p)).toBe("POST_PRODUCTION");
    const last = (await rows(`SELECT "fromStatus"::text AS f, "toStatus"::text AS t, cause::text AS c, "actorId" AS a FROM "ProjectStageTransition" WHERE "projectId" = $1 ORDER BY at DESC, id LIMIT 1`, [p]))[0];
    expect(last).toEqual({ f: "PRE_PRODUCTION", t: "POST_PRODUCTION", c: "EDIT_SENT", a: A.videographer.userId });
    expect((await rows(`SELECT summary FROM "TeamActivity" WHERE "entityId" = $1 AND "actorId" = $2`, [p, A.videographer.userId]))[0]!.summary)
      .toMatch(/Pré-produção → Edição \(sessão enviada para edição\)$/);
    expect(await rows(`SELECT kind::text AS k FROM "TeamNotification" WHERE "recipientId" = $1 AND "entityId" = $2`, [A.editor.userId, jobId])).toEqual([{ k: "EDIT_ASSIGNED" }]);
  });

  it("nunca recua: um projecto já em Revisão fica onde está", async () => {
    const p = await project();
    for (let i = 0; i < 4; i++) await move(A.producer, p, "next");
    expect(await status(p)).toBe("CLIENT_REVIEW");
    await sendVideoToEdit(p);
    expect(await status(p)).toBe("CLIENT_REVIEW");
    expect((await rows(`SELECT 1 FROM "ProjectStageTransition" WHERE "projectId" = $1 AND cause = 'EDIT_SENT'`, [p])).length).toBe(0);
    // Nem com a marca e uma edição viva: de Revisão, a passagem automática não recua para Edição.
    expect(await asUser(A.videographer.userId,
      `SELECT set_config('app.stage_cause', 'EDIT_SENT', true); UPDATE "Project" SET status = 'POST_PRODUCTION' WHERE id = '${p}'`)).toBe(SQLSTATE.check);
    expect(await status(p)).toBe("CLIENT_REVIEW");
  });

  it("a marca da passagem automática não serve para mais nada: sem edição de uma sessão, ou para outra fase, a base recusa", async () => {
    const p = await project();
    const withCause = (userId: string, to: string) => asUser(userId,
      `SELECT set_config('app.stage_cause', 'EDIT_SENT', true); UPDATE "Project" SET status = '${to}' WHERE id = '${p}'`);
    expect(await withCause(A.videographer.userId, "POST_PRODUCTION")).toBe(SQLSTATE.check);
    expect(await withCause(A.producer.userId, "DELIVERED")).toBe(SQLSTATE.check);
    expect(await status(p)).toBe("BRIEFING");
  });
});

describe("Mapa de Fluxo", () => {
  it("o titular e o administrador vêem o projecto em monitorização, as fases e os números; sem valores; os outros não", async () => {
    const p = await project();
    await move(A.producer, p, "next");
    await move(A.producer, p, "next");
    await lead(); // um ganho por passar
    for (const who of [A.owner, A.admin]) {
      const map = await FL.loadFlowMap(flow, who, undefined);
      expect(map!.project).toMatchObject({ id: p, status: "PRODUCTION", outsidePipeline: false });
      expect(map!.project!.stages.map((s) => s.state)).toEqual(["done", "done", "current", "next", "next", "next"]);
      expect(map!.project!.stages[2]).toMatchObject({ label: "Captação", by: (await one<{ n: string }>(`SELECT name AS n FROM "User" WHERE id = $1`, [A.producer.userId])).n });
      expect(map!.counts.wonToProduce).toBeGreaterThanOrEqual(1);
      expect(map!.counts.activeProjects).toBeGreaterThanOrEqual(1);
      expect(map!.people.FINANCE_MANAGER).toHaveLength(3); // ADR-040: o financeiro e os dois comerciais
      expect(JSON.stringify(map, (_, v) => (typeof v === "bigint" ? v.toString() : v))).not.toMatch(/Minor|amount|valor/i);
    }
    const chosen = await FL.loadFlowMap(flow, A.owner, T.projectId);
    expect(chosen!.project!.id).toBe(T.projectId);
    // Identificador mal escrito: ignora-o e mostra o último.
    expect((await FL.loadFlowMap(flow, A.owner, "../x"))!.project!.id).toBe(p);
    for (const who of [A.sales, A.producer, A.finance, A.editor]) expect(await FL.loadFlowMap(flow, who, undefined)).toBeNull();
  });
});
