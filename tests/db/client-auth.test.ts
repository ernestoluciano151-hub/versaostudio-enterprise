// Entrada do cliente (ADR-042 Fase 3) de ponta a ponta com o Better Auth real, o Postgres com RLS e o Redis:
// convite → conta só do portal, «Lembrar», código por e-mail (2FA e sem senha), separação equipa/cliente,
// isolamento entre empresas e entre organizações. Os e-mails ficam numa caixa em memória.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { ClientAuthDeps } from "@/application/client-auth/ports";
import type { Actor } from "@/domain/identity/authorization";
import type { IdentityDeps } from "@/infra/identity/container";
import { Browser } from "./auth-helpers";
import { connect, id, insert, seedTenant, setSessionTenant, type Tenant } from "./helpers";

type Invitation = typeof import("@/application/client-auth/invitation");
type ClientSignIn = typeof import("@/application/client-auth/sign-in");
type ResolveClient = typeof import("@/application/client-auth/resolve-client");
type TeamSignIn = typeof import("@/application/identity/sign-in");
type ResolveTeam = typeof import("@/application/identity/resolve-actor");
type Recover = typeof import("@/application/client-auth/recover");
type SecondStep = typeof import("@/application/client-auth/second-step");

let owner: pg.Client;
let app: pg.Client;
let invitation: Invitation, clientSignIn: ClientSignIn, resolveClient: ResolveClient, teamSignIn: TeamSignIn, resolveTeam: ResolveTeam;
let recover: Recover, secondStep: SecondStep;
let clientDeps: (browser: Browser, cookies?: string[]) => ClientAuthDeps;
let teamDeps: (browser: Browser) => IdentityDeps;
let hashPassword: (password: string) => Promise<string>;
const inbox: { kind: "access" | "2fa" | "reset"; to: string; value: string }[] = [];

let A: Tenant;
let B: Tenant;
let clientA2: string; // segunda empresa cliente na organização A
const STAFF_PASSWORD = "produção no Miramar às oito";
const PASSWORD = "cacimbo no miradouro da lua";

const ownerActor = (t: Tenant): Actor => ({ userId: t.ownerUserId, organizationId: t.orgId, role: "OWNER", grants: [] });

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");
  app = await connect("app");

  const [{ auth }, { redis }, { db }, store, events, attempts, teamGateway, crypto, directory, gateway, codes] = await Promise.all([
    import("@/infra/auth/auth"), import("@/infra/cache/redis"), import("@/infra/db/prisma"),
    import("@/infra/identity/identity-store"), import("@/infra/identity/auth-event-log"), import("@/infra/identity/attempt-store"),
    import("@/infra/identity/auth-gateway"), import("@/infra/identity/crypto"),
    import("@/infra/client-auth/directory"), import("@/infra/client-auth/gateway"), import("@/infra/client-auth/invite-codes"),
  ]);
  [invitation, clientSignIn, resolveClient, teamSignIn, resolveTeam] = await Promise.all([
    import("@/application/client-auth/invitation"), import("@/application/client-auth/sign-in"),
    import("@/application/client-auth/resolve-client"), import("@/application/identity/sign-in"), import("@/application/identity/resolve-actor"),
  ]);
  [recover, secondStep] = await Promise.all([import("@/application/client-auth/recover"), import("@/application/client-auth/second-step")]);
  const hasher = new crypto.Argon2PasswordHasher(db);
  hashPassword = (p) => hasher.hash(p);

  clientDeps = (browser, cookies) => {
    const sink = (h: Headers) => { cookies?.push(...h.getSetCookie()); browser.absorb(h); };
    return {
      gateway: new teamGateway.BetterAuthGateway(auth, sink),
      client: new gateway.BetterAuthClientGateway(auth, sink),
      attempts: new attempts.RedisAttemptStore(redis()),
      events: new events.PrismaAuthEventLog(db),
      directory: new directory.PrismaClientDirectory(db),
      email: {
        configured: true,
        sendAccessCode: async (to, code) => { inbox.push({ kind: "access", to, value: code }); },
        sendSecondFactorCode: async (to, code) => { inbox.push({ kind: "2fa", to, value: code }); },
        sendPasswordReset: async (to, link) => { inbox.push({ kind: "reset", to, value: link }); },
      },
      whatsapp: { configured: false },
      codes: codes.inviteCodeFactory,
      hasher,
      clock: { now: () => new Date() },
    };
  };
  teamDeps = (browser) => ({
    gateway: new teamGateway.BetterAuthGateway(auth, browser.absorb),
    attempts: new attempts.RedisAttemptStore(redis()),
    events: new events.PrismaAuthEventLog(db),
    store: new store.PrismaIdentityStore(db),
    email: { configured: false, sendPasswordReset: async () => { throw new Error("sem e-mail"); } },
    tokens: crypto.tokenFactory,
    hasher,
    clock: { now: () => new Date() },
  });

  A = await seedTenant(app, `pa-${id().slice(0, 6)}`);
  clientA2 = id();
  await insert(app, "Client", { id: clientA2, organizationId: A.orgId, name: "Segunda Empresa", email: `seg-${clientA2}@exemplo.ao`, updatedAt: new Date().toISOString() });
  B = await seedTenant(app, `pb-${id().slice(0, 6)}`);
  await setSessionTenant(app, null);
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
  const { redis } = await import("@/infra/cache/redis");
  redis().disconnect();
});

