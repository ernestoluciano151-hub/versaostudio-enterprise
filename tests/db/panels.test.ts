// ADR-034 (migração 20261125180000) contra a base dos testes: as tabelas dos painéis da equipa. Prova o que a
// base recusa mesmo que a aplicação falhe: escrever em nome de outro, decidir sem o papel certo, decidir o
// próprio pedido, decidir duas vezes, mudar um pedido depois de feito, apagar o que não se apaga, horas de
// outra pessoa ou mais de 24 h num dia, e dados de outra organização (RLS).
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/domain/identity/permissions";
import { SQLSTATE, connect, freshDatabase, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let other: Tenant;
const users = {} as Record<"owner" | "admin" | "fin" | "producer" | "staff" | "inactive" | "outsider", string>;
const now = () => new Date().toISOString();
const luandaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(new Date());
const luandaTomorrow = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(new Date(Date.now() + 36 * 3600_000));

async function member(role: string, t: Tenant = T, active = true): Promise<string> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, isActive: active, updatedAt: now() });
  return userId;
}

/** Corre SQL como a aplicação, na transacção de um utilizador (ou de sistema, com null). */
const as = <R>(userId: string | null, work: () => Promise<R>, t: Tenant = T) => inTenant(app, t.orgId, userId, work);
const state = (userId: string | null, sql: string, params: unknown[] = [], t: Tenant = T) => sqlState(() => as(userId, () => app.query(sql, params), t));
const one = async <R extends pg.QueryResultRow>(sql: string, params: unknown[] = []) => (await owner.query<R>(sql, params)).rows[0]!;

beforeAll(async () => {
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `pan-${id().slice(0, 6)}`);
  other = await seedTenant(app, `pan2-${id().slice(0, 6)}`);
  users.owner = T.ownerUserId;
  users.admin = await member("ADMIN");
  users.fin = await member("FINANCE_MANAGER");
  users.producer = await member("PRODUCER");
  users.staff = await member("STAFF");
  users.inactive = await member("EDITOR", T, false);
  users.outsider = await member("PRODUCER", other);
});
afterAll(async () => {
  for (const c of [app, owner]) await c.end();
});

// ── Estrutura ───────────────────────────────────────────────────────────────────────────────────

