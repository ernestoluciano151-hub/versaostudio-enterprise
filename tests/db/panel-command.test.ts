// Centro de Comando e painel do Administrador, Fase 5 (ADR-034), contra a base pelo papel da aplicação:
// a facturação do mês (facturas menos notas de crédito, sem pró-formas, recibos nem rascunhos, por moeda), as
// despesas aprovadas, as decisões (com auditoria, feed e aviso, e a base a recusar quem não decide), a equipa
// ao vivo, o feed por papel, os reportes, os comentários, e as tarefas criadas e atribuídas pelo administrador.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AdminDeps } from "@/application/panels/admin-panel";
import type { CommandDeps } from "@/application/panels/command-center";
import type { Actor } from "@/domain/identity/authorization";
import { lastMonths } from "@/domain/panels/command";
import { connect, id, inTenant, insert, newUser, seedTenant, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let cmd: CommandDeps;
let adm: AdminDeps;
let cc: typeof import("@/application/panels/command-center");
let ap: typeof import("@/application/panels/admin-panel");
const now = () => new Date().toISOString();
const REQ = { ip: "10.1.2.3", userAgent: "vitest-fase5" };
const actors = {} as Record<"owner" | "owner2" | "admin" | "finance" | "producer" | "editor" | "sales", Actor>;
const luandaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(new Date());
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
let seq = 0;

async function member(role: Actor["role"], isActive = true): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: T.orgId, userId, role, isActive, updatedAt: now() });
  return { userId, organizationId: T.orgId, role, grants: [] };
}