let ipSeq = 0;
const freshBrowser = () => new Browser(`10.40.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`);
const uniqueEmail = (label: string) => `${label}-${id().slice(0, 8)}@cliente.test`;

/** Convite gerado pela equipa (o caso de uso real) e activado pelo cliente: devolve o e-mail e o userId. */
async function onboard(t: Tenant, clientId: string, label: string, browser = freshBrowser(), cookies?: string[]) {
  const email = uniqueEmail(label);
  const created = await invitation.createClientInvitation(clientDeps(browser), ownerActor(t), { clientId, email }, browser.request());
  if (!created.ok) throw new Error(`convite: ${created.code}`);
  const activated = await invitation.activateInvitation(clientDeps(browser, cookies), { code: created.code, name: `Pessoa ${label}`, taxId: "", password: PASSWORD, acceptTerms: true }, browser.request());
  expect(activated).toEqual({ ok: true, signedIn: true, email });
  const userId = (await owner.query<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [email])).rows[0]!.id;
  return { email, userId, browser, code: created.code };
}

async function staffWithPassword(t: Tenant): Promise<string> {
  const email = (await owner.query<{ email: string }>(`SELECT email FROM "User" WHERE id = $1`, [t.ownerUserId])).rows[0]!.email;
  await owner.query(`DELETE FROM "Account" WHERE "userId" = $1`, [t.ownerUserId]);
  await insert(owner, "Account", { id: id(), userId: t.ownerUserId, accountId: t.ownerUserId, providerId: "credential", password: await hashPassword(STAFF_PASSWORD), updatedAt: new Date().toISOString() });
  return email;
}

