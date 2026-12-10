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
  users.staff = await member("CONTENT_MANAGER");
  users.inactive = await member("PRODUCER", T, false);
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
    expect(await privs("TeamNotification")).toBe("INSERT,SELECT,UPDATE");
  });

  it("a aplicação não executa as funções das guardas", async () => {
    const r = await owner.query<{ f: string }>(
      `SELECT p.proname AS f FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname IN ('team_current_user','team_member_role','team_luanda_today','task_guard','team_activity_guard','team_report_guard','approval_guard','expense_guard','time_entry_guard','team_notification_guard','team_report_attachment_guard')
         AND has_function_privilege('versaostudio_app', p.oid, 'EXECUTE')`);
    expect(r.rows).toEqual([]);
  });

  it("as concessões pontuais aceitam exactamente o catálogo do código (100)", async () => {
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

// ── Anexo do reporte (migração 012) ───────────────────────────────────────────────────────────

/** Um ficheiro do projecto da organização, enviado por `uploaderId`, no estado pedido. */
async function file(uploaderId: string, opts: { complete?: boolean; clean?: boolean; deleted?: boolean } = {}): Promise<string> {
  const fileId = id();
  await insert(owner, "FileObject", {
    id: fileId, organizationId: T.orgId, projectId: T.projectId, clientId: T.clientId, bucket: "teste", storageKey: `org/${T.orgId}/files/${fileId}`,
    fileName: "recibo.png", mimeType: "image/png", kind: "PHOTO", sizeBytes: "1000", uploadedById: uploaderId,
  });
  if (opts.complete ?? true) await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $2, "checksumSha256" = $3, "completedAt" = now() WHERE id = $1`, [fileId, "0".repeat(32), "0".repeat(64)]);
  if (opts.clean ?? true) await owner.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN', "scannedAt" = now(), "sha256VerifiedAt" = now() WHERE id = $1`, [fileId]);
  if (opts.deleted) await owner.query(`UPDATE "FileObject" SET "deletedAt" = now(), "purgeAt" = now() + interval '30 days' WHERE id = $1`, [fileId]);
  return fileId;
}

describe("anexo do «Reportar ao Titular»", () => {
  const report = (authorId: string, fileId: string) =>
    state(authorId, `INSERT INTO "TeamReport" (id, "organizationId", "authorId", kind, message, "attachmentFileId") VALUES ($1, $2, $3, 'UPDATE', 'Em anexo', $4)`, [id(), T.orgId, authorId, fileId]);

  it("só um ficheiro do próprio autor, concluído, limpo e não eliminado", async () => {
    expect(await report(users.staff, await file(users.staff))).toBe(SQLSTATE.ok);
    expect(await report(users.staff, await file(users.producer))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await report(users.staff, await file(users.staff, { complete: false, clean: false }))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await report(users.staff, await file(users.staff, { clean: false }))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await report(users.staff, await file(users.staff, { deleted: true }))).toBe(SQLSTATE.insufficientPrivilege);
  });
});

// ── Notificações (migração 012) ───────────────────────────────────────────────────────────────

describe("notificações da equipa", () => {
  const notify = (userId: string | null, actorId: string | null, recipientId: string, extra = "", t: Tenant = T) => {
    const notificationId = id();
    return state(userId, `INSERT INTO "TeamNotification" (id, "organizationId", "recipientId", "actorId", kind, title${extra ? ", " + extra.split("=")[0] : ""})
      VALUES ($1, $2, $3, $4, 'REPORT_RECEIVED', 'Novo reporte'${extra ? ", " + extra.split("=")[1] : ""})`, [notificationId, t.orgId, recipientId, actorId], t).then((s) => ({ s, notificationId }));
  };
  const visible = async (userId: string, notificationId: string, t: Tenant = T) =>
    (await as(userId, () => app.query(`SELECT 1 FROM "TeamNotification" WHERE id = $1`, [notificationId]), t)).rowCount;
  /** SQLSTATE do UPDATE, ou NOROW quando a RLS esconde a linha a quem tenta. */
  const markRead = async (userId: string, notificationId: string, readAt = "now()") => {
    let rows = 0;
    const s = await sqlState(async () => {
      rows = (await as(userId, () => app.query(`UPDATE "TeamNotification" SET "readAt" = ${readAt} WHERE id = $1`, [notificationId]))).rowCount ?? 0;
    });
    return s === SQLSTATE.ok && rows === 0 ? "NOROW" : s;
  };

  it("cria-se em nome próprio (ou do sistema) para membros activos da organização", async () => {
    expect((await notify(users.staff, users.staff, users.owner)).s).toBe(SQLSTATE.ok);
    expect((await notify(null, null, users.owner)).s).toBe(SQLSTATE.ok);
    expect((await notify(users.staff, users.producer, users.owner)).s).toBe(SQLSTATE.insufficientPrivilege);
    expect((await notify(null, users.staff, users.owner)).s).toBe(SQLSTATE.insufficientPrivilege);
    expect((await notify(users.inactive, users.inactive, users.owner)).s).toBe(SQLSTATE.insufficientPrivilege);
    expect((await notify(users.staff, users.staff, users.inactive)).s).toBe(SQLSTATE.foreignKey);
    expect((await notify(users.staff, users.staff, users.outsider)).s).toBe(SQLSTATE.foreignKey);
    expect((await notify(users.staff, users.staff, users.staff)).s).toBe(SQLSTATE.check);
    expect((await notify(users.staff, users.staff, users.owner, `"readAt"=now()`)).s).toBe(SQLSTATE.check);
    expect((await notify(users.staff, users.staff, users.owner, `"entityType"='Task'`)).s).toBe(SQLSTATE.check);
  });

  it("só o destinatário a lê, nem quem a criou nem o titular; marca-a como lida uma vez; não se apaga", async () => {
    const { notificationId } = await notify(users.staff, users.staff, users.producer);
    expect(await visible(users.producer, notificationId)).toBe(1);
    expect(await visible(users.staff, notificationId)).toBe(0);
    expect(await visible(users.owner, notificationId)).toBe(0);
    expect(await visible(other.ownerUserId, notificationId, other)).toBe(0);

    expect(await markRead(users.owner, notificationId)).toBe("NOROW");
    expect(await state(users.producer, `UPDATE "TeamNotification" SET title = 'outro' WHERE id = $1`, [notificationId])).toBe(SQLSTATE.check);
    expect(await markRead(users.producer, notificationId, `'2001-01-01'`)).toBe(SQLSTATE.ok);
    const row = await one<{ readAt: Date }>(`SELECT "readAt" FROM "TeamNotification" WHERE id = $1`, [notificationId]);
    expect(Math.abs(row.readAt.getTime() - Date.now())).toBeLessThan(60_000);
    expect(await markRead(users.producer, notificationId)).toBe(SQLSTATE.check);
    expect(await state(users.producer, `DELETE FROM "TeamNotification" WHERE id = $1`, [notificationId])).toBe(SQLSTATE.insufficientPrivilege);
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

describe("rollback da base (docs/migrations/018, 017, 016, 015, 014, 013, 012 e 011)", () => {
  it("o SQL documentado aplica-se numa base descartável (dentro de uma transacção revertida)", async () => {
    // A 018, a 017, a 016, a 015, a 014, a 013 e a 012 dependem destas tabelas: os rollbacks delas correm primeiro (como diz a documentação).
    const downOf = (doc: string) => {
      const down = /```sql\n([\s\S]*?)```/.exec(readFileSync(doc, "utf8"))?.[1] ?? "";
      expect(down).toMatch(/^BEGIN;/);
      return down.replace(/^BEGIN;\n/, "").replace(/COMMIT;\n?$/, "");
    };
    const down018 = downOf("docs/migrations/018-papeis-unificados.md");
    const down017 = downOf("docs/migrations/017-salarios.md");
    const down016 = downOf("docs/migrations/016-tempo-real.md");
    const down015 = downOf("docs/migrations/015-fluxo.md");
    const down014 = downOf("docs/migrations/014-negocio.md");
    const down013 = downOf("docs/migrations/013-producao.md");
    const down012 = downOf("docs/migrations/012-notificacoes-equipa.md");
    const body = downOf("docs/migrations/011-paineis-equipa.md");
    const fresh = await freshDatabase();
    const c = new pg.Client({ connectionString: fresh.ownerUrl });
    await c.connect();
    try {
      const exists = async () => (await c.query<{ n: string }>(
        `SELECT count(*) AS n FROM unnest(array['Task','TeamActivity','TeamReport','Approval','Expense','TimeEntry']) t WHERE to_regclass(format('%I', t)) IS NOT NULL`)).rows[0]!.n;
      expect(await exists()).toBe("6");
      const notifications = async () => (await c.query(`SELECT to_regclass('"TeamNotification"') AS t, to_regtype('"TeamNotificationKind"') AS k`)).rows[0];
      expect(await notifications()).toEqual({ t: "\"TeamNotification\"", k: "\"TeamNotificationKind\"" });
      const production = async () => (await c.query<{ n: string }>(
        `SELECT count(*) AS n FROM unnest(array['Shoot','ShootCrew','ShootEquipment','ShootFile','EditJob','EditVersion','ReviewComment','EquipmentRequest','ProductionNote']) t WHERE to_regclass(format('%I', t)) IS NOT NULL`)).rows[0]!.n;
      expect(await production()).toBe("9");
      const business = async () => (await c.query<{ n: string }>(
        `SELECT count(*) AS n FROM unnest(array['Payable','SalesTarget']) t WHERE to_regclass(format('%I', t)) IS NOT NULL`)).rows[0]!.n;
      expect(await business()).toBe("2");
      await c.query("BEGIN");
      // A 018 antes de tudo: repõe o papel de cada membro a partir do AuditLog, tira os dois CHECK e volta aos
      // triggers da 015 e da 014. Um membro que a 018 passou de EDITOR a PRODUCER volta a EDITOR.
      await c.query(`INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ('org018', 'R', 'r018', now())`);
      await c.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('o018', 'T', 't018@exemplo.invalid', now()), ('u018', 'E', 'e018@exemplo.invalid', now())`);
      await c.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ('mo018', 'org018', 'o018', 'OWNER', now()), ('m018', 'org018', 'u018', 'PRODUCER', now())`);
      await c.query(`INSERT INTO "AuditLog" (id, "organizationId", "actorType", action, "entityType", "entityId", before, after) VALUES ('a018', 'org018', 'SYSTEM', 'membership.role_unified', 'Membership', 'm018', '{"role":"EDITOR"}', '{"role":"PRODUCER"}')`);
      await c.query("SAVEPOINT antes_018");
      expect(await sqlState(() => c.query(`UPDATE "Membership" SET role = 'SALES' WHERE id = 'm018'`))).toBe(SQLSTATE.check);
      await c.query("ROLLBACK TO SAVEPOINT antes_018");
      await c.query(down018);
      expect((await c.query(`SELECT role::text AS r FROM "Membership" WHERE id = 'm018'`)).rows).toEqual([{ r: "EDITOR" }]);
      expect((await c.query(`SELECT 1 FROM pg_constraint WHERE conname IN ('Membership_role_active', 'Invitation_role_active') UNION ALL SELECT 1 FROM "_prisma_migrations" WHERE migration_name LIKE '%_papeis_unificados'`)).rowCount).toBe(0);
      expect((await c.query(`SELECT prosrc FROM pg_proc WHERE proname = 'sales_target_guard'`)).rows[0].prosrc).toContain("'SALES'");
      expect((await c.query(`SELECT prosrc FROM pg_proc WHERE proname = 'project_guard'`)).rows[0].prosrc).toContain("ARRAY['OWNER', 'ADMIN', 'SALES']");
      // Uma linha do feed e uma notificação com os tipos novos: ficam, como SYSTEM.
      const org = (await c.query<{ id: string }>(`INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ('org013', 'R', 'r013', now()) RETURNING id`)).rows[0]!.id;
      await c.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('o013', 'T', 't013@exemplo.invalid', now()), ('u013', 'R', 'r013@exemplo.invalid', now())`);
      await c.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ('mo013', $1, 'o013', 'OWNER', now())`, [org]);
      await c.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "grantedPermissions", "updatedAt") VALUES ('m013', $1, 'u013', 'EDITOR', '{production:budget}', now())`, [org]);
      await c.query(`INSERT INTO "TeamActivity" (id, "organizationId", kind, summary) VALUES ('a013', $1, 'SHOOT_STATUS', 'Sessão captada')`, [org]);
      await c.query(`INSERT INTO "TeamNotification" (id, "organizationId", "recipientId", kind, title) VALUES ('n013', $1, 'u013', 'SHOOT_ASSIGNED', 'Sessão')`, [org]);
      // Com os valores da 014: um negócio em negociação, uma ideia, um pedido de peça, feed e notificação novos.
      await c.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('p014', 'P', 'p014@exemplo.invalid', now())`);
      await c.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "grantedPermissions", "updatedAt") VALUES ('mp014', $1, 'p014', 'PRODUCER', '{content:request}', now())`, [org]);
      await c.query(`INSERT INTO "Lead" (id, "organizationId", name, status, "updatedAt") VALUES ('l014', $1, 'Negócio', 'NEGOTIATION', now()), ('w014', $1, 'Ganho', 'WON', now())`, [org]);
      await c.query(`SELECT set_config('app.user_id', 'o013', true)`);
      await c.query(`INSERT INTO "SocialMediaPost" (id, "organizationId", platform, caption, status, "createdById", "updatedAt") VALUES ('s014', $1, 'INSTAGRAM', 'Ideia', 'IDEA', 'o013', now())`, [org]);
      await c.query(`INSERT INTO "Task" (id, "organizationId", title, source, "sourceId", "assigneeId", "createdById", "updatedAt") VALUES ('t014', $1, 'Peça', 'CONTENT_REQUEST', 's014', 'p014', 'o013', now())`, [org]);
      await c.query(`INSERT INTO "Payable" (id, "organizationId", kind, payee, "amountMinor", "dueOn", "createdById", "updatedAt") VALUES ('y014', $1, 'SUPPLIER', 'Gráfica', 100, current_date, 'o013', now())`, [org]);
      await c.query(`SELECT set_config('app.user_id', '', true)`);
      await c.query(`INSERT INTO "TeamActivity" (id, "organizationId", kind, summary) VALUES ('a014', $1, 'LEAD_STAGE', 'Negócio em negociação')`, [org]);
      await c.query(`INSERT INTO "TeamNotification" (id, "organizationId", "recipientId", kind, title) VALUES ('n014', $1, 'u013', 'SALES_TARGET', 'Meta')`, [org]);
      // Com a 015: o negócio ganho passado a projecto (histórico e feed pela base) e as notificações novas.
      await c.query(`INSERT INTO "Client" (id, "organizationId", name, email, "updatedAt") VALUES ('c015', $1, 'Cliente', 'c015@exemplo.invalid', now())`, [org]);
      await c.query(`UPDATE "Lead" SET "convertedClientId" = 'c015' WHERE id = 'w014'`);
      await c.query(`SELECT set_config('app.user_id', 'o013', true)`);
      await c.query(`INSERT INTO "Project" (id, "organizationId", "clientId", "leadId", code, name, type, status, "updatedAt") VALUES ('p015', $1, 'c015', 'w014', 'C-2026-1', 'Projecto', 'PHOTOGRAPHY', 'BRIEFING', now())`, [org]);
      await c.query(`SELECT set_config('app.user_id', '', true)`);
      await c.query(`INSERT INTO "TeamNotification" (id, "organizationId", "recipientId", kind, title) VALUES ('n015', $1, 'u013', 'READY_TO_INVOICE', 'Pronto a facturar')`, [org]);
      // Com a 017: um salário definido e autorizado, e payroll:manage concedido.
      await c.query(`UPDATE "Membership" SET "grantedPermissions" = '{production:budget,payroll:manage}' WHERE id = 'm013'`);
      await c.query(`SELECT set_config('app.user_id', 'o013', true)`);
      await c.query(`INSERT INTO "StaffSalary" (id, "organizationId", "userId", "amountMinor", "effectiveFrom", "setById") VALUES ('ss017', $1, 'u013', 250000, date_trunc('month', current_date)::date, 'o013')`, [org]);
      await c.query(`INSERT INTO "Payable" (id, "organizationId", kind, payee, "amountMinor", "dueOn", "createdById", "payeeUserId", "salaryMonth", "updatedAt") VALUES ('y017', $1, 'SALARY', 'R', 250000, current_date, 'o013', 'u013', date_trunc('month', current_date)::date, now())`, [org]);
      await c.query(`SELECT set_config('app.user_id', '', true)`);
      const flow = async () => (await c.query(`SELECT to_regclass('"ProjectStageTransition"') AS t, (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'Project' AND column_name = 'leadId') AS col`)).rows[0];
      expect(await flow()).toEqual({ t: "\"ProjectStageTransition\"", col: 1 });
      // As linhas acima deixam verificações adiadas por correr; num rollback a sério não há (corre sozinho).
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
      // A 016 primeiro: tira os avisos de mudança (33 triggers e a função), sem tocar em dados. A 029 (ADR-048) acrescentou
      // 2, que o rollback da 016 também tira (todos os «*_panel_change»).
      const live = async () => (await c.query<{ n: string }>(
        `SELECT count(*) AS n FROM pg_trigger g JOIN pg_proc p ON p.oid = g.tgfoid WHERE p.proname = 'panel_change_notify'`)).rows[0]!.n;
      expect(await live()).toBe("36");
      // A 017 antes de tudo: sai a tabela dos salários e a ligação ao membro e ao mês; as contas a pagar ficam.
      await c.query(down017);
      expect(await live()).toBe("35");
      expect((await c.query(`SELECT kind::text AS k, payee FROM "Payable" WHERE id = 'y017'`)).rows).toEqual([{ k: "SALARY", payee: "R" }]);
      expect((await c.query(`SELECT "grantedPermissions" AS g FROM "Membership" WHERE id = 'm013'`)).rows[0]!.g).toEqual(["production:budget"]);
      expect((await c.query(`SELECT 1 FROM pg_class WHERE relname IN ('StaffSalary', 'Payable_salary_once') UNION ALL SELECT 1 FROM information_schema.columns WHERE table_name = 'Payable' AND column_name IN ('payeeUserId', 'salaryMonth') UNION ALL SELECT 1 FROM pg_proc WHERE proname IN ('staff_salary_guard', 'payable_salary_guard') UNION ALL SELECT 1 FROM "_prisma_migrations" WHERE migration_name LIKE '%_salarios'`)).rowCount).toBe(0);
      expect((await c.query(`SELECT column_default AS d FROM information_schema.columns WHERE table_name = 'SalesTarget' AND column_name = 'commissionBps'`)).rows).toEqual([{ d: null }]);
      await c.query(down016);
      expect(await live()).toBe("0");
      expect((await c.query(`SELECT 1 FROM pg_proc WHERE proname = 'panel_change_notify' UNION ALL SELECT 1 FROM "_prisma_migrations" WHERE migration_name LIKE '%_tempo_real'`)).rowCount).toBe(0);
      expect((await c.query(`SELECT id FROM "Project" WHERE id = 'p015'`)).rowCount).toBe(1);
      await c.query(down015);
      expect(await flow()).toEqual({ t: null, col: 0 });
      expect((await c.query(`SELECT id, status::text AS s FROM "Project" WHERE id = 'p015'`)).rows).toEqual([{ id: "p015", s: "BRIEFING" }]);
      expect((await c.query(`SELECT kind::text AS k FROM "TeamNotification" WHERE id = 'n015' UNION ALL SELECT kind::text FROM "TeamActivity" WHERE "entityId" = 'p015'`)).rows)
        .toEqual([{ k: "SYSTEM" }, { k: "PROJECT_STAGE" }]);
      expect((await c.query(`SELECT 1 FROM pg_type WHERE typname IN ('ProjectStageCause', 'TeamNotificationKind_015') UNION ALL SELECT 1 FROM pg_proc WHERE proname LIKE 'project\\_%' OR proname = 'edit_job_stage_flow' UNION ALL SELECT 1 FROM pg_trigger WHERE tgname IN ('Project_guard', 'Project_stage_log', 'EditJob_stage_flow') UNION ALL SELECT 1 FROM "_prisma_migrations" WHERE migration_name LIKE '%_fluxo'`)).rowCount).toBe(0);
      await c.query(down014);
      expect(await business()).toBe("0");
      expect((await c.query(`SELECT id, status::text AS s FROM "Lead" WHERE id IN ('l014', 'w014') ORDER BY id`)).rows).toEqual([{ id: "l014", s: "PROPOSAL_SENT" }, { id: "w014", s: "WON" }]);
      expect((await c.query(`SELECT status::text AS s FROM "SocialMediaPost" WHERE id = 's014'`)).rows).toEqual([{ s: "DRAFT" }]);
      expect((await c.query(`SELECT source::text AS s, "sourceId" AS i FROM "Task" WHERE id = 't014'`)).rows).toEqual([{ s: "MANUAL", i: null }]);
      expect((await c.query(`SELECT kind::text AS k FROM "TeamActivity" WHERE id = 'a014' UNION ALL SELECT kind::text FROM "TeamNotification" WHERE id = 'n014'`)).rows).toEqual([{ k: "SYSTEM" }, { k: "SYSTEM" }]);
      expect((await c.query(`SELECT "grantedPermissions" AS g FROM "Membership" WHERE id = 'mp014'`)).rows[0]!.g).toEqual([]);
      expect((await c.query(`SELECT 1 FROM information_schema.columns WHERE (table_name, column_name) IN (('Lead','closedAt'), ('Invoice','vnInvoiceId'), ('SocialMediaPost','editJobId')) UNION ALL SELECT 1 FROM pg_type WHERE typname LIKE '%\_014' OR typname IN ('PayableKind','PayableStatus') UNION ALL SELECT 1 FROM pg_proc WHERE proname IN ('business_actor','business_can','post_guard','post_stage_rank','activity_guard','lead_closed_guard','payable_guard','sales_target_guard','task_content_request_guard') UNION ALL SELECT 1 FROM "_prisma_migrations" WHERE migration_name LIKE '%_negocio'`)).rowCount).toBe(0);
      expect((await c.query(`SELECT has_table_privilege('versaostudio_app', '"Activity"', 'DELETE') AS d`)).rows[0]).toEqual({ d: true });
      await c.query(down013);
      expect(await production()).toBe("0");
      expect((await c.query(`SELECT kind, summary FROM "TeamActivity" WHERE id = 'a013'`)).rows).toEqual([{ kind: "SYSTEM", summary: "Sessão captada" }]);
      expect((await c.query(`SELECT kind FROM "TeamNotification" WHERE id = 'n013'`)).rows).toEqual([{ kind: "SYSTEM" }]);
      expect((await c.query(`SELECT "grantedPermissions" AS g FROM "Membership" WHERE id = 'm013'`)).rows[0]!.g).toEqual([]);
      expect((await c.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'Project' AND column_name = 'productionBudgetMinor' UNION ALL SELECT 1 FROM pg_type WHERE typname IN ('ShootStatus','EditStatus','TeamActivityKind_013','TeamNotificationKind_013') UNION ALL SELECT 1 FROM pg_proc WHERE proname LIKE 'production\\_%' OR proname LIKE 'shoot\\_%' UNION ALL SELECT 1 FROM "_prisma_migrations" WHERE migration_name LIKE '%_producao'`)).rowCount).toBe(0);
      await c.query(down012);
      expect(await notifications()).toEqual({ t: null, k: null });
      expect((await c.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'TeamReport_attachment_guard' UNION ALL SELECT 1 FROM pg_proc WHERE proname IN ('team_notification_guard','team_report_attachment_guard') UNION ALL SELECT 1 FROM "_prisma_migrations" WHERE migration_name LIKE '%_notificacoes_equipa'`)).rowCount).toBe(0);
      expect(await exists()).toBe("6");
      await c.query(body);
      expect(await exists()).toBe("0");
      const left = await c.query(`SELECT 1 FROM pg_type WHERE typname IN ('TaskStatus','ExpenseStatus','ApprovalKind') UNION ALL SELECT 1 FROM pg_proc WHERE proname LIKE 'team\\_%' OR proname IN ('task_guard','approval_guard','expense_guard','time_entry_guard')`);
      expect(left.rowCount).toBe(0);
      await c.query("ROLLBACK");
      expect(await exists()).toBe("6");
      expect((await notifications())?.t).toBe("\"TeamNotification\"");
    } finally {
      await c.end();
      await fresh.drop();
    }
  }, 120_000);
});
