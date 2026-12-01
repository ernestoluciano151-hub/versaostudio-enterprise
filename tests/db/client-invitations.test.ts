// Convites de clientes no backoffice (proposta docs/roadmap/convites-clientes-proposta.md, migração 019): as
// regras que a base impõe ao ClientInvitation, mesmo que a aplicação erre. Um só convite em aberto por empresa e
// e-mail; depois de criado, um convite só muda para aceite ou revogado, uma vez, e o resto fica como nasceu.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

beforeAll(async () => {
  owner = await connect("owner");
  app = await connect("app");
  A = await seedTenant(app, `ci-${id().slice(0, 6)}`);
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