const one = async <R>(sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows[0] as R;
const count = async (sql: string, params: unknown[] = []) => (await one<{ n: number }>(sql, params)).n;

/** Documento emitido pelo caminho do sistema de facturação (rascunho, linhas, emissão, livro-razão). */
async function issue(o: { type: "INVOICE" | "CREDIT_NOTE" | "PROFORMA" | "RECEIPT"; total: bigint; currency?: string; issuedAt?: Date; creditNoteOf?: string; draft?: boolean }): Promise<string> {
  const invoiceId = id();
  const currency = o.currency ?? "AOA";
  await inTenant(app, T.orgId, T.ownerUserId, async () => {
    await insert(app, "Invoice", {
      id: invoiceId, organizationId: T.orgId, clientId: T.clientId, type: o.type, currency, creditNoteOfId: o.creditNoteOf ?? null,
      subtotalMinor: o.total.toString(), taxRate: 0, taxMinor: "0", totalMinor: o.total.toString(), updatedAt: now(),
    });
    await insert(app, "InvoiceLine", { id: id(), organizationId: T.orgId, invoiceId, description: "Serviço", quantity: 1, unitAmountMinor: o.total.toString(), taxRate: 0, totalMinor: o.total.toString() });
    if (o.draft) return;
    const credit = o.type === "CREDIT_NOTE";
    await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = $3, "dueMinor" = $4 WHERE id = $1`,
      [invoiceId, `F5 ${String(++seq).padStart(6, "0")}`, (o.issuedAt ?? new Date(Date.now() - 60_000)).toISOString(), credit ? "0" : o.total.toString()]);
    if (!credit) {
      await insert(app, "LedgerEntry", { id: id(), organizationId: T.orgId, entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: o.total.toString(), currency, invoiceId, description: "INVOICE_ISSUED" });
    }
  });
  return invoiceId;
}

/** Despesa submetida por `by` (a base exige que seja o próprio). */
async function expense(by: Actor, amount: bigint, spentOn = luandaToday(), currency = "AOA"): Promise<string> {
  const expenseId = id();
  await inTenant(app, T.orgId, by.userId, () => insert(app, "Expense", {
    id: expenseId, organizationId: T.orgId, submittedById: by.userId, category: "TRANSPORT", description: `Táxi ${expenseId.slice(0, 4)}`,
    amountMinor: amount.toString(), currency, spentOn,
  }));
  return expenseId;
}

/** Pedido de aprovação de uma proposta nova (um pendente por proposta e tipo). */
async function approval(by: Actor): Promise<string> {
  const proposalId = id();
  const approvalId = id();
  await insert(owner, "Proposal", {
    id: proposalId, organizationId: T.orgId, number: `PR-${proposalId.slice(0, 6)}`, title: "Vídeo institucional", subtotalMinor: "100000000",
    totalMinor: "114000000", validUntil: "2099-12-31T00:00:00Z", content: "{}", createdById: by.userId, updatedAt: now(),
  });
  await inTenant(app, T.orgId, by.userId, () => insert(app, "Approval", {
    id: approvalId, organizationId: T.orgId, kind: "PROPOSAL", proposalId, summary: `Proposta ${approvalId.slice(0, 4)}`, requestedById: by.userId,
  }));
  return approvalId;
}

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `pc-${id().slice(0, 6)}`);
  actors.owner = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  actors.owner2 = await member("OWNER");
  actors.admin = await member("ADMIN");
  actors.finance = await member("FINANCE_MANAGER");
  actors.producer = await member("PRODUCER");
  actors.editor = await member("PRODUCER");
  actors.sales = await member("FINANCE_MANAGER");
  cc = await import("@/application/panels/command-center");
  ap = await import("@/application/panels/admin-panel");
  const { PrismaCommandStore } = await import("@/infra/panels/command-store");
  const { PrismaAdminStore } = await import("@/infra/panels/admin-store");
  const limiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };
  cmd = { store: new PrismaCommandStore(), limiter, clock: { now: () => new Date() } };
  adm = { store: new PrismaAdminStore(), limiter, clock: { now: () => new Date() } };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
});

describe("facturação, despesas e margem", () => {
  it("conta facturas emitidas menos notas de crédito, por moeda; pró-formas, recibos, rascunhos e meses anteriores ficam fora", async () => {
    const invoice = await issue({ type: "INVOICE", total: 100_000n });
    await issue({ type: "CREDIT_NOTE", total: 20_000n, creditNoteOf: invoice });
    await issue({ type: "PROFORMA", total: 50_000n });
    await issue({ type: "RECEIPT", total: 30_000n });
    await issue({ type: "INVOICE", total: 70_000n, currency: "USD" });
    await issue({ type: "INVOICE", total: 999_000n, draft: true });
    await issue({ type: "INVOICE", total: 55_000n, issuedAt: daysAgo(45) });
    const approved = await expense(actors.editor, 15_000n);
    await expense(actors.editor, 8_000n); // por decidir: não conta
    const older = await expense(actors.editor, 9_900n, new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(daysAgo(45)));
    for (const e of [approved, older]) expect(await cc.decideExpense(cmd, actors.finance, e, { decision: "approve", note: "" }, REQ)).toEqual({ ok: true, decision: "approve" });

    const o = await cc.loadOverview(cmd, actors.owner);
    expect([...(o.kpis.invoiced ?? [])].sort((a, b) => a.currency.localeCompare(b.currency))).toEqual([
      { currency: "AOA", amountMinor: 80_000n }, { currency: "USD", amountMinor: 70_000n },
    ]);
    expect(o.kpis.approvedExpenses).toEqual([{ currency: "AOA", amountMinor: 15_000n }]);
    expect(o.kpis.marginPct).toBe(81); // (80 000 − 15 000) / 80 000 = 81,25 %

    const perf = await cc.loadPerformance(cmd, actors.owner);
    const months = lastMonths(new Date(), 6);
    const current = perf.revenueVsCosts?.find((m) => m.key === months[5]!.key);
    expect(current).toMatchObject({ revenueMinor: 80_000n, costsMinor: 15_000n });
    const back = months.find((m) => daysAgo(45) >= m.start && daysAgo(45) < m.end)!;
    expect(perf.revenueVsCosts?.find((m) => m.key === back.key)).toMatchObject({ revenueMinor: 55_000n, costsMinor: 9_900n });
  });

  it("o administrador, a Fotografia e conteúdo e a Produção e vídeo não recebem valores, nem da loja", async () => {
    // ADR-040: o ex-comercial é Financeiro e comercial e passa a ver os valores.
    expect((await cc.loadOverview(cmd, actors.sales)).kpis.invoiced).not.toBeNull();
    for (const who of [actors.admin, await member("CONTENT_MANAGER"), actors.editor]) {
      const o = await cc.loadOverview(cmd, who);
      expect(o.kpis.invoiced).toBeNull();
      expect(o.kpis.approvedExpenses).toBeNull();
      expect(o.expenses).toBeNull();
      expect((await cc.loadPerformance(cmd, who)).revenueVsCosts).toBeNull();
    }
  });
});

describe("decisões", () => {
  it("o titular aprova: estado, quem e quando pela base, auditoria com IP, feed e aviso a quem pediu", async () => {
    const a = await approval(actors.producer);
    expect((await cc.loadOverview(cmd, actors.owner)).approvals?.some((x) => x.id === a)).toBe(true);
    expect(await cc.decideApproval(cmd, actors.owner, a, { decision: "approve", note: "fica sem nota" }, REQ)).toEqual({ ok: true, decision: "approve" });
    expect(await one(`SELECT status, "decidedById" AS by, "decisionNote" AS note FROM "Approval" WHERE id = $1`, [a])).toEqual({ status: "APPROVED", by: actors.owner.userId, note: null });
    expect(await one(`SELECT action, "actorId" AS actor, ip, "userAgent" AS ua FROM "AuditLog" WHERE "entityId" = $1`, [a]))
      .toEqual({ action: "approval.decide", actor: actors.owner.userId, ip: REQ.ip, ua: REQ.userAgent });
    expect(await count(`SELECT count(*)::int AS n FROM "TeamActivity" WHERE "entityId" = $1 AND kind = 'APPROVAL_DECIDED' AND "actorId" = $2`, [a, actors.owner.userId])).toBe(1);
    expect(await one(`SELECT "recipientId" AS r, kind FROM "TeamNotification" WHERE "entityId" = $1`, [a])).toEqual({ r: actors.producer.userId, kind: "APPROVAL_DECIDED" });
    expect(await cc.decideApproval(cmd, actors.owner, a, { decision: "reject", note: "tarde" }, REQ)).toEqual({ ok: false, code: "conflict" });
  });

  it("rejeitar guarda o motivo, que chega a quem pediu", async () => {
    const a = await approval(actors.sales);
    expect(await cc.decideApproval(cmd, actors.owner2, a, { decision: "reject", note: "Falta o orçamento do drone." }, REQ)).toEqual({ ok: true, decision: "reject" });
    expect(await one(`SELECT status, "decisionNote" AS note FROM "Approval" WHERE id = $1`, [a])).toEqual({ status: "REJECTED", note: "Falta o orçamento do drone." });
    expect((await one<{ body: string }>(`SELECT body FROM "TeamNotification" WHERE "entityId" = $1`, [a])).body).toBe("Falta o orçamento do drone.");
  });

  it("ninguém decide o seu; o que não existe não se diz; e a base recusa quem não decide, mesmo pela loja", async () => {
    const mine = await approval(actors.owner2);
    expect(await cc.decideApproval(cmd, actors.owner2, mine, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "own" });
    expect(await cc.decideApproval(cmd, actors.owner, id(), { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "not_found" });
    // O caso de uso já recusa o administrador; aqui salta-se o caso de uso e a base continua a recusar.
    await expect(cmd.store.decideApproval(actors.admin, mine, "approve", null, REQ)).rejects.toThrow();
    const e = await expense(actors.producer, 1_000n);
    await expect(cmd.store.decideExpense(actors.admin, e, "approve", null, REQ)).rejects.toThrow();
    expect(await one(`SELECT status FROM "Expense" WHERE id = $1`, [e])).toEqual({ status: "SUBMITTED" });
    expect(await count(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityId" = $1`, [e])).toBe(0);
    const own = await expense(actors.finance, 2_000n);
    expect(await cc.decideExpense(cmd, actors.finance, own, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "own" });
  });

  it("despesa decidida pelo gestor financeiro: auditoria e aviso; o feed não leva o valor", async () => {
    const e = await expense(actors.editor, 123_456n);
    expect(await cc.decideExpense(cmd, actors.finance, e, { decision: "reject", note: "Sem recibo." }, REQ)).toEqual({ ok: true, decision: "reject" });
    expect(await one(`SELECT action FROM "AuditLog" WHERE "entityId" = $1`, [e])).toEqual({ action: "expense.decide" });
    const feed = await one<{ summary: string }>(`SELECT summary FROM "TeamActivity" WHERE "entityId" = $1`, [e]);
    expect(feed.summary).not.toMatch(/1234|123 456|AOA/);
    expect(await one(`SELECT "recipientId" AS r, body FROM "TeamNotification" WHERE "entityId" = $1`, [e])).toEqual({ r: actors.editor.userId, body: "Sem recibo." });
  });
});