describe("convite", () => {
  it("a conta nasce só com acesso ao portal: sem Membership, com a ligação, o aceite e o registo de auditoria", async () => {
    const { userId, browser, code } = await onboard(A, A.clientId, "ana");
    const memberships = await owner.query(`SELECT 1 FROM app_user_memberships($1)`, [userId]);
    expect(memberships.rows).toHaveLength(0);
    const links = await owner.query(`SELECT "clientId", "isPrimary" FROM app_client_portal_links($1)`, [userId]);
    expect(links.rows).toEqual([{ clientId: A.clientId, isPrimary: true }]);

    const inv = await owner.query(`SELECT "acceptedUserId", "termsVersion", "privacyVersion", "codeHash" FROM "ClientInvitation" WHERE "acceptedUserId" = $1`, [userId]);
    expect(inv.rows).toHaveLength(1);
    expect(inv.rows[0].termsVersion).toMatch(/^\d{4}-/);
    expect(inv.rows[0].codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(inv.rows)).not.toContain(code.replaceAll("-", ""));

    const audit = await owner.query(`SELECT action FROM "AuditLog" WHERE "organizationId" = $1 AND action LIKE 'client.portal_%'`, [A.orgId]);
    expect(audit.rows.map((r) => r.action)).toEqual(expect.arrayContaining(["client.portal_invite_created", "client.portal_access_activated"]));

    // O mesmo código não serve duas vezes.
    expect(await invitation.previewInvitation(clientDeps(browser), code, browser.request())).toEqual({ ok: false, code: "invalid_token" });
  });

  it("o NIF declarado só preenche um vazio, e fica auditado sem o valor", async () => {
    const browser = freshBrowser();
    const email = uniqueEmail("nif");
    const created = await invitation.createClientInvitation(clientDeps(browser), ownerActor(B), { clientId: B.clientId, email }, browser.request());
    if (!created.ok) throw new Error("convite");
    expect(await invitation.previewInvitation(clientDeps(browser), created.code, browser.request())).toMatchObject({ ok: true, preview: { companyHasTaxId: false } });
    await invitation.activateInvitation(clientDeps(browser), { code: created.code, name: "Pessoa NIF", taxId: "5000.987.654", password: PASSWORD, acceptTerms: true }, browser.request());
    await setSessionTenant(owner, B.orgId);
    expect((await owner.query(`SELECT "taxId" FROM "Client" WHERE id = $1`, [B.clientId])).rows[0].taxId).toBe("5000987654");
    const audit = await owner.query(`SELECT after FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'client.tax_id_declared'`, [B.orgId]);
    await setSessionTenant(owner, null);
    expect(audit.rows).toHaveLength(1);
    expect(JSON.stringify(audit.rows[0].after)).not.toContain("5000987654");
  });

  it("gerar convite para uma empresa de outra organização: não encontrado (o RLS e o filtro por organização)", async () => {
    const browser = freshBrowser();
    expect(await invitation.createClientInvitation(clientDeps(browser), ownerActor(A), { clientId: B.clientId, email: uniqueEmail("x") }, browser.request())).toEqual({ ok: false, code: "not_found" });
  });

  it("RLS: a organização B não vê os convites da A; a aplicação não apaga convites", async () => {
    await setSessionTenant(app, B.orgId);
    const seen = await app.query(`SELECT "organizationId" FROM "ClientInvitation"`);
    expect(seen.rows.every((r) => r.organizationId === B.orgId)).toBe(true);
    await expect(app.query(`DELETE FROM "ClientInvitation"`)).rejects.toMatchObject({ code: "42501" });
    await setSessionTenant(app, null);
    expect((await app.query(`SELECT 1 FROM "ClientInvitation"`)).rows).toHaveLength(0);
  });
});

describe("sessão e «Lembrar este dispositivo»", () => {
  it("sem «Lembrar» o cookie da sessão acaba com o browser; com «Lembrar» dura (Max-Age)", async () => {
    const { email } = await onboard(A, A.clientId, "lembrar");
    const sessionCookie = (lines: string[]) => lines.find((l) => /session_token=[^;]+/.test(l) && !/max-age=0/i.test(l));

    const plain: string[] = [];
    const b1 = freshBrowser();
    expect(await clientSignIn.signInClient(clientDeps(b1, plain), { email, password: PASSWORD, remember: false }, b1.request())).toEqual({ ok: true, next: "signed_in" });
    expect(sessionCookie(plain)).toBeDefined();
    expect(sessionCookie(plain)).not.toMatch(/max-age=/i);

    const kept: string[] = [];
    const b2 = freshBrowser();
    expect(await clientSignIn.signInClient(clientDeps(b2, kept), { email, password: PASSWORD, remember: true }, b2.request())).toEqual({ ok: true, next: "signed_in" });
    expect(sessionCookie(kept)).toMatch(/max-age=\d+/i);
  });
});

describe("cliente A e cliente B", () => {
  it("cada um resolve para a sua empresa; nenhum resolve na equipa", async () => {
    const a = await onboard(A, A.clientId, "cli-a");
    const a2 = await onboard(A, clientA2, "cli-a2");
    const b = await onboard(B, B.clientId, "cli-b");
    for (const [who, org, client] of [[a, A.orgId, A.clientId], [a2, A.orgId, clientA2], [b, B.orgId, B.clientId]] as const) {
      const r = await resolveClient.resolveClientActor(clientDeps(who.browser), who.browser.request().headers);
      expect(r).toMatchObject({ status: "ok", actor: { role: "CLIENT", grants: [], organizationId: org, clientId: client } });
      // Na equipa (/admin) a mesma sessão não tem acesso.
      expect((await resolveTeam.resolveActor(teamDeps(who.browser), who.browser.request().headers)).status).toBe("no_access");
    }
  });
});

