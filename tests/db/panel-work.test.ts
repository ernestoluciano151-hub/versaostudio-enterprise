// Painel do membro, Fase 4 (ADR-034), contra a base pelo papel da aplicação: as tarefas da pessoa, mudar o
// estado (com o feed e o aviso a quem atribuiu), «O que fiz hoje», «Reportar ao Titular» (com o aviso a cada
// titular activo e sem o texto no feed) e as notificações, que só o destinatário lê.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { WorkDeps } from "@/application/panels/work";
import type { Actor } from "@/domain/identity/authorization";
import { connect, id, inTenant, insert, newUser, seedTenant, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let deps: WorkDeps;
let uc: typeof import("@/application/panels/work");
const now = () => new Date().toISOString();
const actors = {} as Record<"owner" | "owner2" | "admin" | "producer" | "staff" | "editor", Actor>;

async function member(role: Actor["role"], isActive = true): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: T.orgId, userId, role, isActive, updatedAt: now() });
  return { userId, organizationId: T.orgId, role, grants: [] };
}

/** Tarefa criada pelo produtor (pela aplicação, como a base exige), atribuída a `assigneeId`. */
async function taskFor(assigneeId: string, over: Record<string, unknown> = {}): Promise<string> {
  const taskId = id();
  await inTenant(app, T.orgId, actors.producer.userId, () => insert(app, "Task", {
    id: taskId, organizationId: T.orgId, title: `Tarefa ${taskId.slice(0, 5)}`, assigneeId, createdById: actors.producer.userId,
    projectId: T.projectId, dueAt: new Date(Date.now() + 3600_000).toISOString(), updatedAt: now(), ...over,
  }));
  return taskId;
}

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `pw-${id().slice(0, 6)}`);
  actors.owner = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  actors.owner2 = await member("OWNER");
  await member("OWNER", false); // desactivado: não recebe avisos
  actors.admin = await member("ADMIN");
  actors.producer = await member("PRODUCER");
  actors.staff = await member("CONTENT_MANAGER");
  actors.editor = await member("PRODUCER");
  uc = await import("@/application/panels/work");
  const { PrismaWorkStore } = await import("@/infra/panels/work-store");
  // Sem Redis a contar: o limite tem testes próprios.
  deps = { store: new PrismaWorkStore(), limiter: { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) }, clock: { now: () => new Date() } };
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
});

describe("tarefas", () => {
  it("cada um vê as suas, com projecto, cliente e quem atribuiu; muda o estado e o produtor é avisado", async () => {
    const mine = await taskFor(actors.staff.userId);
    await taskFor(actors.editor.userId);
    const view = await uc.loadMemberPanel(deps, actors.staff, { kind: "own", role: "CONTENT_MANAGER", showFinance: false });
    const all = [...view.tasks!.week, ...view.tasks!.noDue, ...view.tasks!.overdue];
    expect(all.map((t) => t.id)).toEqual([mine]);
    expect(all[0]).toMatchObject({ assignedBy: expect.stringContaining("Pessoa producer"), project: { code: expect.any(String), clientName: expect.any(String) } });

    expect(await uc.updateTaskStatus(deps, actors.staff, mine, "DONE")).toEqual({ ok: true, status: "DONE" });
    const row = (await owner.query(`SELECT status, "completedAt" FROM "Task" WHERE id = $1`, [mine])).rows[0];
    expect(row.status).toBe("DONE");
    expect(row.completedAt).not.toBeNull();
    const feed = (await owner.query(`SELECT kind, summary FROM "TeamActivity" WHERE "entityId" = $1`, [mine])).rows;
    expect(feed).toEqual([{ kind: "TASK_STATUS", summary: expect.stringContaining("Concluída") }]);

    const producerInbox = await deps.store.listNotifications(actors.producer, 20);
    expect(producerInbox.items.find((n) => n.title.includes("Concluída"))).toMatchObject({ kind: "TASK_STATUS", from: expect.stringContaining("Pessoa content_manager") });
    // Quem mudou não lê o aviso que gerou (é do produtor).
    expect((await deps.store.listNotifications(actors.staff, 20)).items).toEqual([]);

    // O desempenho conta-a.
    const after = await uc.loadMemberPanel(deps, actors.staff, { kind: "own", role: "CONTENT_MANAGER", showFinance: false });
    expect(after.tasks!.performance).toMatchObject({ completed: 1, withDue: 1, onTime: 1, onTimePct: 100 });
  });

  it("a de outra pessoa não se muda (e não se diz que existe); o produtor muda qualquer uma", async () => {
    const editors = await taskFor(actors.editor.userId);
    expect(await uc.updateTaskStatus(deps, actors.staff, editors, "DONE")).toEqual({ ok: false, code: "not_found" });
    expect((await owner.query(`SELECT status FROM "Task" WHERE id = $1`, [editors])).rows[0].status).toBe("TODO");
    expect((await uc.updateTaskStatus(deps, actors.producer, editors, "CANCELLED")).ok).toBe(true);
    // O próprio produtor criou-a: não se avisa a si mesmo.
    expect((await owner.query(`SELECT count(*)::int AS n FROM "TeamNotification" WHERE "entityId" = $1`, [editors])).rows[0].n).toBe(0);
  });
});