describe("estrutura", () => {
  it("privilégios da aplicação: o feed só de acrescentar; nada se apaga menos as próprias horas", async () => {
    const privs = async (t: string) => (await one<{ p: string }>(
      `SELECT string_agg(p, ',' ORDER BY p) AS p FROM unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege('versaostudio_app', $1, p)`, [`"${t}"`])).p;
    expect(await privs("TeamActivity")).toBe("INSERT,SELECT");
    for (const t of ["Task", "TeamReport", "Approval", "Expense"]) expect(await privs(t), t).toBe("INSERT,SELECT,UPDATE");
    expect(await privs("TimeEntry")).toBe("DELETE,INSERT,SELECT,UPDATE");
  });

  it("a aplicação não executa as funções das guardas", async () => {
    const r = await owner.query<{ f: string }>(
      `SELECT p.proname AS f FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname IN ('team_current_user','team_member_role','team_luanda_today','task_guard','team_activity_guard','team_report_guard','approval_guard','expense_guard','time_entry_guard')
         AND has_function_privilege('versaostudio_app', p.oid, 'EXECUTE')`);
    expect(r.rows).toEqual([]);
  });

  it("as concessões pontuais aceitam exactamente o catálogo do código (95)", async () => {
    const def = (await one<{ d: string }>(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'Membership_granted_permissions_known'`)).d;
    const listed = [...def.matchAll(/'([a-z_]+:[a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(listed).toEqual([...PERMISSIONS].sort());
    const membership = (await one<{ id: string }>(`SELECT id FROM "Membership" WHERE "userId" = $1`, [users.staff])).id;
    expect(await sqlState(() => owner.query(`UPDATE "Membership" SET "grantedPermissions" = $1 WHERE id = $2`, [["task:assign", "deletion:approve"], membership]))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => owner.query(`UPDATE "Membership" SET "grantedPermissions" = $1 WHERE id = $2`, [["nao:existe"], membership]))).toBe(SQLSTATE.check);
    await owner.query(`UPDATE "Membership" SET "grantedPermissions" = '{}' WHERE id = $1`, [membership]);
  });
});

// ── Tarefas ─────────────────────────────────────────────────────────────────────────────────────

describe("tarefas", () => {
  const add = (userId: string | null, row: Record<string, unknown>, t: Tenant = T) => {
    const full = { id: id(), organizationId: t.orgId, title: "Preparar o estúdio", createdById: userId ?? "system", updatedAt: now(), ...row };
    const cols = Object.keys(full);
    return state(userId, `INSERT INTO "Task" (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")})`, Object.values(full), t);
  };

  it("um membro cria e atribui a outro membro; concluir marca a data e reabrir limpa-a", async () => {
    const taskId = id();
    expect(await add(users.producer, { id: taskId, assigneeId: users.staff, projectId: T.projectId, priority: "HIGH" })).toBe(SQLSTATE.ok);
    expect(await state(users.staff, `UPDATE "Task" SET status = 'DONE' WHERE id = $1`, [taskId])).toBe(SQLSTATE.ok);
    expect((await one<{ c: Date | null }>(`SELECT "completedAt" AS c FROM "Task" WHERE id = $1`, [taskId])).c).not.toBeNull();
    expect(await state(users.staff, `UPDATE "Task" SET status = 'IN_PROGRESS' WHERE id = $1`, [taskId])).toBe(SQLSTATE.ok);
    expect((await one<{ c: Date | null }>(`SELECT "completedAt" AS c FROM "Task" WHERE id = $1`, [taskId])).c).toBeNull();
  });

  it("uma tarefa do sistema (fluxo automático) é «system»", async () => {
    expect(await add(null, { source: "PROPOSAL", sourceId: "prop_123" })).toBe(SQLSTATE.ok);
    expect(await add(null, { createdById: users.owner })).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("recusa criar em nome de outro, por quem não é membro activo, ou atribuir a quem não é da equipa", async () => {
    expect(await add(users.producer, { createdById: users.owner })).toBe(SQLSTATE.insufficientPrivilege);
    expect(await add(users.inactive, {})).toBe(SQLSTATE.insufficientPrivilege);
    expect(await add(users.producer, { assigneeId: users.outsider })).toBe(SQLSTATE.foreignKey);
    expect(await add(users.producer, { assigneeId: users.inactive })).toBe(SQLSTATE.foreignKey);
    expect(await add(users.producer, { title: "   " })).toBe(SQLSTATE.check);
    expect(await add(users.producer, { source: "LEAD" })).toBe(SQLSTATE.check);
  });

  it("quem criou e a origem não mudam; a aplicação não apaga", async () => {
    const taskId = id();
    expect(await add(users.producer, { id: taskId })).toBe(SQLSTATE.ok);
    expect(await state(users.owner, `UPDATE "Task" SET "createdById" = $2 WHERE id = $1`, [taskId, users.owner])).toBe(SQLSTATE.check);
    expect(await state(users.owner, `DELETE FROM "Task" WHERE id = $1`, [taskId])).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("outra organização não vê nem altera (RLS)", async () => {
    const taskId = id();
    expect(await add(users.producer, { id: taskId })).toBe(SQLSTATE.ok);
    const seen = await as(users.outsider, () => app.query(`SELECT id FROM "Task" WHERE id = $1`, [taskId]), other);
    expect(seen.rowCount).toBe(0);
    const changed = await as(users.outsider, () => app.query(`UPDATE "Task" SET title = 'x' WHERE id = $1`, [taskId]), other);
    expect(changed.rowCount).toBe(0);
  });
});

// ── Feed da equipa ──────────────────────────────────────────────────────────────────────────────

describe("feed da equipa («O que fiz hoje»)", () => {
  const log = (userId: string | null, actorId: string | null, kind = "WORK_LOG", summary = "Montei o cenário") =>
    state(userId, `INSERT INTO "TeamActivity" (id, "organizationId", "actorId", kind, summary) VALUES ($1, $2, $3, $4, $5)`, [id(), T.orgId, actorId, kind, summary]);

  it("cada um regista em seu nome; o sistema regista sem autor", async () => {
    expect(await log(users.staff, users.staff)).toBe(SQLSTATE.ok);
    expect(await log(null, null, "PROJECT_STAGE", "Projecto passou a Pós-produção")).toBe(SQLSTATE.ok);
  });

  it("recusa em nome de outro, sem membro activo, «O que fiz hoje» sem autor e texto vazio", async () => {
    expect(await log(users.staff, users.owner)).toBe(SQLSTATE.insufficientPrivilege);
    expect(await log(null, users.staff)).toBe(SQLSTATE.insufficientPrivilege);
    expect(await log(users.inactive, users.inactive)).toBe(SQLSTATE.insufficientPrivilege);
    expect(await log(null, null, "WORK_LOG")).toBe(SQLSTATE.check);
    expect(await log(users.staff, users.staff, "WORK_LOG", " ")).toBe(SQLSTATE.check);
  });

  it("não se altera nem se apaga, nem pelo dono do esquema", async () => {
    const row = await one<{ id: string }>(`SELECT id FROM "TeamActivity" WHERE "organizationId" = $1 LIMIT 1`, [T.orgId]);
    expect(await state(users.owner, `UPDATE "TeamActivity" SET summary = 'x' WHERE id = $1`, [row.id])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await state(users.owner, `DELETE FROM "TeamActivity" WHERE id = $1`, [row.id])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => owner.query(`DELETE FROM "TeamActivity" WHERE id = $1`, [row.id]))).toBe(SQLSTATE.insufficientPrivilege);
  });
});

// ── Reportar ao Titular ─────────────────────────────────────────────────────────────────────────

describe("«Reportar ao Titular»", () => {
  const send = (userId: string, authorId: string, kind = "BLOCKER") => {
    const reportId = id();
    return state(userId, `INSERT INTO "TeamReport" (id, "organizationId", "authorId", kind, urgent, message) VALUES ($1, $2, $3, $4, true, 'Falta a bateria da câmara B')`, [reportId, T.orgId, authorId, kind])
      .then((s) => ({ s, reportId }));
  };

  it("envia-se em nome próprio; só o titular marca como lido, uma vez; o texto não muda", async () => {
    const { s, reportId } = await send(users.staff, users.staff);
    expect(s).toBe(SQLSTATE.ok);
    expect(await state(users.admin, `UPDATE "TeamReport" SET "readAt" = now(), "readById" = $2 WHERE id = $1`, [reportId, users.admin])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await state(users.owner, `UPDATE "TeamReport" SET "readAt" = now(), "readById" = 'qualquer' WHERE id = $1`, [reportId])).toBe(SQLSTATE.ok);
    expect((await one<{ r: string }>(`SELECT "readById" AS r FROM "TeamReport" WHERE id = $1`, [reportId])).r).toBe(users.owner);
    expect(await state(users.owner, `UPDATE "TeamReport" SET "readAt" = now() WHERE id = $1`, [reportId])).toBe(SQLSTATE.check);
    expect(await state(users.owner, `UPDATE "TeamReport" SET message = 'outra' WHERE id = $1`, [reportId])).toBe(SQLSTATE.check);
    expect(await state(users.owner, `DELETE FROM "TeamReport" WHERE id = $1`, [reportId])).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("recusa em nome de outro e já lido à nascença", async () => {
    expect((await send(users.staff, users.producer)).s).toBe(SQLSTATE.insufficientPrivilege);
    expect(await state(users.staff, `INSERT INTO "TeamReport" (id, "organizationId", "authorId", kind, message, "readAt", "readById") VALUES ($1, $2, $3, 'UPDATE', 'x', now(), $3)`, [id(), T.orgId, users.staff])).toBe(SQLSTATE.check);
  });
});

// ── Aprovações ──────────────────────────────────────────────────────────────────────────────────

describe("aprovações (propostas, orçamentos, entregáveis finais)", () => {
  let proposalId: string;
  beforeAll(async () => {
    proposalId = id();
    await insert(owner, "Proposal", { id: proposalId, organizationId: T.orgId, number: `PR-${proposalId.slice(0, 6)}`, title: "Vídeo institucional", subtotalMinor: "100000000", totalMinor: "114000000", validUntil: "2026-12-31T00:00:00Z", content: "{}", createdById: users.producer, updatedAt: now() });
  });
  const ask = (userId: string, kind = "PROPOSAL", target: { proposalId?: string; deliverableId?: string } = { proposalId }) => {
    const approvalId = id();
    return state(userId, `INSERT INTO "Approval" (id, "organizationId", kind, "proposalId", "deliverableId", summary, "requestedById") VALUES ($1, $2, $3, $4, $5, 'Proposta para o cliente', $6)`,
      [approvalId, T.orgId, kind, target.proposalId ?? null, target.deliverableId ?? null, userId]).then((s) => ({ s, approvalId }));
  };
  const decide = (userId: string, approvalId: string, status: string) => state(userId, `UPDATE "Approval" SET status = $2, "decidedById" = 'x', "decidedAt" = now() WHERE id = $1`, [approvalId, status]);

  it("o comercial pede, o titular aprova; uma decisão só; o pedido não muda", async () => {
    const { s, approvalId } = await ask(users.producer);
    expect(s).toBe(SQLSTATE.ok);
    expect((await ask(users.admin)).s).toBe(SQLSTATE.unique); // um pendente por proposta
    expect(await decide(users.admin, approvalId, "APPROVED")).toBe(SQLSTATE.insufficientPrivilege);
    expect(await decide(users.fin, approvalId, "APPROVED")).toBe(SQLSTATE.insufficientPrivilege);
    expect(await state(users.owner, `UPDATE "Approval" SET summary = 'outra' WHERE id = $1`, [approvalId])).toBe(SQLSTATE.check);
    expect(await decide(users.owner, approvalId, "APPROVED")).toBe(SQLSTATE.ok);
    expect((await one<{ d: string }>(`SELECT "decidedById" AS d FROM "Approval" WHERE id = $1`, [approvalId])).d).toBe(users.owner);
    expect(await decide(users.owner, approvalId, "REJECTED")).toBe(SQLSTATE.check);
    expect(await state(users.owner, `DELETE FROM "Approval" WHERE id = $1`, [approvalId])).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("ninguém decide o próprio pedido; só quem pediu cancela", async () => {
    const mine = await ask(users.owner, "QUOTE");
    expect(mine.s).toBe(SQLSTATE.ok);
    expect(await decide(users.owner, mine.approvalId, "APPROVED")).toBe(SQLSTATE.insufficientPrivilege);
    expect(await decide(users.producer, mine.approvalId, "CANCELLED")).toBe(SQLSTATE.insufficientPrivilege);
    expect(await decide(users.owner, mine.approvalId, "CANCELLED")).toBe(SQLSTATE.ok);
  });

  it("cada tipo aponta para o registo certo; pede-se em nome próprio", async () => {
    expect((await ask(users.producer, "FINAL_DELIVERABLE", { proposalId })).s).toBe(SQLSTATE.check);
    expect((await ask(users.producer, "PROPOSAL", {})).s).toBe(SQLSTATE.check);
    expect(await state(users.producer, `INSERT INTO "Approval" (id, "organizationId", kind, "proposalId", summary, "requestedById") VALUES ($1, $2, 'PROPOSAL', $3, 'x', $4)`, [id(), T.orgId, proposalId, users.owner])).toBe(SQLSTATE.insufficientPrivilege);
  });
});

// ── Despesas ────────────────────────────────────────────────────────────────────────────────────

describe("despesas", () => {
  const submit = (userId: string, o: { amount?: string; currency?: string; spentOn?: string; submittedById?: string } = {}) => {
    const expenseId = id();
    return state(userId, `INSERT INTO "Expense" (id, "organizationId", "submittedById", category, description, "amountMinor", currency, "spentOn", "projectId") VALUES ($1, $2, $3, 'TRANSPORT', 'Táxi para a captação', $4, $5, $6, $7)`,
      [expenseId, T.orgId, o.submittedById ?? userId, o.amount ?? "1500000", o.currency ?? "AOA", o.spentOn ?? luandaToday(), T.projectId]).then((s) => ({ s, expenseId }));
  };
  const decide = (userId: string, expenseId: string, status: string) => state(userId, `UPDATE "Expense" SET status = $2, "decidedById" = 'x', "decidedAt" = now() WHERE id = $1`, [expenseId, status]);

  it("o colaborador pede; o financeiro aprova; o pedido não muda depois", async () => {
    const { s, expenseId } = await submit(users.staff);
    expect(s).toBe(SQLSTATE.ok);
    expect(await state(users.staff, `UPDATE "Expense" SET "amountMinor" = 9900000 WHERE id = $1`, [expenseId])).toBe(SQLSTATE.check);
    expect(await decide(users.admin, expenseId, "APPROVED")).toBe(SQLSTATE.insufficientPrivilege);
    expect(await decide(users.producer, expenseId, "APPROVED")).toBe(SQLSTATE.insufficientPrivilege);
    expect(await decide(users.fin, expenseId, "APPROVED")).toBe(SQLSTATE.ok);
    expect(await decide(users.owner, expenseId, "REJECTED")).toBe(SQLSTATE.check);
    expect(await state(users.owner, `DELETE FROM "Expense" WHERE id = $1`, [expenseId])).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("ninguém aprova a própria despesa; o titular aprova a do financeiro", async () => {
    const fin = await submit(users.fin);
    expect(await decide(users.fin, fin.expenseId, "APPROVED")).toBe(SQLSTATE.insufficientPrivilege);
    expect(await decide(users.owner, fin.expenseId, "REJECTED")).toBe(SQLSTATE.ok);
  });

  it("recusa valor nulo, moeda inválida, dia futuro e pedido em nome de outro", async () => {
    expect((await submit(users.staff, { amount: "0" })).s).toBe(SQLSTATE.check);
    expect((await submit(users.staff, { currency: "aoa" })).s).toBe(SQLSTATE.check);
    expect((await submit(users.staff, { spentOn: luandaTomorrow() })).s).toBe(SQLSTATE.check);
    expect((await submit(users.staff, { submittedById: users.producer })).s).toBe(SQLSTATE.insufficientPrivilege);
  });
});

// ── Horas ───────────────────────────────────────────────────────────────────────────────────────

describe("registo de horas", () => {
  const logTime = (userId: string, minutes: number, o: { forUser?: string; workedOn?: string } = {}) => {
    const entryId = id();
    return state(userId, `INSERT INTO "TimeEntry" (id, "organizationId", "userId", "workedOn", minutes, "projectId", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, now())`,
      [entryId, T.orgId, o.forUser ?? userId, o.workedOn ?? "2026-11-20", minutes, T.projectId]).then((s) => ({ s, entryId }));
  };

  it("cada um regista, corrige e apaga só as suas", async () => {
    const { s, entryId } = await logTime(users.producer, 120);
    expect(s).toBe(SQLSTATE.ok);
    expect(await state(users.producer, `UPDATE "TimeEntry" SET minutes = 150 WHERE id = $1`, [entryId])).toBe(SQLSTATE.ok);
    expect(await state(users.owner, `UPDATE "TimeEntry" SET minutes = 10 WHERE id = $1`, [entryId])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await state(users.producer, `UPDATE "TimeEntry" SET "userId" = $2 WHERE id = $1`, [entryId, users.staff])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await state(users.owner, `DELETE FROM "TimeEntry" WHERE id = $1`, [entryId])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await state(users.producer, `DELETE FROM "TimeEntry" WHERE id = $1`, [entryId])).toBe(SQLSTATE.ok);
  });

  it("recusa horas de outro, dia futuro, zero minutos e mais de 24 h no mesmo dia", async () => {
    expect((await logTime(users.staff, 60, { forUser: users.producer })).s).toBe(SQLSTATE.insufficientPrivilege);
    expect((await logTime(users.staff, 60, { workedOn: luandaTomorrow() })).s).toBe(SQLSTATE.check);
    expect((await logTime(users.staff, 0)).s).toBe(SQLSTATE.check);
    expect((await logTime(users.staff, 800, { workedOn: "2026-11-18" })).s).toBe(SQLSTATE.ok);
    expect((await logTime(users.staff, 700, { workedOn: "2026-11-18" })).s).toBe(SQLSTATE.check);
    expect((await logTime(users.staff, 640, { workedOn: "2026-11-18" })).s).toBe(SQLSTATE.ok);
  });
});

// ── Rollback documentado ────────────────────────────────────────────────────────────────────────

describe("rollback da base (docs/migrations/011-paineis-equipa.md)", () => {
  it("o SQL documentado aplica-se numa base descartável (dentro de uma transacção revertida)", async () => {
    const doc = readFileSync("docs/migrations/011-paineis-equipa.md", "utf8");
    const down = /```sql\n([\s\S]*?)```/.exec(doc)?.[1] ?? "";
    expect(down).toMatch(/^BEGIN;/);
    const body = down.replace(/^BEGIN;\n/, "").replace(/COMMIT;\n?$/, "");
    const fresh = await freshDatabase();
    const c = new pg.Client({ connectionString: fresh.ownerUrl });
    await c.connect();
    try {
      const exists = async () => (await c.query<{ n: string }>(
        `SELECT count(*) AS n FROM unnest(array['Task','TeamActivity','TeamReport','Approval','Expense','TimeEntry']) t WHERE to_regclass(format('%I', t)) IS NOT NULL`)).rows[0]!.n;
      expect(await exists()).toBe("6");
      await c.query("BEGIN");
      await c.query(body);
      expect(await exists()).toBe("0");
      const left = await c.query(`SELECT 1 FROM pg_type WHERE typname IN ('TaskStatus','ExpenseStatus','ApprovalKind') UNION ALL SELECT 1 FROM pg_proc WHERE proname LIKE 'team\\_%' OR proname IN ('task_guard','approval_guard','expense_guard','time_entry_guard')`);
      expect(left.rowCount).toBe(0);
      await c.query("ROLLBACK");
      expect(await exists()).toBe("6");
    } finally {
      await c.end();
      await fresh.drop();
    }
  }, 120_000);
});