describe("conta da equipa no portal", () => {
  it("a senha certa da equipa recebe «Credenciais inválidas» e não abre sessão", async () => {
    const email = await staffWithPassword(A);
    const browser = freshBrowser();
    expect(await clientSignIn.signInClient(clientDeps(browser), { email, password: STAFF_PASSWORD, remember: false }, browser.request())).toEqual({ ok: false, code: "invalid_credentials" });
    expect(browser.names().some((n) => n.includes("session_token"))).toBe(false);
  });

  it("com sessão da equipa aberta, o portal diz not_client", async () => {
    const email = await staffWithPassword(A);
    const browser = freshBrowser();
    expect(await teamSignIn.signIn(teamDeps(browser), { email, password: STAFF_PASSWORD }, browser.request())).toMatchObject({ ok: true });
    expect((await resolveClient.resolveClientActor(clientDeps(browser), browser.request().headers)).status).toBe("not_client");
  });

  it("um desafio de 2FA da equipa nunca recebe código por e-mail pelo portal", async () => {
    const email = await staffWithPassword(B);
    await owner.query(`UPDATE "User" SET "twoFactorEnabled" = true WHERE id = $1`, [B.ownerUserId]);
    const browser = freshBrowser();
    expect(await teamSignIn.signIn(teamDeps(browser), { email, password: STAFF_PASSWORD }, browser.request())).toEqual({ ok: true, next: "mfa" });
    const before = inbox.length;
    expect(await clientSignIn.resendSecondFactorCode(clientDeps(browser), browser.request())).toEqual({ ok: false, code: "invalid_code" });
    expect(inbox.length).toBe(before);
  });
});

describe("verificação em dois passos do cliente (código por e-mail)", () => {
  it("senha → código no e-mail da conta → sessão; código errado recusado", async () => {
    const { email, userId } = await onboard(A, A.clientId, "dois-passos");
    await owner.query(`UPDATE "User" SET "twoFactorEnabled" = true WHERE id = $1`, [userId]);
    const browser = freshBrowser();
    const deps = clientDeps(browser);
    expect(await clientSignIn.signInClient(deps, { email, password: PASSWORD, remember: false }, browser.request())).toEqual({ ok: true, next: "code" });
    const mail = inbox.filter((m) => m.kind === "2fa" && m.to === email).at(-1);
    expect(mail?.value).toMatch(/^\d{6}$/);
    expect(browser.names().some((n) => n.endsWith("session_token"))).toBe(false);

    const wrong = String((Number(mail!.value) + 1) % 1_000_000).padStart(6, "0");
    expect(await clientSignIn.verifyClientSecondFactor(deps, { code: wrong }, browser.request())).toEqual({ ok: false, code: "invalid_code" });
    expect(await clientSignIn.verifyClientSecondFactor(deps, { code: mail!.value }, browser.request())).toEqual({ ok: true });
    expect((await resolveClient.resolveClientActor(deps, browser.request().headers)).status).toBe("ok");

    // Com o 2FA ligado, não há código sem senha.
    const other = freshBrowser();
    const sent = inbox.length;
    expect(await clientSignIn.requestAccessCode(clientDeps(other), { email, channel: "email" }, other.request())).toEqual({ ok: true });
    expect(inbox.length).toBe(sent);
  });
});

describe("código de acesso sem senha", () => {
  it("pedido → código por e-mail → sessão do cliente; o código não serve duas vezes", async () => {
    const { email } = await onboard(A, clientA2, "codigo");
    const browser = freshBrowser();
    const deps = clientDeps(browser);
    expect(await clientSignIn.requestAccessCode(deps, { email, channel: "email" }, browser.request())).toEqual({ ok: true });
    const mail = inbox.filter((m) => m.kind === "access" && m.to === email).at(-1);
    expect(mail?.value).toMatch(/^\d{6}$/);
    // Na base o código não está em claro.
    expect((await owner.query(`SELECT 1 FROM "Verification" WHERE value LIKE $1`, [`%${mail!.value}%`])).rows).toHaveLength(0);

    expect(await clientSignIn.signInWithAccessCode(deps, { email, code: mail!.value }, browser.request())).toEqual({ ok: true });
    expect(await resolveClient.resolveClientActor(deps, browser.request().headers)).toMatchObject({ status: "ok", actor: { clientId: clientA2 } });

    const again = freshBrowser();
    expect(await clientSignIn.signInWithAccessCode(clientDeps(again), { email, code: mail!.value }, again.request())).toEqual({ ok: false, code: "invalid_code" });

    // A senha continua a funcionar depois de entrar por código (o e-mail está confirmado desde o convite).
    const pw = freshBrowser();
    expect(await clientSignIn.signInClient(clientDeps(pw), { email, password: PASSWORD, remember: false }, pw.request())).toEqual({ ok: true, next: "signed_in" });
  });

  it("e-mail da equipa ou desconhecido: a mesma resposta e nenhum e-mail", async () => {
    const staff = await staffWithPassword(A);
    const sent = inbox.length;
    for (const email of [staff, uniqueEmail("ninguem")]) {
      const browser = freshBrowser();
      expect(await clientSignIn.requestAccessCode(clientDeps(browser), { email, channel: "email" }, browser.request())).toEqual({ ok: true });
    }
    expect(inbox.length).toBe(sent);
  });
});