describe("equipa, feed, reportes e comentários", () => {
  it("equipa ao vivo: tarefa em curso, abertas, atrasadas e reportes urgentes por ler; o titular não entra", async () => {
    await inTenant(app, T.orgId, actors.producer.userId, async () => {
      await insert(app, "Task", { id: id(), organizationId: T.orgId, title: "Montar o vídeo", status: "IN_PROGRESS", assigneeId: actors.editor.userId, createdById: actors.producer.userId, updatedAt: now() });
      await insert(app, "Task", { id: id(), organizationId: T.orgId, title: "Legendas", assigneeId: actors.editor.userId, createdById: actors.producer.userId, dueAt: daysAgo(1).toISOString(), updatedAt: now() });
    });
    await inTenant(app, T.orgId, actors.editor.userId, async () => {
      await insert(app, "TeamReport", { id: id(), organizationId: T.orgId, authorId: actors.editor.userId, kind: "BLOCKER", urgent: true, message: "Falta o material bruto." });
      await insert(app, "TeamActivity", { id: id(), organizationId: T.orgId, actorId: actors.editor.userId, kind: "WORK_LOG", summary: "Cortes do primeiro acto" });
    });
    const team = await cc.loadLiveTeam(cmd, actors.owner);
    expect(team?.some((m) => m.userId === actors.owner.userId)).toBe(false);
    const editor = team?.find((m) => m.userId === actors.editor.userId);
    expect(editor).toMatchObject({ currentTask: "Montar o vídeo", open: 2, overdue: 1, urgentReports: 1, load: 100 });
    expect(editor?.lastActivityAt).toBeInstanceOf(Date);
  });

  it("feed filtrado por papel; o titular lê e marca o reporte uma vez; o administrador não", async () => {
    const editorsOnly = await cc.loadFeed(cmd, actors.owner, "PRODUCER");
    expect(editorsOnly?.length).toBeGreaterThan(0);
    expect(editorsOnly?.every((i) => i.actorRole === "PRODUCER")).toBe(true);
    const report = (await cc.loadOverview(cmd, actors.owner)).reports?.find((r) => r.message === "Falta o material bruto.");
    expect(report).toBeDefined();
    expect(await cc.markReportRead(cmd, actors.admin, report!.id)).toEqual({ ok: false, code: "forbidden" });
    expect(await cc.markReportRead(cmd, actors.owner, report!.id)).toEqual({ ok: true });
    expect(await cc.markReportRead(cmd, actors.owner, report!.id)).toEqual({ ok: false, code: "not_found" });
    expect(await one(`SELECT "readById" AS r FROM "TeamReport" WHERE id = $1`, [report!.id])).toEqual({ r: actors.owner.userId });
  });

  it("o comentário do titular e do administrador chega às notificações do membro, em nome de quem comenta", async () => {
    expect(await cc.commentOnMember(cmd, actors.owner, actors.editor.userId, "Excelente ritmo esta semana.")).toEqual({ ok: true });
    expect(await cc.commentOnMember(cmd, actors.admin, actors.editor.userId, "Confirma a entrega de sexta?")).toEqual({ ok: true });
    const rows = (await owner.query(`SELECT "actorId" AS a, body FROM "TeamNotification" WHERE "recipientId" = $1 AND kind = 'COMMENT' ORDER BY "createdAt"`, [actors.editor.userId])).rows;
    expect(rows).toEqual([{ a: actors.owner.userId, body: "Excelente ritmo esta semana." }, { a: actors.admin.userId, body: "Confirma a entrega de sexta?" }]);
    expect(await cc.commentOnMember(cmd, actors.owner, id(), "Para ninguém")).toEqual({ ok: false, code: "not_found" });
  });
});

