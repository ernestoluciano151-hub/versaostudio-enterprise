// Convites de clientes no backoffice (proposta docs/roadmap/convites-clientes-proposta.md, migração 019): as
// regras que a base impõe ao ClientInvitation, mesmo que a aplicação erre. Um só convite em aberto por empresa e
// e-mail; depois de criado, um convite só muda para aceite ou revogado, uma vez, e o resto fica como nasceu.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ClientsDeps, InvitationMail } from "@/application/clients/manage-clients";
import type { Actor } from "@/domain/identity/authorization";
import { connect, id, inTenant, insert, seedTenant, SQLSTATE, sqlState, type Tenant } from "./helpers";

let owner: pg.Client;
let app: pg.Client;
let A: Tenant;

const hash = () => createHash("sha256").update(randomBytes(16)).digest("hex");
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
const email = (label: string) => `${label}-${id().slice(0, 8)}@cliente.test`;

async function invite(to: string, extra: Record<string, string | null> = {}): Promise<string> {
  const invitationId = id();
  await inTenant(app, A.orgId, A.ownerUserId, () =>
    insert(app, "ClientInvitation", { id: invitationId, organizationId: A.orgId, clientId: A.clientId, email: to, codeHash: hash(), expiresAt: inDays(7), createdById: A.ownerUserId, ...extra }));
  return invitationId;
}

const update = (invitationId: string, set: string, params: unknown[] = []) =>
  inTenant(app, A.orgId, A.ownerUserId, () => app.query(`UPDATE "ClientInvitation" SET ${set} WHERE id = $1`, [invitationId, ...params]));

let B: Tenant;
type Clients = typeof import("@/application/clients/manage-clients");
let clients: Clients;
let deps: ClientsDeps;
const mails: { to: string; mail: InvitationMail }[] = [];
const request = { ip: "10.9.0.1", userAgent: "vitest", headers: new Headers() };
const ownerOf = (t: Tenant): Actor => ({ userId: t.ownerUserId, organizationId: t.orgId, role: "OWNER", grants: [] });

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");
  app = await connect("app");
  A = await seedTenant(app, `ci-${id().slice(0, 6)}`);
  B = await seedTenant(app, `cj-${id().slice(0, 6)}`);
  const [{ db }, store, directory, codes] = await Promise.all([
    import("@/infra/db/prisma"), import("@/infra/clients/store"), import("@/infra/client-auth/directory"), import("@/infra/client-auth/invite-codes"),
  ]);
  clients = await import("@/application/clients/manage-clients");
  deps = {
    store: new store.PrismaClientsStore(),
    limiter: { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
    invitations: { codes: codes.inviteCodeFactory, clock: { now: () => new Date() }, directory: new directory.PrismaClientDirectory(db) },
    mailer: { configured: true, send: async (to, mail) => { mails.push({ to, mail }); } },
    siteUrl: "https://versaodigitallda.com",
  };
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
});

describe("um só convite em aberto por empresa e e-mail (D6)", () => {
  it("o segundo convite em aberto para o mesmo e-mail é recusado", async () => {
    const to = email("dup");
    await invite(to);
    expect(await sqlState(() => invite(to))).toBe(SQLSTATE.unique);
  });

  it("depois de revogado o anterior, há lugar para um novo; outro e-mail da mesma empresa também", async () => {
    const to = email("rev");
    const first = await invite(to);
    await update(first, `"revokedAt" = now()`);
    expect(await sqlState(() => invite(to))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => invite(email("outro")))).toBe(SQLSTATE.ok);
  });
});

