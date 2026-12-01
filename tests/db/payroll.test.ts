// Salários (ADR-039, migração 017), contra a base pelo papel da aplicação. Primeiro o caminho real: o titular define
// salários e autoriza os do mês; nasce um salário por membro em «Contas a pagar» e uma tarefa para o gestor financeiro,
// que credita e marca como pago. Depois as recusas da própria base (staff_salary_guard, payable_salary_guard, índice
// Payable_salary_once), mesmo para quem passasse à frente dos casos de uso. E nada de valores fora de onde devem estar.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { FinanceDeps } from "@/application/panels/finance";
import type { PayrollDeps } from "@/application/panels/payroll";
import type { Actor } from "@/domain/identity/authorization";
import { SQLSTATE, connect, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let other: Tenant;
let pay: PayrollDeps;
let fin: FinanceDeps;
let P: typeof import("@/application/panels/payroll");
let F: typeof import("@/application/panels/finance");
const now = () => new Date().toISOString();
const REQ = { ip: "10.9.9.9", userAgent: "vitest-salarios" };
type Who = "admin" | "finance" | "sales" | "editor" | "staff";
const A = {} as Record<Who | "owner", Actor>;

async function member(role: Actor["role"], tenant = () => T): Promise<Actor> {
  const t = tenant();
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, isActive: true, updatedAt: now() });
  return { userId, organizationId: t.orgId, role, grants: [] };
}

const one = async <R>(sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows[0] as R;
const asUser = (userId: string | null, sql: string, params: readonly unknown[] = [], orgId = T.orgId) =>
  sqlState(() => inTenant(app, orgId, userId, () => app.query(sql, [...params])));
const luandaMonth = (offset = 0) => {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(new Date()).split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return d.toISOString().slice(0, 7);
};
const lastDay = (key: string) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).toISOString().slice(0, 10);

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `sl-${id().slice(0, 6)}`);
  other = await seedTenant(app, `sx-${id().slice(0, 6)}`);
  A.owner = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  A.admin = await member("ADMIN");
  A.finance = await member("FINANCE_MANAGER");
  A.sales = await member("FINANCE_MANAGER");
  A.editor = await member("PRODUCER");
  A.staff = await member("CONTENT_MANAGER");
  P = await import("@/application/panels/payroll");
  F = await import("@/application/panels/finance");
  const { PrismaPayrollStore } = await import("@/infra/panels/payroll-store");
  const { PrismaFinanceStore } = await import("@/infra/panels/finance-store");
  const limiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };
  const clock = { now: () => new Date() };
  pay = { store: new PrismaPayrollStore(), limiter, clock };
  fin = { store: new PrismaFinanceStore(), limiter, clock };
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
});