describe("painel do Administrador", () => {
  it("cria uma tarefa atribuída: em nome do administrador, no feed, na auditoria e nas notificações de quem a recebe", async () => {
    const r = await ap.createTask(adm, actors.admin, { title: "Preparar o estúdio B", description: "Luzes e fundo branco", priority: "HIGH", due: luandaToday(), assigneeId: actors.editor.userId, projectId: T.projectId }, REQ);
    expect(r).toMatchObject({ ok: true });
    const taskId = (r as { id: string }).id;
    expect(await one(`SELECT "createdById" AS c, "assigneeId" AS a, priority, "projectId" AS p FROM "Task" WHERE id = $1`, [taskId]))
      .toEqual({ c: actors.admin.userId, a: actors.editor.userId, priority: "HIGH", p: T.projectId });
    expect(await one(`SELECT kind FROM "TeamActivity" WHERE "entityId" = $1`, [taskId])).toEqual({ kind: "TASK_CREATED" });
    expect(await one(`SELECT action, ip FROM "AuditLog" WHERE "entityId" = $1`, [taskId])).toEqual({ action: "task.create", ip: REQ.ip });
    expect(await one(`SELECT "recipientId" AS r, kind FROM "TeamNotification" WHERE "entityId" = $1`, [taskId])).toEqual({ r: actors.editor.userId, kind: "TASK_ASSIGNED" });
    const board = await ap.loadBoard(adm, actors.admin);
    expect(board?.columns[0]?.tasks.some((t) => t.id === taskId && t.assignee !== null)).toBe(true);
  });

  it("reatribui (com auditoria e aviso); um responsável que mudou entretanto dá conflito; um membro suspenso não recebe", async () => {
    const r = await ap.createTask(adm, actors.admin, { title: "Rever legendas", description: "", priority: "NORMAL", due: "", assigneeId: "", projectId: "" }, REQ);
    const taskId = (r as { id: string }).id;
    expect(await ap.reassignTask(adm, actors.admin, taskId, actors.producer.userId, REQ)).toEqual({ ok: true });
    expect(await one(`SELECT "assigneeId" AS a FROM "Task" WHERE id = $1`, [taskId])).toEqual({ a: actors.producer.userId });
    expect(await count(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityId" = $1 AND action = 'task.assign'`, [taskId])).toBe(1);
    expect(await adm.store.reassign(actors.admin, { id: taskId, title: "Rever legendas", assigneeId: null }, null, REQ)).toBe("conflict");
    const suspended = await member("PRODUCER", false);
    expect(await ap.reassignTask(adm, actors.admin, taskId, suspended.userId, REQ)).toMatchObject({ ok: false, code: "invalid" });
  });

  it("calendário com prazos, reuniões e entregas previstas; equipamento; membros sem clientes; auditoria sem antes/depois", async () => {
    const soon = new Date(Date.now() + 26 * 3600_000).toISOString();
    await inTenant(app, T.orgId, actors.admin.userId, async () => {
      await insert(app, "Activity", { id: id(), organizationId: T.orgId, type: "MEETING", subject: "Briefing com o cliente", dueAt: soon, clientId: T.clientId, userId: actors.admin.userId });
      await insert(app, "Resource", { id: id(), organizationId: T.orgId, type: "EQUIPMENT", name: "Câmara A", isActive: true });
      await insert(app, "Resource", { id: id(), organizationId: T.orgId, type: "EQUIPMENT", name: "Tripé velho", isActive: false });
    });
    await owner.query(`UPDATE "Project" SET "targetDate" = $2 WHERE id = $1`, [T.projectId, soon]);
    const days = await ap.loadCalendar(adm, actors.admin);
    const titles = days?.flatMap((d) => d.items.map((i) => `${i.kind}:${i.title}`)) ?? [];
    expect(titles).toContain("meeting:Briefing com o cliente");
    expect(titles.some((t) => t.startsWith("project:Entrega prevista"))).toBe(true);

    const equipment = await ap.loadEquipment(adm, actors.admin);
    expect(equipment?.map((e) => [e.name, e.state])).toEqual([["Câmara A", "available"], ["Tripé velho", "inactive"]]);

    const members = await ap.loadMemberDirectory(adm, actors.admin);
    expect(members?.some((m) => m.role === ("CLIENT" as never))).toBe(false);
    expect(members?.find((m) => m.userId === actors.editor.userId)).toMatchObject({ isActive: true, twoFactor: false });

    const audit = await ap.loadAudit(adm, actors.admin);
    expect(audit?.length).toBeGreaterThan(0);
    expect(audit?.[0]).not.toHaveProperty("before");
    expect(audit?.[0]).not.toHaveProperty("after");
    expect(await ap.loadAudit(adm, actors.editor)).toBeNull();
  });
});