describe("um convite só muda para aceite ou revogado (guarda da migração 019)", () => {
  it("o e-mail, o código, a empresa, a validade e o autor não mudam", async () => {
    const invitationId = await invite(email("imut"));
    for (const [set, params] of [
      [`email = $2`, [email("outro")]],
      [`"codeHash" = $2`, [hash()]],
      [`"expiresAt" = $2`, [inDays(30)]],
      [`"createdById" = NULL`, []],
    ] as const) {
      expect(await sqlState(() => update(invitationId, set, [...params])), set).toBe(SQLSTATE.check);
    }
  });

  it("um revogado não volta a estar em aberto nem se revoga outra vez com outra data", async () => {
    const invitationId = await invite(email("desfaz"));
    await update(invitationId, `"revokedAt" = now()`);
    expect(await sqlState(() => update(invitationId, `"revokedAt" = NULL`))).toBe(SQLSTATE.check);
    expect(await sqlState(() => update(invitationId, `"revokedAt" = now() + interval '1 day'`))).toBe(SQLSTATE.check);
  });

  it("um aceite não volta a estar em aberto", async () => {
    const userId = id();
    await insert(owner, "User", { id: userId, name: "Pessoa aceite", email: email("aceite"), updatedAt: new Date().toISOString() });
    const invitationId = await invite(email("aceite-conv"));
    await update(invitationId, `"acceptedAt" = now(), "acceptedUserId" = $2, "termsVersion" = 'v', "privacyVersion" = 'v'`, [userId]);
    expect(await sqlState(() => update(invitationId, `"acceptedAt" = NULL, "acceptedUserId" = NULL, "termsVersion" = NULL, "privacyVersion" = NULL`))).toBe(SQLSTATE.check);
  });

  it("revogar um convite em aberto continua a ser possível pela aplicação", async () => {
    const invitationId = await invite(email("ok"));
    expect(await sqlState(() => update(invitationId, `"revokedAt" = now()`))).toBe(SQLSTATE.ok);
  });
});

describe("rollback da base (docs/migrations/019)", () => {
  it("o SQL documentado tira o índice e a guarda (dentro de uma transacção revertida)", async () => {
    const down = /```sql\n([\s\S]*?)```/.exec(readFileSync("docs/migrations/019-convites-clientes.md", "utf8"))?.[1] ?? "";
    expect(down).toMatch(/^BEGIN;\n/);
    const objects = async () => (await owner.query(
      `SELECT (SELECT count(*)::int FROM pg_indexes WHERE indexname = 'ClientInvitation_one_open')
            + (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'ClientInvitation_guard')
            + (SELECT count(*)::int FROM pg_proc WHERE proname = 'client_invitation_guard') AS n`)).rows[0].n;
    expect(await objects()).toBe(3);
    await owner.query("BEGIN");
    try {
      await owner.query(down.replace(/^BEGIN;\n/, "").replace(/COMMIT;\n?$/, ""));
      expect(await objects()).toBe(0);
    } finally {
      await owner.query("ROLLBACK");
    }
    expect(await objects()).toBe(3);
  });
});

