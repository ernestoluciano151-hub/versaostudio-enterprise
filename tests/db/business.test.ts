// Painéis de negócio, Fase 7 (ADR-036), contra a base pelo papel da aplicação: contas a pagar e o fluxo a 90 dias do
// Financeiro, o pipeline, os follow-ups e as metas do Comercial, as publicações, as métricas e os pedidos de peça do
// Conteúdo. Depois, as recusas da própria base (guardas da migração 014, com business_can), mesmo para quem passasse
// à frente dos casos de uso.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ContentDeps } from "@/application/panels/content";
import type { FinanceDeps } from "@/application/panels/finance";
import type { SalesDeps } from "@/application/panels/sales";
import type { CommandDeps } from "@/application/panels/command-center";
import type { Actor } from "@/domain/identity/authorization";
import { SQLSTATE, connect, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let fin: FinanceDeps;
let sal: SalesDeps;
let con: ContentDeps;
let cmd: CommandDeps;
let F: typeof import("@/application/panels/finance");
let S: typeof import("@/application/panels/sales");
let C: typeof import("@/application/panels/content");
let CC: typeof import("@/application/panels/command-center");
const now = () => new Date().toISOString();
const REQ = { ip: "10.7.7.7", userAgent: "vitest-fase7" };
type Who = "owner" | "admin" | "finance" | "sales" | "sales2" | "content" | "producer" | "editor";
const A = {} as Record<Who, Actor>;
let seq = 0;

async function member(role: Actor["role"]): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: T.orgId, userId, role, isActive: true, updatedAt: now() });
  return { userId, organizationId: T.orgId, role, grants: [] };
}