describe("«O que fiz hoje»", () => {
  it("fica no feed em nome próprio; o titular e o administrador vêem-no em supervisão", async () => {
    expect(await uc.logWork(deps, actors.editor, "Cortei o vídeo da campanha")).toEqual({ ok: true });
    const own = await uc.loadMemberPanel(deps, actors.editor, { kind: "own", role: "PRODUCER", showFinance: false });
    expect(own.today?.map((a) => a.summary)).toContain("Cortei o vídeo da campanha");
    const subject = { userId: actors.editor.userId, name: "Editor", role: "PRODUCER" as const, isActive: true };
    for (const viewer of [actors.owner, actors.admin]) {
      const seen = await uc.loadMemberPanel(deps, viewer, { kind: "supervise", role: "PRODUCER", subject, showFinance: false });
      expect(seen.today?.map((a) => a.summary)).toContain("Cortei o vídeo da campanha");
      expect(seen.lastActivityAt).not.toBeNull();
      expect(seen.notifications).toBeNull();
    }
  });
});

describe("«Reportar ao Titular»", () => {
  it("o reporte chega a cada titular activo; o feed não leva o texto; o administrador não o lê", async () => {
    const message = `Falta a bateria da câmara B ${id().slice(0, 6)}`;
    expect(await uc.reportToOwner(deps, actors.staff, { kind: "BLOCKER", urgent: true, message, attachmentFileId: null })).toEqual({ ok: true, notified: 2 });
    const report = (await owner.query(`SELECT id, kind, urgent FROM "TeamReport" WHERE message = $1`, [message])).rows[0];
    expect(report).toMatchObject({ kind: "BLOCKER", urgent: true });

    for (const o of [actors.owner, actors.owner2]) {
      const inbox = await deps.store.listNotifications(o, 20);
      expect(inbox.items.find((n) => n.body === message)).toMatchObject({ kind: "REPORT_RECEIVED", title: expect.stringMatching(/^Bloqueio urgente de Pessoa content_manager/) });
      expect(inbox.unread).toBeGreaterThan(0);
    }
    expect((await deps.store.listNotifications(actors.admin, 20)).items.some((n) => n.body === message)).toBe(false);
    const feed = (await owner.query(`SELECT summary FROM "TeamActivity" WHERE "entityId" = $1`, [report.id])).rows;
    expect(feed).toEqual([{ summary: "Reportou ao titular: bloqueio urgente" }]);
  });

  it("marcar como lida: só as suas, uma ou todas", async () => {
    const before = await deps.store.listNotifications(actors.owner2, 20);
    const first = before.items.find((n) => n.readAt === null)!;
    expect(await uc.markNotificationsRead(deps, actors.admin, first.id)).toEqual({ ok: true, changed: 0 });
    expect(await uc.markNotificationsRead(deps, actors.owner2, first.id)).toEqual({ ok: true, changed: 1 });
    const all = await uc.markNotificationsRead(deps, actors.owner2, null);
    expect(all).toEqual({ ok: true, changed: before.unread - 1 });
    expect((await deps.store.listNotifications(actors.owner2, 20)).unread).toBe(0);
  });
});
