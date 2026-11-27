// Painéis da equipa, Fase 3 (ADR-034) contra a base: o membro pedido só se encontra na organização de quem
// pede (RLS e filtro), a escolha mostra só membros activos do papel, e a supervisão fica no AuditLog uma vez
// por meia hora, pelo papel da aplicação.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { PanelDeps } from "@/application/panels/open-panel";
import type { Actor } from "@/domain/identity/authorization";
import { connect, id, insert, newUser, seedTenant, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let other: Tenant;
let deps: PanelDeps;
let uc: typeof import("@/application/panels/open-panel");
let ownerActor: Actor;
const now = () => new Date().toISOString();
const request = { ip: "10.0.0.9", userAgent: "teste-paineis" };

async function member(role: string, t: Tenant = T, isActive = true): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, isActive, updatedAt: now() });
  return { userId, organizationId: t.orgId, role: role as Actor["role"], grants: [] };
}

const supervisions = async (actorId: string, subjectId: string) =>
  (await owner.query<{ n: number; after: unknown; ip: string }>(
    `SELECT count(*) OVER ()::int AS n, after, ip FROM "AuditLog" WHERE action = 'panel.supervise' AND "actorId" = $1 AND "entityId" = $2`, [actorId, subjectId])).rows;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `pn-${id().slice(0, 6)}`);
  other = await seedTenant(app, `pn2-${id().slice(0, 6)}`);
  ownerActor = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  uc = await import("@/application/panels/open-panel");
  const { panelDeps } = await import("@/infra/panels/panel-store");
  deps = panelDeps();
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
});

describe("supervisão pela base", () => {
  it("o OWNER abre o painel de um membro: só leitura, com valores, registado uma vez por meia hora", async () => {
    const staff = await member("STAFF");
    const first = await uc.openPanel(deps, ownerActor, "colaborador", staff.userId, request);
    expect(first).toMatchObject({ kind: "supervise", role: "STAFF", showFinance: true, subject: { userId: staff.userId, role: "STAFF", isActive: true } });
    await uc.openPanel(deps, ownerActor, "colaborador", staff.userId, request);
    const rows = await supervisions(T.ownerUserId, staff.userId);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ after: { panel: "colaborador", subjectRole: "STAFF" }, ip: "10.0.0.9" });
  });

  it("o ADMIN também, sem valores; cada supervisor tem o seu registo", async () => {
    const admin = await member("ADMIN");
    const editor = await member("EDITOR");
    expect(await uc.openPanel(deps, admin, "editor", editor.userId, request)).toMatchObject({ kind: "supervise", showFinance: false });
    expect((await supervisions(admin.userId, editor.userId)).length).toBe(1);
  });

  it("membro de outra organização: 404 para o OWNER, 403 para quem não supervisiona, nada registado", async () => {
    const outsider = await member("STAFF", other);
    expect((await uc.openPanel(deps, ownerActor, "colaborador", outsider.userId, request)).kind).toBe("not_found");
    const producer = await member("PRODUCER");
    expect((await uc.openPanel(deps, producer, "colaborador", outsider.userId, request)).kind).toBe("forbidden");
    expect((await supervisions(T.ownerUserId, outsider.userId)).length).toBe(0);
  });

  it("desactivado: 404; noutro painel: leva ao certo", async () => {
    const gone = await member("EDITOR", T, false);
    expect((await uc.openPanel(deps, ownerActor, "editor", gone.userId, request)).kind).toBe("not_found");
    const photo = await member("PHOTOGRAPHER");
    expect(await uc.openPanel(deps, ownerActor, "editor", photo.userId, request)).toEqual({ kind: "redirect", to: `/admin/painel/fotografo?membro=${photo.userId}` });
  });

  it("escolher: só os activos do papel nesta organização, por nome", async () => {
    const a = await member("VIDEOGRAPHER");
    await member("VIDEOGRAPHER", T, false);
    await member("VIDEOGRAPHER", other);
    const view = await uc.openPanel(deps, ownerActor, "videografo", undefined, request);
    if (view.kind !== "choose") throw new Error(view.kind);
    expect(view.members.map((m) => m.userId)).toEqual([a.userId]);
  });
});