const one = async <R>(sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows[0] as R;
const count = async (sql: string, params: unknown[] = []) => (await one<{ n: number }>(sql, params)).n;
const asUser = (userId: string | null, sql: string, params: unknown[] = []) => sqlState(() => inTenant(app, T.orgId, userId, () => app.query(sql, params)));
const luandaDate = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(new Date(Date.now() + days * 86_400_000));
/** «AAAA-MM-DDTHH:MM» em Luanda, daqui a `days` dias às `hour`. */
const local = (days: number, hour: number) => `${luandaDate(days)}T${String(hour).padStart(2, "0")}:00`;
const aoa = (rows: readonly { currency: string; amountMinor: bigint }[] | null | undefined) => rows?.find((r) => r.currency === "AOA")?.amountMinor ?? 0n;

/** Factura emitida pelo caminho da facturação (rascunho, linha, emissão, livro-razão), com vencimento. */
async function issue(total: bigint, dueAt: Date): Promise<string> {
  const invoiceId = id();
  await inTenant(app, T.orgId, T.ownerUserId, async () => {
    await insert(app, "Invoice", {
      id: invoiceId, organizationId: T.orgId, clientId: T.clientId, type: "INVOICE", currency: "AOA",
      subtotalMinor: total.toString(), taxRate: 0, taxMinor: "0", totalMinor: total.toString(), updatedAt: now(),
    });
    await insert(app, "InvoiceLine", { id: id(), organizationId: T.orgId, invoiceId, description: "Serviço", quantity: 1, unitAmountMinor: total.toString(), taxRate: 0, totalMinor: total.toString() });
    await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = $3, "dueAt" = $4, "dueMinor" = $5 WHERE id = $1`,
      [invoiceId, `F7 ${String(++seq).padStart(6, "0")}`, new Date(Date.now() - 40 * 86_400_000).toISOString(), dueAt.toISOString(), total.toString()]);
    await insert(app, "LedgerEntry", { id: id(), organizationId: T.orgId, entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: total.toString(), currency: "AOA", invoiceId, description: "INVOICE_ISSUED" });
  });
  return invoiceId;
}

async function lead(o: { ownerId?: string | null; status?: string; name?: string } = {}): Promise<string> {
  const leadId = id();
  await insert(owner, "Lead", { id: leadId, organizationId: T.orgId, name: o.name ?? `Negócio ${leadId.slice(0, 5)}`, status: o.status ?? "NEW", ownerId: o.ownerId ?? null, updatedAt: now() });
  return leadId;
}

async function payable(by: Actor, amount: string, dueOn: string, payee = "Gráfica do Kinaxixe"): Promise<string> {
  const r = await F.createPayable(fin, by, { kind: "SUPPLIER", payee, description: "Impressão de cartazes", amount, dueOn, projectId: T.projectId }, REQ);
  if (!r.ok) throw new Error(`createPayable: ${JSON.stringify(r)}`);
  return r.id;
}

async function idea(by: Actor, caption = "Bastidores da sessão de sábado"): Promise<string> {
  const r = await C.createIdea(con, by, { clientId: "", platform: "INSTAGRAM", format: "IMAGE", caption, hashtags: "#luanda #estudio" }, REQ);
  if (!r.ok) throw new Error(`createIdea: ${JSON.stringify(r)}`);
  return r.id;
}

const move = (by: Actor, postId: string, to: string, extra: { scheduledFor?: string; externalUrl?: string } = {}) =>
  C.advancePost(con, by, postId, { to, scheduledFor: extra.scheduledFor ?? "", externalUrl: extra.externalUrl ?? "" }, REQ);

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `ng-${id().slice(0, 6)}`);
  A.owner = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  A.admin = await member("ADMIN");
  A.finance = await member("FINANCE_MANAGER");
  A.sales = await member("FINANCE_MANAGER");
  A.sales2 = await member("FINANCE_MANAGER");
  A.content = await member("CONTENT_MANAGER");
  A.producer = await member("PRODUCER");
  A.editor = await member("PRODUCER");
  F = await import("@/application/panels/finance");
  S = await import("@/application/panels/sales");
  C = await import("@/application/panels/content");
  CC = await import("@/application/panels/command-center");
  const { PrismaFinanceStore } = await import("@/infra/panels/finance-store");
  const { PrismaSalesStore } = await import("@/infra/panels/sales-store");
  const { PrismaContentStore } = await import("@/infra/panels/content-store");
  const { PrismaCommandStore } = await import("@/infra/panels/command-store");
  const limiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };
  const clock = { now: () => new Date() };
  fin = { store: new PrismaFinanceStore(), limiter, clock };
  sal = { store: new PrismaSalesStore(), limiter, clock };
  con = { store: new PrismaContentStore(), limiter, clock };
  cmd = { store: new PrismaCommandStore(), limiter, clock };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
});

describe("financeiro: contas a pagar e fluxo a 90 dias", () => {
  it("o gestor financeiro regista e paga: auditoria com IP, sem feed; a base escreve quem pagou e quando", async () => {
    const p = await payable(A.finance, "50 000", luandaDate(10));
    expect(await one(`SELECT status, "amountMinor"::text AS amount, "createdById" AS by FROM "Payable" WHERE id = $1`, [p]))
      .toEqual({ status: "OPEN", amount: "5000000", by: A.finance.userId });
    expect(await one(`SELECT action, "actorId" AS actor, ip FROM "AuditLog" WHERE "entityId" = $1`, [p])).toEqual({ action: "payable.create", actor: A.finance.userId, ip: REQ.ip });
    // Valores não vão ao feed da equipa (o feed vê-o quem não vê dinheiro).
    expect(await count(`SELECT count(*)::int AS n FROM "TeamActivity" WHERE "entityId" = $1`, [p])).toBe(0);

    expect(await F.settlePayable(fin, A.finance, p, "PAID", REQ)).toEqual({ ok: true, status: "PAID" });
    const row = await one<{ status: string; by: string; paid: Date | null }>(`SELECT status, "paidById" AS by, "paidAt" AS paid FROM "Payable" WHERE id = $1`, [p]);
    expect(row).toMatchObject({ status: "PAID", by: A.finance.userId });
    expect(row.paid).not.toBeNull();
    expect((await owner.query(`SELECT action FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at, id`, [p])).rows.map((r) => r.action)).toEqual(["payable.create", "payable.pay"]);
    // Uma vez só.
    expect(await F.settlePayable(fin, A.finance, p, "CANCELLED", REQ)).toEqual({ ok: false, code: "conflict" });
  });

  it("cancelar regista a data e não o pagador; ninguém sem payable:manage regista", async () => {
    const p = await payable(A.owner, "12 500,50", luandaDate(5), "Freelancer de som");
    expect(await F.settlePayable(fin, A.owner, p, "CANCELLED", REQ)).toEqual({ ok: true, status: "CANCELLED" });
    expect(await one(`SELECT status, "paidById" AS by, "cancelledAt" IS NOT NULL AS c FROM "Payable" WHERE id = $1`, [p])).toEqual({ status: "CANCELLED", by: null, c: true });
    // O financeiro e comercial (ex-comercial, ADR-040) regista: tem payable:manage.
    expect((await F.createPayable(fin, A.sales, { kind: "SUPPLIER", payee: "Y Lda", description: "", amount: "1000", dueOn: luandaDate(3), projectId: "" }, REQ)).ok).toBe(true);
    for (const who of [A.admin, A.content, A.producer]) {
      expect(await F.createPayable(fin, who, { kind: "SUPPLIER", payee: "X Lda", description: "", amount: "1000", dueOn: luandaDate(3), projectId: "" }, REQ)).toEqual({ ok: false, code: "forbidden" });
    }
  });

  it("a base recusa: o administrador a escrever directamente, alterar o valor e apagar", async () => {
    const p = await payable(A.finance, "7 000", luandaDate(20));
    const row = { id: id(), organizationId: T.orgId, kind: "SUPPLIER", payee: "Directo", amountMinor: "100", dueOn: luandaDate(4), createdById: A.admin.userId, updatedAt: now() };
    expect(await sqlState(() => inTenant(app, T.orgId, A.admin.userId, () => insert(app, "Payable", row)))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(A.admin.userId, `UPDATE "Payable" SET status = 'PAID', "paidById" = $2 WHERE id = $1`, [p, A.admin.userId])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(A.finance.userId, `UPDATE "Payable" SET "amountMinor" = 1 WHERE id = $1`, [p])).toBe(SQLSTATE.check);
    expect(await asUser(A.finance.userId, `UPDATE "Payable" SET status = 'PAID', "paidById" = $2 WHERE id = $1`, [p, A.owner.userId])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(A.finance.userId, `DELETE FROM "Payable" WHERE id = $1`, [p])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(null, `UPDATE "Payable" SET status = 'CANCELLED' WHERE id = $1`, [p])).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("visão geral: factura vencida em «Vencido», conta aberta no fluxo, contas pagas nas despesas; o administrador não vê", async () => {
    await issue(30_000_00n, new Date(Date.now() - 5 * 86_400_000));
    await issue(20_000_00n, new Date(Date.now() + 14 * 86_400_000));
    const open = await payable(A.finance, "9 000", luandaDate(21));
    const o = await F.loadFinanceOverview(fin, A.finance);
    expect(o).not.toBeNull();
    expect(aoa(o!.kpis.overdue)).toBe(30_000_00n);
    expect(aoa(o!.kpis.receivable)).toBe(20_000_00n);
    expect(aoa(o!.kpis.expenses)).toBeGreaterThanOrEqual(50_000_00n); // a conta paga no primeiro teste
    const outflow = o!.cashflow.reduce((n, w) => n + w.outflowMinor, 0n);
    const inflow = o!.cashflow.reduce((n, w) => n + w.inflowMinor, 0n);
    expect(outflow).toBeGreaterThanOrEqual(9_000_00n + 7_000_00n);
    expect(inflow).toBe(50_000_00n);
    expect(o!.kpis.projectedBalanceMinor).toBe(inflow - outflow);
    expect((await F.loadPayables(fin, A.finance))!.open.some((r) => r.id === open)).toBe(true);
    expect((await F.loadInvoices(fin, A.finance))!.length).toBeGreaterThanOrEqual(2);
    expect(await F.loadProfitability(fin, A.finance)).not.toBeNull();
    expect(await F.loadFinanceOverview(fin, A.sales)).not.toBeNull();
    for (const who of [A.admin, A.content, A.producer]) {
      expect(await F.loadFinanceOverview(fin, who)).toBeNull();
      expect(await F.loadPayables(fin, who)).toBeNull();
    }
  });
});

describe("comercial: pipeline, follow-ups e metas", () => {
  it("mover para negociação: auditoria e feed sem valor; ganho escreve a data de fecho (a base); o comando conta a negociação", async () => {
    const before = (await CC.loadOverview(cmd, A.owner)).kpis.openLeads ?? 0;
    const l = await lead({ ownerId: A.sales.userId, status: "PROPOSAL_SENT", name: "Hotel Baía" });
    expect((await CC.loadOverview(cmd, A.owner)).kpis.openLeads).toBe(before + 1);
    expect(await S.moveLeadStage(sal, A.sales, l, "NEGOTIATION", REQ)).toEqual({ ok: true, status: "NEGOTIATION" });
    expect((await CC.loadOverview(cmd, A.owner)).kpis.openLeads).toBe(before + 1);
    expect(await one(`SELECT action, "actorId" AS actor FROM "AuditLog" WHERE "entityId" = $1`, [l])).toEqual({ action: "lead.stage", actor: A.sales.userId });
    const feed = await one<{ kind: string; summary: string }>(`SELECT kind, summary FROM "TeamActivity" WHERE "entityId" = $1`, [l]);
    expect(feed.kind).toBe("LEAD_STAGE");
    expect(feed.summary).toContain("Hotel Baía");
    expect(feed.summary).not.toMatch(/Kz|AOA/);

    expect(await S.moveLeadStage(sal, A.sales, l, "WON", REQ)).toEqual({ ok: true, status: "WON" });
    expect(await one(`SELECT status, "closedAt" IS NOT NULL AS closed FROM "Lead" WHERE id = $1`, [l])).toEqual({ status: "WON", closed: true });
    // Mesmo escrito à mão, a data de fecho é da base: reabrir limpa-a.
    await owner.query(`UPDATE "Lead" SET status = 'NEGOTIATION', "closedAt" = '2001-01-01' WHERE id = $1`, [l]);
    expect(await one(`SELECT "closedAt" FROM "Lead" WHERE id = $1`, [l])).toEqual({ closedAt: null });
  });

  it("só o responsável mexe no negócio; ficar na mesma etapa ou ir de ganho a perdido é conflito", async () => {
    const l = await lead({ ownerId: A.sales.userId });
    expect(await S.moveLeadStage(sal, A.sales2, l, "CONTACTED", REQ)).toEqual({ ok: false, code: "not_found" });
    expect(await S.moveLeadStage(sal, A.sales, l, "NEW", REQ)).toEqual({ ok: false, code: "conflict" });
    const won = await lead({ ownerId: A.sales.userId, status: "WON" });
    // De fechado só se reabre; de ganho a perdido, não.
    expect(await S.moveLeadStage(sal, A.sales, won, "LOST", REQ)).toEqual({ ok: false, code: "conflict" });
    expect(await S.moveLeadStage(sal, A.content, l, "CONTACTED", REQ)).toEqual({ ok: false, code: "forbidden" });
  });

  it("dois a assumir o mesmo pedido ao mesmo tempo: fica um só responsável", async () => {
    const l = await lead();
    const rs = await Promise.all([S.claimLead(sal, A.sales, l, REQ), S.claimLead(sal, A.sales2, l, REQ)]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.filter((r) => !r.ok)).toEqual([{ ok: false, code: "conflict" }]);
    const winner = rs[0]!.ok ? A.sales.userId : A.sales2.userId;
    expect(await one(`SELECT "ownerId" FROM "Lead" WHERE id = $1`, [l])).toEqual({ ownerId: winner });
    expect(await count(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityId" = $1 AND action = 'lead.assign'`, [l])).toBe(1);
    // Os dois pedidos podem chegar à loja depois de ambos terem lido «sem responsável» (o pool dos testes põe-nos em
    // série): a escrita condicional é que garante um só. O segundo, já com responsável, não escreve nem audita.
    const l2 = await lead();
    expect(await sal.store.claimLead(A.sales, l2, REQ)).toBe("ok");
    expect(await sal.store.claimLead(A.sales2, l2, REQ)).toBe("conflict");
    expect(await one(`SELECT "ownerId" FROM "Lead" WHERE id = $1`, [l2])).toEqual({ ownerId: A.sales.userId });
    expect(await count(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityId" = $1 AND action = 'lead.assign'`, [l2])).toBe(1);
  });

  it("follow-up: marca-se e fecha-se em nome próprio; o de outro não; a base recusa apagar e fechar o alheio", async () => {
    const l = await lead({ ownerId: A.sales.userId });
    const r = await S.addFollowUp(sal, A.sales, { leadId: l, type: "CALL", subject: "Ligar sobre o orçamento", dueAt: local(1, 10) });
    expect(r.ok).toBe(true);
    const fid = (r as { id: string }).id;
    expect(await one(`SELECT "userId", "doneAt" FROM "Activity" WHERE id = $1`, [fid])).toEqual({ userId: A.sales.userId, doneAt: null });
    expect(await S.completeFollowUp(sal, A.sales2, fid)).toEqual({ ok: false, code: "not_found" });
    expect(await asUser(A.sales2.userId, `UPDATE "Activity" SET "doneAt" = now() WHERE id = $1`, [fid])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(A.sales.userId, `DELETE FROM "Activity" WHERE id = $1`, [fid])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await S.completeFollowUp(sal, A.sales, fid)).toEqual({ ok: true });
    expect(await one(`SELECT "doneAt" IS NOT NULL AS done FROM "Activity" WHERE id = $1`, [fid])).toEqual({ done: true });
    expect(await S.completeFollowUp(sal, A.sales, fid)).toEqual({ ok: false, code: "conflict" });
  });

  it("metas: o titular define (quem definiu pela base, auditoria e aviso só ao comercial), sem comissão (ADR-039); quem não é comercial não tem meta", async () => {
    const month = luandaDate(0).slice(0, 7);
    expect(await S.setSalesTarget(sal, A.owner, { userId: A.sales.userId, month, target: "2 000 000" }, REQ)).toEqual({ ok: true });
    // A coluna antiga da comissão fica a 0 (migração 017): a app já não a escreve.
    expect(await one(`SELECT "targetMinor"::text AS t, "commissionBps" AS bps, "setById" AS by FROM "SalesTarget" WHERE "organizationId" = $1 AND "userId" = $2`, [T.orgId, A.sales.userId]))
      .toEqual({ t: "200000000", bps: 0, by: A.owner.userId });
    const tid = (await one<{ id: string }>(`SELECT id FROM "SalesTarget" WHERE "organizationId" = $1 AND "userId" = $2`, [T.orgId, A.sales.userId])).id;
    expect(await one(`SELECT action FROM "AuditLog" WHERE "entityId" = $1`, [tid])).toEqual({ action: "sales_target.set" });
    expect((await owner.query(`SELECT "recipientId", kind, body FROM "TeamNotification" WHERE "entityId" = $1`, [tid])).rows)
      .toEqual([{ recipientId: A.sales.userId, kind: "SALES_TARGET", body: expect.not.stringMatching(/comiss/i) }]);
    expect(JSON.stringify(await one(`SELECT after FROM "AuditLog" WHERE "entityId" = $1`, [tid]))).not.toMatch(/commission/);
    // Actualizar: o mesmo registo, duas entradas de auditoria.
    expect(await S.setSalesTarget(sal, A.owner, { userId: A.sales.userId, month, target: "2 500 000" }, REQ)).toEqual({ ok: true });
    expect(await count(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityId" = $1 AND action = 'sales_target.set'`, [tid])).toBe(2);
    const t = await S.loadSalesTargets(sal, A.owner, month);
    expect(t!.sellers.find((s) => s.userId === A.sales.userId)?.target).toMatchObject({ targetMinor: 2_500_000_00n });

    expect(await S.setSalesTarget(sal, A.owner, { userId: A.editor.userId, month, target: "1000" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    for (const who of [A.admin, A.finance, A.sales]) {
      expect(await S.setSalesTarget(sal, who, { userId: A.sales2.userId, month, target: "1000" }, REQ)).toEqual({ ok: false, code: "forbidden" });
      expect(await S.loadSalesTargets(sal, who, month)).toBeNull();
    }
  });

  it("a base recusa metas escritas por quem não é titular, para quem não é comercial, ou a mudar de mês", async () => {
    const month = `${luandaDate(40).slice(0, 7)}-01`;
    const row = (setBy: string, userId: string) => ({ id: id(), organizationId: T.orgId, userId, month, targetMinor: "100", commissionBps: 100, setById: setBy, updatedAt: now() });
    expect(await sqlState(() => inTenant(app, T.orgId, A.finance.userId, () => insert(app, "SalesTarget", row(A.finance.userId, A.sales2.userId))))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => inTenant(app, T.orgId, A.sales2.userId, () => insert(app, "SalesTarget", row(A.sales2.userId, A.sales2.userId))))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => inTenant(app, T.orgId, A.owner.userId, () => insert(app, "SalesTarget", row(A.owner.userId, A.editor.userId))))).toBe(SQLSTATE.check);
    const ok = row(A.owner.userId, A.sales2.userId);
    expect(await sqlState(() => inTenant(app, T.orgId, A.owner.userId, () => insert(app, "SalesTarget", ok)))).toBe(SQLSTATE.ok);
    expect(await asUser(A.owner.userId, `UPDATE "SalesTarget" SET month = month + 31 WHERE id = $1`, [ok.id])).toBe(SQLSTATE.check);
    expect(await asUser(A.owner.userId, `DELETE FROM "SalesTarget" WHERE id = $1`, [ok.id])).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("uma concessão pontual de sales:target chega à base", async () => {
    await owner.query(`UPDATE "Membership" SET "grantedPermissions" = ARRAY['sales:target'] WHERE "organizationId" = $1 AND "userId" = $2`, [T.orgId, A.finance.userId]);
    try {
      const month = `${luandaDate(70).slice(0, 7)}-01`;
      const row = { id: id(), organizationId: T.orgId, userId: A.sales.userId, month, targetMinor: "100", commissionBps: 100, setById: A.finance.userId, updatedAt: now() };
      expect(await sqlState(() => inTenant(app, T.orgId, A.finance.userId, () => insert(app, "SalesTarget", row)))).toBe(SQLSTATE.ok);
    } finally {
      await owner.query(`UPDATE "Membership" SET "grantedPermissions" = '{}' WHERE "organizationId" = $1 AND "userId" = $2`, [T.orgId, A.finance.userId]);
    }
  });
});

describe("conteúdo: publicações, métricas e pedidos de peça", () => {
  it("da ideia à publicação: a base escreve quem aprovou e a data de publicação; auditoria e feed em cada passo; depois, métricas", async () => {
    const p = await idea(A.content);
    expect(await one(`SELECT status, "createdById" AS by, "approvedById" AS ap FROM "SocialMediaPost" WHERE id = $1`, [p])).toEqual({ status: "IDEA", by: A.content.userId, ap: null });
    for (const to of ["COPY", "DESIGN", "PENDING_APPROVAL", "APPROVED"]) expect(await move(A.content, p, to)).toEqual({ ok: true, status: to });
    expect(await one(`SELECT "approvedById" AS ap FROM "SocialMediaPost" WHERE id = $1`, [p])).toEqual({ ap: A.content.userId });
    // Depois de aprovada, o texto já não muda (caso de uso e base).
    expect(await C.updatePostText(con, A.content, p, { platform: "INSTAGRAM", format: "IMAGE", caption: "Outro texto", hashtags: "" }, REQ)).toEqual({ ok: false, code: "conflict" });
    expect(await asUser(A.content.userId, `UPDATE "SocialMediaPost" SET caption = 'à mão' WHERE id = $1`, [p])).toBe(SQLSTATE.check);
    expect(await move(A.content, p, "SCHEDULED", { scheduledFor: local(2, 10) })).toEqual({ ok: true, status: "SCHEDULED" });
    expect(await move(A.content, p, "PUBLISHED", { externalUrl: "https://www.instagram.com/p/exemplo" })).toEqual({ ok: true, status: "PUBLISHED" });
    expect(await one(`SELECT "publishedAt" IS NOT NULL AS pub, "externalUrl" AS url FROM "SocialMediaPost" WHERE id = $1`, [p])).toEqual({ pub: true, url: "https://www.instagram.com/p/exemplo" });
    const actions = (await owner.query(`SELECT action FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at, id`, [p])).rows.map((r) => r.action);
    expect(actions[0]).toBe("post.create");
    expect(actions.filter((a) => a === "post.status")).toHaveLength(6);
    expect(await count(`SELECT count(*)::int AS n FROM "TeamActivity" WHERE "entityId" = $1 AND kind = 'POST_STATUS'`, [p])).toBeGreaterThanOrEqual(6);

    const m = { reach: "1200", impressions: "3000", engagements: "150", clicks: "40", saves: "12", shares: "8", externalUrl: "" };
    expect(await C.setPostMetrics(con, A.content, p, m, REQ)).toEqual({ ok: true });
    expect(await one(`SELECT reach, impressions, engagements FROM "SocialMediaPost" WHERE id = $1`, [p])).toEqual({ reach: 1200, impressions: 3000, engagements: 150 });
    expect(await one(`SELECT action FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at DESC, id DESC LIMIT 1`, [p])).toEqual({ action: "post.metrics" });
    // O mês da publicação (hoje), não o do agendamento: no fim do mês os dois diferem.
    const report = await C.loadMonthlyReport(con, A.content, luandaDate(0).slice(0, 7), null);
    expect(report!.totals.reach).toBeGreaterThanOrEqual(1200);
  });

  it("a base recusa: nascer publicada, métricas antes de publicar, e quem não é do conteúdo", async () => {
    const row = { id: id(), organizationId: T.orgId, platform: "INSTAGRAM", caption: "Directo", status: "PUBLISHED", createdById: A.content.userId, updatedAt: now() };
    expect(await sqlState(() => inTenant(app, T.orgId, A.content.userId, () => insert(app, "SocialMediaPost", row)))).toBe(SQLSTATE.check);
    const p = await idea(A.content, "Ideia para a semana");
    expect(await asUser(A.content.userId, `UPDATE "SocialMediaPost" SET reach = 10 WHERE id = $1`, [p])).toBe(SQLSTATE.check);
    expect(await asUser(A.content.userId, `UPDATE "SocialMediaPost" SET status = 'PUBLISHED' WHERE id = $1`, [p])).toBe(SQLSTATE.check);
    for (const who of [A.sales, A.finance, A.producer]) {
      expect(await asUser(who.userId, `UPDATE "SocialMediaPost" SET caption = 'por fora' WHERE id = $1`, [p])).toBe(SQLSTATE.insufficientPrivilege);
      expect(await C.createIdea(con, who, { clientId: "", platform: "INSTAGRAM", format: "IMAGE", caption: "Não devia", hashtags: "" }, REQ)).toEqual({ ok: false, code: "forbidden" });
    }
    const byEditor = { ...row, id: id(), status: "IDEA", createdById: A.editor.userId };
    expect(await sqlState(() => inTenant(app, T.orgId, A.editor.userId, () => insert(app, "SocialMediaPost", byEditor)))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("publicar não falha pelo arredondamento ao milissegundo (a data que a base escreve nunca fica «no futuro»)", async () => {
    // A coluna guarda milissegundos e arredonda; now() tem microssegundos. Antes da correcção, cerca de metade
    // das publicações sem data falhava com «a data de publicação não é futura».
    const failures: string[] = [];
    for (let i = 0; i < 24; i++) {
      const p = await idea(A.content, `Arredondamento ${i}`);
      const run = (sql: string) => inTenant(app, T.orgId, A.content.userId, () => app.query(sql, [p]));
      for (const to of ["COPY", "DESIGN", "PENDING_APPROVAL", "APPROVED"]) await run(`UPDATE "SocialMediaPost" SET status = '${to}' WHERE id = $1`);
      await run(`UPDATE "SocialMediaPost" SET status = 'SCHEDULED', "scheduledFor" = now() + interval '1 day' WHERE id = $1`);
      await run(`UPDATE "SocialMediaPost" SET status = 'PUBLISHED' WHERE id = $1`).catch((e: Error) => failures.push(e.message));
    }
    expect(failures).toEqual([]);
  });

  it("o administrador aprova com post:approve; sem a etapa anterior não salta", async () => {
    const p = await idea(A.content, "Para o administrador aprovar");
    expect(await move(A.admin, p, "APPROVED")).toEqual({ ok: false, code: "conflict" });
    for (const to of ["COPY", "DESIGN", "PENDING_APPROVAL"]) expect((await move(A.content, p, to)).ok).toBe(true);
    expect(await move(A.admin, p, "APPROVED")).toEqual({ ok: true, status: "APPROVED" });
    expect(await one(`SELECT "approvedById" AS ap FROM "SocialMediaPost" WHERE id = $1`, [p])).toEqual({ ap: A.admin.userId });
  });

  it("pedir peça: tarefa ao produtor com origem, aviso e auditoria; não a quem não é produtor; a base recusa o mesmo por fora", async () => {
    const p = await idea(A.content, "Precisa de vídeo curto");
    const r = await C.requestPiece(con, A.content, { postId: p, producerId: A.producer.userId, title: "Vídeo vertical de 15 s", description: "Para o Reels", due: luandaDate(4) }, REQ);
    expect(r).toEqual({ ok: true, notified: 1 });
    const task = await one<{ id: string; assigneeId: string; createdById: string; source: string }>(
      `SELECT id, "assigneeId", "createdById", source FROM "Task" WHERE "organizationId" = $1 AND "sourceId" = $2`, [T.orgId, p]);
    expect(task).toMatchObject({ assigneeId: A.producer.userId, createdById: A.content.userId, source: "CONTENT_REQUEST" });
    expect(await one(`SELECT action FROM "AuditLog" WHERE "entityId" = $1`, [task.id])).toEqual({ action: "task.content_request" });
    expect((await owner.query(`SELECT "recipientId", kind FROM "TeamNotification" WHERE "entityId" = $1`, [task.id])).rows).toEqual([{ recipientId: A.producer.userId, kind: "TASK_ASSIGNED" }]);

    expect(await C.requestPiece(con, A.content, { postId: p, producerId: A.sales.userId, title: "Para o financeiro", description: "", due: "" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await C.requestPiece(con, A.sales, { postId: p, producerId: A.producer.userId, title: "Do comercial", description: "", due: "" }, REQ)).toEqual({ ok: false, code: "forbidden" });

    const raw = (by: string, assignee: string) => ({ id: id(), organizationId: T.orgId, title: "Por fora", assigneeId: assignee, createdById: by, source: "CONTENT_REQUEST", sourceId: p, updatedAt: now() });
    expect(await sqlState(() => inTenant(app, T.orgId, A.content.userId, () => insert(app, "Task", raw(A.content.userId, A.sales.userId))))).toBe(SQLSTATE.check);
    expect(await sqlState(() => inTenant(app, T.orgId, A.sales.userId, () => insert(app, "Task", raw(A.sales.userId, A.producer.userId))))).toBe(SQLSTATE.insufficientPrivilege);
    const other = { ...raw(A.content.userId, A.producer.userId), sourceId: id() };
    expect(await sqlState(() => inTenant(app, T.orgId, A.content.userId, () => insert(app, "Task", other)))).toBe(SQLSTATE.foreignKey);
  });
});
