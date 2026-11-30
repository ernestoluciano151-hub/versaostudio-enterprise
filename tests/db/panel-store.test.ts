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
    const staff = await member("CONTENT_MANAGER");
    const first = await uc.openPanel(deps, ownerActor, "conteudo", staff.userId, request);
    expect(first).toMatchObject({ kind: "supervise", role: "CONTENT_MANAGER", showFinance: true, subject: { userId: staff.userId, role: "CONTENT_MANAGER", isActive: true } });
    await uc.openPanel(deps, ownerActor, "conteudo", staff.userId, request);
    // O endereço antigo redirecciona sem ler o membro nem registar nada (ADR-040).
    expect(await uc.openPanel(deps, ownerActor, "colaborador", staff.userId, request)).toEqual({ kind: "redirect", to: `/admin/painel/conteudo?membro=${staff.userId}` });
    const rows = await supervisions(T.ownerUserId, staff.userId);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ after: { panel: "conteudo", subjectRole: "CONTENT_MANAGER" }, ip: "10.0.0.9" });
  });

  it("o ADMIN também, sem valores; cada supervisor tem o seu registo", async () => {
    const admin = await member("ADMIN");
    const editor = await member("PRODUCER");
    expect(await uc.openPanel(deps, admin, "produtor", editor.userId, request)).toMatchObject({ kind: "supervise", showFinance: false });
    expect((await supervisions(admin.userId, editor.userId)).length).toBe(1);
  });

  it("membro de outra organização: 404 para o OWNER, 403 para quem não supervisiona, nada registado", async () => {
    const outsider = await member("CONTENT_MANAGER", other);
    expect((await uc.openPanel(deps, ownerActor, "conteudo", outsider.userId, request)).kind).toBe("not_found");
    const producer = await member("PRODUCER");
    expect((await uc.openPanel(deps, producer, "conteudo", outsider.userId, request)).kind).toBe("forbidden");
    expect((await supervisions(T.ownerUserId, outsider.userId)).length).toBe(0);
  });

  it("desactivado: 404; noutro painel: leva ao certo", async () => {
    const gone = await member("PRODUCER", T, false);
    expect((await uc.openPanel(deps, ownerActor, "produtor", gone.userId, request)).kind).toBe("not_found");
    const photo = await member("CONTENT_MANAGER");
    expect(await uc.openPanel(deps, ownerActor, "produtor", photo.userId, request)).toEqual({ kind: "redirect", to: `/admin/painel/conteudo?membro=${photo.userId}` });
  });

  it("escolher: só os activos do papel nesta organização, por nome", async () => {
    // Numa organização só deste teste: as outras já têm produtores dos testes acima.
    const U = await seedTenant(app, `pn3-${id().slice(0, 6)}`);
    const a = await member("PRODUCER", U);
    await member("PRODUCER", U, false);
    await member("PRODUCER", other);
    const view = await uc.openPanel(deps, { userId: U.ownerUserId, organizationId: U.orgId, role: "OWNER", grants: [] }, "produtor", undefined, request);
    if (view.kind !== "choose") throw new Error(view.kind);
    expect(view.members.map((m) => m.userId)).toEqual([a.userId]);
  });
});