describe("casos de uso na base real (ADR-041)", () => {
  const audit = async (t: Tenant, entityId: string) => (await owner.query<{ action: string; after: unknown }>(
    `SELECT action, after FROM "AuditLog" WHERE "organizationId" = $1 AND "entityId" = $2 ORDER BY at, id`, [t.orgId, entityId])).rows;

  it("criar um cliente: fica na organização, com AuditLog sem dados pessoais; o mesmo e-mail outra vez é recusado", async () => {
    const mail = email("empresa");
    const r = await clients.createClient(deps, ownerOf(A), { type: "COMPANY", name: "Construtora Horizonte", legalName: "Construtora Horizonte, Lda.", taxId: "5002174308", email: mail, phone: "+244 923 000 000" }, request);
    if (!r.ok) throw new Error(r.code);
    const row = (await owner.query(`SELECT "organizationId", type::text, "legalName", "taxId", email FROM "Client" WHERE id = $1`, [r.id])).rows[0];
    expect(row).toEqual({ organizationId: A.orgId, type: "COMPANY", legalName: "Construtora Horizonte, Lda.", taxId: "5002174308", email: mail });
    const entries = await audit(A, r.id);
    expect(entries).toEqual([{ action: "client.created", after: { origin: "backoffice", type: "COMPANY", hasTaxId: true } }]);
    expect(JSON.stringify(entries)).not.toContain(mail);
    expect(await clients.createClient(deps, ownerOf(A), { type: "COMPANY", name: "Outra", email: mail.toUpperCase() }, request)).toMatchObject({ ok: false, code: "conflict" });
  });

  it("criar com «Enviar já o convite» (ADR-047): cliente, convite em hash e os dois AuditLog; o código só no fragmento do e-mail", async () => {
    const mail = email("convite-ao-criar");
    const r = await clients.createClient(deps, ownerOf(A), { type: "COMPANY", name: "Kianda Produções", email: mail, invite: "on" }, request);
    if (!r.ok) throw new Error(r.code);
    if (!r.invite?.ok) throw new Error(`convite: ${r.invite?.code}`);
    expect(r.invite).toMatchObject({ email: mail, emailOutcome: "sent" });
    const invitations = (await owner.query<{ id: string; clientId: string; codeHash: string }>(
      `SELECT id, "clientId", "codeHash" FROM "ClientInvitation" WHERE "organizationId" = $1 AND email = $2`, [A.orgId, mail])).rows;
    expect(invitations).toHaveLength(1);
    expect(invitations[0]).toMatchObject({ clientId: r.id, codeHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect((await audit(A, r.id)).map((e) => e.action)).toEqual(["client.created"]);
    expect((await audit(A, invitations[0]!.id)).map((e) => e.action)).toEqual(["client.portal_invite_created"]);
    const plain = r.invite.code.replace(/-/g, "");
    const hits = await owner.query(
      `SELECT 1 FROM "ClientInvitation" i WHERE i."organizationId" = $1 AND (i::text LIKE $2 OR i::text LIKE $3)
        UNION ALL SELECT 1 FROM "AuditLog" a WHERE a."organizationId" = $1 AND (a::text LIKE $2 OR a::text LIKE $3)
        UNION ALL SELECT 1 FROM "Client" c WHERE c."organizationId" = $1 AND (c::text LIKE $2 OR c::text LIKE $3)`, [A.orgId, `%${plain}%`, `%${r.invite.code}%`]);
    expect(hits.rowCount).toBe(0);
    const sent = mails.at(-1);
    expect(sent?.to).toBe(mail);
    expect(sent?.mail.link).toBe(`https://versaodigitallda.com/cliente/entrar?separador=convite#codigo=${r.invite.code}`);
    expect(sent?.mail.manualLink).toBe("https://versaodigitallda.com/cliente/entrar?separador=convite");
  });

  it("criar com a caixa e o e-mail a falhar: o cliente e o convite ficam; a resposta diz que o e-mail falhou", async () => {
    const mail = email("envio-falha");
    const failing: ClientsDeps = { ...deps, mailer: { configured: true, send: async () => { throw new Error("resend 503"); } } };
    const r = await clients.createClient(failing, ownerOf(A), { type: "INDIVIDUAL", name: "Ana Kiala", email: mail, invite: "on" }, request);
    if (!r.ok) throw new Error(r.code);
    expect(r.invite).toMatchObject({ ok: true, emailOutcome: "failed" });
    const open = await owner.query(`SELECT 1 FROM "ClientInvitation" WHERE "organizationId" = $1 AND "clientId" = $2 AND "acceptedAt" IS NULL AND "revokedAt" IS NULL`, [A.orgId, r.id]);
    expect(open.rowCount).toBe(1);
  });

  it("convidar outra vez o mesmo e-mail revoga o anterior; o código em claro não fica em lado nenhum", async () => {
    const to = email("pessoa");
    const first = await clients.inviteClientContact(deps, ownerOf(A), { clientId: A.clientId, email: to }, request);
    const second = await clients.inviteClientContact(deps, ownerOf(A), { clientId: A.clientId, email: to }, request);
    if (!first.ok || !second.ok) throw new Error("convite");
    expect(second.code).not.toBe(first.code);
    const rows = (await owner.query<{ id: string; open: boolean; codeHash: string }>(
      `SELECT id, ("acceptedAt" IS NULL AND "revokedAt" IS NULL) AS open, "codeHash" FROM "ClientInvitation" WHERE "organizationId" = $1 AND email = $2 ORDER BY "createdAt"`, [A.orgId, to])).rows;
    expect(rows.map((r) => r.open)).toEqual([false, true]);
    expect((await audit(A, rows[0]!.id)).map((e) => e.action)).toEqual(["client.portal_invite_created", "client.portal_invite_revoked"]);
    // Nem o código nem a mensagem em nenhuma coluna de texto do convite ou do registo de auditoria.
    for (const code of [first.code, second.code]) {
      const plain = code.replace(/-/g, "");
      const hits = await owner.query(
        `SELECT 1 FROM "ClientInvitation" i WHERE i."organizationId" = $1 AND (i::text LIKE $2 OR i::text LIKE $3)
          UNION ALL SELECT 1 FROM "AuditLog" a WHERE a."organizationId" = $1 AND (a::text LIKE $2 OR a::text LIKE $3)`, [A.orgId, `%${plain}%`, `%${code}%`]);
      expect(hits.rowCount).toBe(0);
    }
    expect(mails.at(-1)).toMatchObject({ to, mail: { code: second.code } });
  });

  it("um e-mail com conta (o do titular) é recusado; a empresa de outra organização não existe para quem convida", async () => {
    const ownerEmail = (await owner.query<{ email: string }>(`SELECT email FROM "User" WHERE id = $1`, [A.ownerUserId])).rows[0]!.email;
    expect(await clients.inviteClientContact(deps, ownerOf(A), { clientId: A.clientId, email: ownerEmail }, request)).toMatchObject({ ok: false, code: "conflict" });
    expect(await clients.inviteClientContact(deps, ownerOf(A), { clientId: B.clientId, email: email("x") }, request)).toEqual({ ok: false, code: "not_found" });
  });

  it("revogar: uma vez; outra vez diz que já não está em aberto; o de outra organização não existe", async () => {
    const created = await clients.inviteClientContact(deps, ownerOf(A), { clientId: A.clientId, email: email("revogar") }, request);
    if (!created.ok) throw new Error(created.code);
    const invitationId = (await owner.query<{ id: string }>(`SELECT id FROM "ClientInvitation" WHERE "organizationId" = $1 AND email = $2`, [A.orgId, created.email])).rows[0]!.id;
    expect(await clients.revokeClientInvitation(deps, ownerOf(B), invitationId, request)).toEqual({ ok: false, code: "not_found" });
    expect(await clients.revokeClientInvitation(deps, ownerOf(A), invitationId, request)).toEqual({ ok: true });
    expect(await clients.revokeClientInvitation(deps, ownerOf(A), invitationId, request)).toEqual({ ok: false, code: "not_open" });
    expect((await audit(A, invitationId)).map((e) => e.action)).toEqual(["client.portal_invite_created", "client.portal_invite_revoked"]);
  });

  it("dois convites em paralelo para a mesma pessoa: nenhum erro e fica um só em aberto", async () => {
    const to = email("paralelo");
    const results = await Promise.all([1, 2, 3].map(() => clients.inviteClientContact(deps, ownerOf(A), { clientId: A.clientId, email: to }, request)));
    for (const r of results) expect(r.ok || r.code === "conflict").toBe(true);
    const open = await owner.query(`SELECT 1 FROM "ClientInvitation" WHERE "organizationId" = $1 AND email = $2 AND "acceptedAt" IS NULL AND "revokedAt" IS NULL`, [A.orgId, to]);
    expect(open.rowCount).toBe(1);
  });

  it("lista e ficha: pesquisa por nome e NIF, contagens, quem criou; a organização B não vê os clientes da A", async () => {
    const mail = email("lista");
    const created = await clients.createClient(deps, ownerOf(A), { type: "COMPANY", name: "Mukumbi Eventos", taxId: "5417000123", email: mail }, request);
    if (!created.ok) throw new Error(created.code);
    await clients.inviteClientContact(deps, ownerOf(A), { clientId: created.id, email: email("contacto") }, request);
    for (const q of ["mukumbi", "5417000123"]) {
      const r = await clients.listClients(deps, ownerOf(A), q);
      if (!r.ok) throw new Error(r.code);
      expect(r.rows.map((c) => ({ id: c.id, openInvitations: c.openInvitations, portalUsers: c.portalUsers }))).toEqual([{ id: created.id, openInvitations: 1, portalUsers: 0 }]);
    }
    const inB = await clients.listClients(deps, ownerOf(B), "mukumbi");
    expect(inB).toMatchObject({ ok: true, rows: [] });
    expect(await clients.readClient(deps, ownerOf(B), created.id)).toEqual({ ok: false, code: "not_found" });
    const detail = await clients.readClient(deps, ownerOf(A), created.id);
    if (!detail.ok) throw new Error(detail.code);
    expect(detail.invitations).toHaveLength(1);
    expect(detail.invitations[0]).toMatchObject({ status: "pending", createdByName: expect.stringContaining("Pessoa owner-") });
  });
});
