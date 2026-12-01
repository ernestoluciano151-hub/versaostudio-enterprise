// Pedido de orçamento anónimo na base (SP-3, ADR-032 §2.1): a organização do site vem da configuração, o lead
// e o AuditLog entram juntos, a RLS mantém cada organização com os seus, e o AuditLog não leva dados pessoais.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { LeadDraft } from "@/application/leads/submit-public-lead";
import type { Actor } from "@/domain/identity/authorization";
import { connect, id, seedTenant, type Tenant } from "./helpers";

let owner: pg.Client;
let app: pg.Client;
let T: Tenant;
let other: Tenant;
let Store: typeof import("@/infra/leads/lead-store").PrismaLeadStore;

const draft = (name: string): LeadDraft => ({
  name, phone: "+244 923 456 789", email: "ana@exemplo.ao", company: null, taxId: "5417000000", serviceKey: "fotografia", serviceLabel: "Fotografia",
  package: "Meia Jornada", budget: "5m-15m", message: "Casamento em Dezembro.", utmSource: "instagram", utmMedium: null, utmCampaign: "natal",
  utmTerm: null, utmContent: null, referrer: "https://www.google.com/", landingPage: "/servicos/fotografia",
});
const meta = { ip: "102.0.0.9", userAgent: "Teste", privacyVersion: "2026-11-24" };
const actorOf = (t: Tenant): Actor => ({ userId: t.ownerUserId, organizationId: t.orgId, role: "OWNER", grants: [] });

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `ld-${id().slice(0, 6)}`);
  other = await seedTenant(app, `ld2-${id().slice(0, 6)}`);
  Store = (await import("@/infra/leads/lead-store")).PrismaLeadStore;
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
});

describe("lead anónimo do site", () => {
  it("fica na organização do site, com o AuditLog de sistema na mesma transacção", async () => {
    const { id: leadId } = await new Store(T.orgId).create(draft("Ana Mbala"), meta);
    const lead = await owner.query(`SELECT "organizationId", name, phone, "taxId", "serviceInterest", "budgetRange", "utmSource", "landingPage", status FROM "Lead" WHERE id = $1`, [leadId]);
    expect(lead.rows[0]).toEqual({ organizationId: T.orgId, name: "Ana Mbala", phone: "+244 923 456 789", taxId: "5417000000", serviceInterest: "Fotografia · Meia Jornada", budgetRange: "5m-15m", utmSource: "instagram", landingPage: "/servicos/fotografia", status: "NEW" });
    const audit = await owner.query(`SELECT "organizationId", "actorId", "actorType", action, after, ip FROM "AuditLog" WHERE "entityType" = 'Lead' AND "entityId" = $1`, [leadId]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ organizationId: T.orgId, actorId: null, actorType: "SYSTEM", action: "lead.create", ip: "102.0.0.9" });
    expect(audit.rows[0].after).toEqual({ origin: "site", service: "fotografia", budget: "5m-15m", consent: true, privacyVersion: "2026-11-24" });
    // Os dados pessoais (o NIF incluído) ficam só no Lead (apagáveis a pedido); o AuditLog é append-only.
    expect(JSON.stringify(audit.rows[0])).not.toMatch(/Ana|923|exemplo\.ao|5417000000/);
  });

  it("a base recusa um NIF fora do formato e uma faixa de orçamento desconhecida (migração 019)", async () => {
    const before = await owner.query(`SELECT count(*)::int AS n FROM "Lead"`);
    await expect(new Store(T.orgId).create({ ...draft("NIF mau"), taxId: "123 456" }, meta)).rejects.toThrow();
    await expect(new Store(T.orgId).create({ ...draft("Faixa má"), budget: "1-milhao" as LeadDraft["budget"] }, meta)).rejects.toThrow();
    const after = await owner.query(`SELECT count(*)::int AS n FROM "Lead"`);
    expect(after.rows[0].n).toBe(before.rows[0].n);
    const ok = await new Store(T.orgId).create({ ...draft("Sem NIF"), taxId: null, budget: null }, meta);
    const row = await owner.query(`SELECT "taxId", "budgetRange" FROM "Lead" WHERE id = $1`, [ok.id]);
    expect(row.rows[0]).toEqual({ taxId: null, budgetRange: null });
  });

  it("uma organização que não existe é recusada pela base, sem lead nem AuditLog", async () => {
    const before = await owner.query(`SELECT count(*)::int AS n FROM "Lead"`);
    await expect(new Store("00000000-0000-4000-8000-000000000000").create(draft("Ninguém"), meta)).rejects.toThrow();
    const after = await owner.query(`SELECT count(*)::int AS n FROM "Lead"`);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it("sem organização configurada, nada é escrito", async () => {
    await expect(new Store(null).create(draft("Ninguém"), meta)).rejects.toThrow(/não configurada/);
  });

  it("a lista do backoffice mostra só os pedidos da organização de quem a abre", async () => {
    await new Store(other.orgId).create(draft("Pedido da outra"), meta);
    const mine = await new Store(T.orgId).latest(actorOf(T), 100);
    expect(mine.map((l) => l.name)).toContain("Ana Mbala");
    expect(mine.map((l) => l.name)).not.toContain("Pedido da outra");
    const theirs = await new Store(T.orgId).latest(actorOf(other), 100);
    expect(theirs.map((l) => l.name)).toEqual(["Pedido da outra"]);
  });

  it("o papel da aplicação não lê leads sem contexto (RLS)", async () => {
    const c = await connect("app");
    try {
      const r = await c.query(`SELECT count(*)::int AS n FROM "Lead"`);
      expect(r.rows[0].n).toBe(0);
    } finally {
      await c.end();
    }
  });
});