// ADR-042 Fase 7: os dois casos de uso da conta do cliente que só tinham testes com dados falsos.
describe("recuperar a palavra-passe e ligar o segundo passo", () => {
  it("recuperação: só a conta do portal recebe o link; equipa e desconhecido têm a mesma resposta, sem e-mail", async () => {
    const { email } = await onboard(A, A.clientId, "recuperar");
    const link = (token: string) => `https://portal.test/cliente/entrar/redefinir?token=${token}`;
    const browser = freshBrowser();
    expect(await recover.requestClientPasswordReset(clientDeps(browser), email.toUpperCase(), browser.request(), link)).toEqual({ ok: true });
    const mail = inbox.filter((m) => m.kind === "reset" && m.to === email).at(-1);
    expect(mail?.value).toMatch(/^https:\/\/portal\.test\/cliente\/entrar\/redefinir\?token=.+/);

    const staff = await staffWithPassword(B);
    const sent = inbox.length;
    for (const other of [staff, uniqueEmail("sem-conta")]) {
      const b = freshBrowser();
      expect(await recover.requestClientPasswordReset(clientDeps(b), other, b.request(), link)).toEqual({ ok: true });
    }
    expect(inbox.length).toBe(sent);
    const bad = freshBrowser();
    expect(await recover.requestClientPasswordReset(clientDeps(bad), "isto não é um e-mail", bad.request(), link)).toMatchObject({ ok: false, code: "invalid_input" });
    const events = await owner.query<{ success: boolean; reason: string }>(`SELECT success, reason FROM "AuthEvent" WHERE type = 'PASSWORD_RESET_REQUESTED' AND email = $1`, [email]);
    expect(events.rows).toEqual([{ success: true, reason: "portal" }]);
  });

  it("segundo passo: pede a palavra-passe certa, fica na conta e no registo; desliga-se da mesma forma", async () => {
    const { userId, browser } = await onboard(A, A.clientId, "segundo-passo");
    const deps = clientDeps(browser);
    const resolved = await resolveClient.resolveClientActor(deps, browser.request().headers);
    if (resolved.status !== "ok") throw new Error(`sessão: ${resolved.status}`);
    const enabled = async () => (await owner.query<{ on: boolean }>(`SELECT "twoFactorEnabled" AS on FROM "User" WHERE id = $1`, [userId])).rows[0]!.on;

    expect(await secondStep.setClientSecondStep(deps, resolved.actor, true, "", browser.request())).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await secondStep.setClientSecondStep(deps, resolved.actor, true, "não é esta", browser.request())).toMatchObject({ ok: false, code: "invalid_password" });
    expect(await enabled()).toBe(false);
    expect(await secondStep.setClientSecondStep(deps, resolved.actor, true, PASSWORD, browser.request())).toEqual({ ok: true, enabled: true });
    expect(await enabled()).toBe(true);
    expect(await secondStep.setClientSecondStep(deps, resolved.actor, false, PASSWORD, browser.request())).toEqual({ ok: true, enabled: false });
    expect(await enabled()).toBe(false);
    const events = await owner.query<{ type: string; success: boolean }>(`SELECT type, success FROM "AuthEvent" WHERE "userId" = $1 AND type IN ('MFA_ENABLED', 'MFA_DISABLED') ORDER BY at`, [userId]);
    expect(events.rows).toEqual([{ type: "MFA_ENABLED", success: false }, { type: "MFA_ENABLED", success: true }, { type: "MFA_DISABLED", success: true }]);
  });
});