describe("salários: o caminho do titular ao gestor financeiro", () => {
  it("o titular define, autoriza; nasce um salário por membro e a tarefa do financeiro, sem valores na tarefa", async () => {
    const month = luandaMonth(0);
    expect(await P.setStaffSalary(pay, A.owner, { userId: A.editor.userId, amount: "250 000", from: month }, REQ)).toEqual({ ok: true });
    expect(await P.setStaffSalary(pay, A.owner, { userId: A.sales.userId, amount: "300 000,50", from: month }, REQ)).toEqual({ ok: true });
    // Uma correcção no mesmo mês: vale a última.
    expect(await P.setStaffSalary(pay, A.owner, { userId: A.editor.userId, amount: "260 000", from: month }, REQ)).toEqual({ ok: true });
    expect(await one(`SELECT count(*)::int AS n, max("setById") AS by FROM "StaffSalary" WHERE "organizationId" = $1`, [T.orgId])).toEqual({ n: 3, by: A.owner.userId });
    expect(await one(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'staff_salary.set'`, [T.orgId])).toEqual({ n: 3 });

    const view = await P.loadPayroll(pay, A.owner, month);
    expect(view?.lines.find((l) => l.userId === A.editor.userId)).toMatchObject({ status: "pending", amountMinor: 260_000_00n });
    expect(view?.totals.pendingMinor).toBe(560_000_50n);
    // ADR-040: o ex-comercial também é Financeiro e comercial; a tarefa vai a quem o titular escolher.
    expect(view?.financeManagers.map((m) => m.id).sort()).toEqual([A.finance.userId, A.sales.userId].sort());

    const r = await P.authorizePayroll(pay, A.owner, { month, dueOn: lastDay(month), assigneeId: A.finance.userId }, REQ);
    expect(r).toEqual({ ok: true, count: 2, taskCreated: true });
    const rows = (await owner.query(
      `SELECT "payeeUserId" AS u, "amountMinor"::text AS a, kind::text AS k, status::text AS s, "createdById" AS c, to_char("salaryMonth", 'YYYY-MM') AS m
         FROM "Payable" WHERE "organizationId" = $1 AND kind = 'SALARY' ORDER BY "amountMinor"`, [T.orgId])).rows;
    expect(rows).toEqual([
      { u: A.editor.userId, a: "26000000", k: "SALARY", s: "OPEN", c: A.owner.userId, m: month },
      { u: A.sales.userId, a: "30000050", k: "SALARY", s: "OPEN", c: A.owner.userId, m: month },
    ]);
    const task = await one<{ id: string; title: string; description: string; assigneeId: string }>(
      `SELECT id, title, description, "assigneeId" FROM "Task" WHERE "organizationId" = $1 AND title LIKE 'Creditar os salários%'`, [T.orgId]);
    expect(task.assigneeId).toBe(A.finance.userId);
    // A tarefa e a notificação dizem o mês e quantos, nunca quanto: o administrador lê tarefas.
    for (const text of [task.title, task.description]) expect(text).not.toMatch(/\d[\d\s.]*,\d{2}|AOA|Kz/);
    const note = await one<{ title: string; body: string }>(`SELECT title, body FROM "TeamNotification" WHERE "entityId" = $1`, [task.id]);
    expect(`${note.title} ${note.body}`).not.toMatch(/\d[\d\s.]*,\d{2}|AOA|Kz/);
    expect(await one(`SELECT count(*)::int AS n FROM "TeamActivity" WHERE "organizationId" = $1 AND summary ILIKE '%salár%'`, [T.orgId])).toEqual({ n: 0 });
    expect(await one(`SELECT after->>'count' AS n FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'payroll.authorize'`, [T.orgId])).toEqual({ n: "2" });

    // Repetir não duplica.
    expect(await P.authorizePayroll(pay, A.owner, { month, dueOn: lastDay(month), assigneeId: A.finance.userId }, REQ)).toMatchObject({ ok: false, code: "invalid" });

    // O gestor financeiro vê-os em «Contas a pagar» e credita um.
    const list = await F.loadPayables(fin, A.finance);
    const editorPay = list!.open.find((p) => p.kind === "SALARY" && p.amountMinor === 260_000_00n)!;
    expect(editorPay.description).toMatch(/autorizado por/);
    expect(await F.settlePayable(fin, A.finance, editorPay.id, "PAID", REQ)).toEqual({ ok: true, status: "PAID" });
    const after = await P.loadPayroll(pay, A.owner, month);
    expect(after?.lines.find((l) => l.userId === A.editor.userId)?.status).toBe("paid");
    expect(after?.lines.find((l) => l.userId === A.sales.userId)?.status).toBe("authorized");
  });

  it("ninguém além do titular lê ou mexe nos salários pelos casos de uso", async () => {
    const month = luandaMonth(0);
    for (const who of [A.admin, A.finance, A.sales, A.editor, A.staff]) {
      expect(await P.loadPayroll(pay, who, month), who.role).toBeNull();
      expect(await P.setStaffSalary(pay, who, { userId: who.userId, amount: "999 999", from: month }, REQ), who.role).toEqual({ ok: false, code: "forbidden" });
      expect(await P.authorizePayroll(pay, who, { month, dueOn: lastDay(month), assigneeId: A.finance.userId }, REQ), who.role).toEqual({ ok: false, code: "forbidden" });
    }
    // O gestor financeiro não regista salários à mão.
    expect(await F.createPayable(fin, A.finance, { kind: "SALARY", payee: "Eu próprio", description: "", amount: "1 000 000", dueOn: lastDay(month), projectId: "" }, REQ))
      .toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("salários: as recusas da base (migração 017)", () => {
  const month = () => `${luandaMonth(1)}-01`;

  it("só o titular define um salário, para um membro activo, em seu nome; e não se muda nem apaga", async () => {
    const row = (setById: string, userId = A.staff.userId) =>
      [`INSERT INTO "StaffSalary" (id, "organizationId", "userId", "amountMinor", "effectiveFrom", "setById") VALUES ($1, $2, $3, 100000, $4, $5)`,
        [id(), T.orgId, userId, month(), setById]] as const;
    for (const who of [A.admin, A.finance, A.sales]) expect(await asUser(who.userId, ...row(who.userId)), who.role).toBe(SQLSTATE.insufficientPrivilege);
    // Em nome de outro (mesmo do titular) não.
    expect(await asUser(A.finance.userId, ...row(A.owner.userId))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(null, ...row(A.owner.userId))).toBe(SQLSTATE.insufficientPrivilege);
    // Para quem não é da equipa (o utilizador do cliente) não.
    const outsider = await newUser(owner, "fora");
    expect(await asUser(A.owner.userId, ...row(A.owner.userId, outsider))).toBe(SQLSTATE.check);
    // Dia 1 e valor positivo.
    expect(await asUser(A.owner.userId, `INSERT INTO "StaffSalary" (id, "organizationId", "userId", "amountMinor", "effectiveFrom", "setById") VALUES ($1, $2, $3, 100000, $4, $5)`,
      [id(), T.orgId, A.staff.userId, `${luandaMonth(1)}-15`, A.owner.userId])).toBe(SQLSTATE.check);
    expect(await asUser(A.owner.userId, `INSERT INTO "StaffSalary" (id, "organizationId", "userId", "amountMinor", "effectiveFrom", "setById") VALUES ($1, $2, $3, 0, $4, $5)`,
      [id(), T.orgId, A.staff.userId, month(), A.owner.userId])).toBe(SQLSTATE.check);
    expect(await asUser(A.owner.userId, ...row(A.owner.userId))).toBe(SQLSTATE.ok);
    // Só de acrescentar.
    expect(await asUser(A.owner.userId, `UPDATE "StaffSalary" SET "amountMinor" = 1 WHERE "userId" = $1`, [A.staff.userId])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asUser(A.owner.userId, `DELETE FROM "StaffSalary" WHERE "userId" = $1`, [A.staff.userId])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => owner.query(`UPDATE "StaffSalary" SET "amountMinor" = 1 WHERE "userId" = $1`, [A.staff.userId]))).not.toBe(SQLSTATE.ok);
    // Outra organização não vê nada.
    const seen = await inTenant(app, other.orgId, other.ownerUserId, () => app.query(`SELECT count(*)::int AS n FROM "StaffSalary"`));
    expect(seen.rows[0]).toEqual({ n: 0 });
  });

  it("um salário em «Contas a pagar»: só o titular, com o valor em vigor, uma vez por membro e mês; o membro e o mês não mudam", async () => {
    const m = month();
    const ins = (by: string, amount: string, extra: { payee?: string | null; month?: string | null; kind?: string } = {}) =>
      asUser(by, `INSERT INTO "Payable" (id, "organizationId", kind, payee, "amountMinor", "dueOn", "createdById", "payeeUserId", "salaryMonth", "updatedAt")
                  VALUES ($1, $2, $3::"PayableKind", 'Colaborador', $4, $5, $6, $7, $8, now())`,
      [id(), T.orgId, extra.kind ?? "SALARY", amount, m, by, extra.payee === undefined ? A.staff.userId : extra.payee, extra.month === undefined ? m : extra.month]);
    // O staff tem 100000 a partir do mês seguinte (teste anterior).
    expect(await ins(A.finance.userId, "100000")).toBe(SQLSTATE.insufficientPrivilege); // o financeiro não autoriza salários
    expect(await ins(A.owner.userId, "100001")).toBe(SQLSTATE.check); // outro valor
    expect(await ins(A.owner.userId, "100000", { payee: null })).toBe(SQLSTATE.check); // sem membro
    expect(await ins(A.owner.userId, "100000", { month: null })).toBe(SQLSTATE.check); // sem mês
    expect(await ins(A.owner.userId, "100000", { kind: "SUPPLIER" })).toBe(SQLSTATE.check); // não é salário mas diz de quem
    expect(await ins(A.owner.userId, "100000", { payee: A.editor.userId })).toBe(SQLSTATE.check); // sem salário nesse mês
    expect(await ins(A.owner.userId, "100000")).toBe(SQLSTATE.ok);
    expect(await ins(A.owner.userId, "100000")).toBe(SQLSTATE.unique); // uma vez por membro e mês
    const pid = (await one<{ id: string }>(`SELECT id FROM "Payable" WHERE "payeeUserId" = $1 AND "salaryMonth" = $2`, [A.staff.userId, m])).id;
    expect(await asUser(A.finance.userId, `UPDATE "Payable" SET "payeeUserId" = $2 WHERE id = $1`, [pid, A.editor.userId])).toBe(SQLSTATE.check);
    expect(await asUser(A.finance.userId, `UPDATE "Payable" SET "salaryMonth" = "salaryMonth" + interval '1 month' WHERE id = $1`, [pid])).toBe(SQLSTATE.check);
    // Cancelado, pode autorizar-se de novo; pago, o financeiro em seu nome.
    expect(await asUser(A.finance.userId, `UPDATE "Payable" SET status = 'CANCELLED' WHERE id = $1`, [pid])).toBe(SQLSTATE.ok);
    expect(await ins(A.owner.userId, "100000")).toBe(SQLSTATE.ok);
    const again = (await one<{ id: string }>(`SELECT id FROM "Payable" WHERE "payeeUserId" = $1 AND "salaryMonth" = $2 AND status = 'OPEN'`, [A.staff.userId, m])).id;
    expect(await asUser(A.finance.userId, `UPDATE "Payable" SET status = 'PAID', "paidById" = $2 WHERE id = $1`, [again, A.finance.userId])).toBe(SQLSTATE.ok);
    // Os outros pagamentos continuam como antes.
    expect(await asUser(A.finance.userId, `INSERT INTO "Payable" (id, "organizationId", kind, payee, "amountMinor", "dueOn", "createdById", "updatedAt") VALUES ($1, $2, 'SUPPLIER', 'Gráfica', 500, current_date, $3, now())`,
      [id(), T.orgId, A.finance.userId])).toBe(SQLSTATE.ok);
  });

  it("a comissão saiu: uma meta nova fica com 0 sem que a app o escreva", async () => {
    const m = `${luandaMonth(2)}-01`;
    expect(await asUser(A.owner.userId, `INSERT INTO "SalesTarget" (id, "organizationId", "userId", month, "targetMinor", "setById", "updatedAt") VALUES ($1, $2, $3, $4, 100, $5, now())`,
      [id(), T.orgId, A.sales.userId, m, A.owner.userId])).toBe(SQLSTATE.ok);
    expect(await one(`SELECT "commissionBps" AS b FROM "SalesTarget" WHERE "userId" = $1 AND month = $2`, [A.sales.userId, m])).toEqual({ b: 0 });
  });

  it("payroll:manage pode conceder-se (catálogo da base) e a app não executa as guardas novas", async () => {
    const membership = (await one<{ id: string }>(`SELECT id FROM "Membership" WHERE "userId" = $1`, [A.staff.userId])).id;
    expect(await sqlState(() => owner.query(`UPDATE "Membership" SET "grantedPermissions" = '{payroll:manage}' WHERE id = $1`, [membership]))).toBe(SQLSTATE.ok);
    await owner.query(`UPDATE "Membership" SET "grantedPermissions" = '{}' WHERE id = $1`, [membership]);
    const r = await owner.query(`SELECT p.proname FROM pg_proc p WHERE p.proname IN ('staff_salary_guard', 'payable_salary_guard') AND has_function_privilege('versaostudio_app', p.oid, 'EXECUTE')`);
    expect(r.rows).toEqual([]);
  });
});
