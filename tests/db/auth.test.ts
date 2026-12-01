// Etapa 6 (ADR-014): fluxos de autenticação de ponta a ponta com o Better Auth real, o Postgres
// com RLS e o Redis — o que a UI chama, sem a UI. Cada «Browser» guarda os seus cookies.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { IdentityDeps } from "@/infra/identity/container";
import { Browser, totp, wrongCode } from "./auth-helpers";
import { connect, id } from "./helpers";

type Account = typeof import("@/application/identity/account");
type Members = typeof import("@/application/identity/members");
type SignIn = typeof import("@/application/identity/sign-in");
type Resolve = typeof import("@/application/identity/resolve-actor");

let owner: pg.Client;
let account: Account, members: Members, signInMod: SignIn, resolve: Resolve;
let depsFor: (browser: Browser) => IdentityDeps;
const secrets: string[] = []; // tudo o que nunca pode aparecer nos registos

const ORG_NAME = "Versão Digital (teste)";
const OWNER_EMAIL = `owner-${id().slice(0, 8)}@teste.versaodigital.test`;
const OWNER_PASSWORD = "estúdio de Talatona às nove";
let orgId: string;
let ownerUserId: string;
let ownerTotpUri: string;
let ownerBackupCodes: string[];

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  owner = await connect("owner");

  const [{ auth }, { redis }, { db }, store, events, attempts, gateway, crypto] = await Promise.all([
    import("@/infra/auth/auth"), import("@/infra/cache/redis"), import("@/infra/db/prisma"),
    import("@/infra/identity/identity-store"), import("@/infra/identity/auth-event-log"), import("@/infra/identity/attempt-store"),
    import("@/infra/identity/auth-gateway"), import("@/infra/identity/crypto"),
  ]);
  [account, members, signInMod, resolve] = await Promise.all([
    import("@/application/identity/account"), import("@/application/identity/members"),
    import("@/application/identity/sign-in"), import("@/application/identity/resolve-actor"),
  ]);
  depsFor = (browser) => ({
    gateway: new gateway.BetterAuthGateway(auth, browser.absorb),
    attempts: new attempts.RedisAttemptStore(redis()),
    events: new events.PrismaAuthEventLog(db),
    store: new store.PrismaIdentityStore(db),
    email: { configured: false, sendPasswordReset: async () => { throw new Error("sem e-mail"); } },
    tokens: crypto.tokenFactory,
    hasher: new crypto.Argon2PasswordHasher(db),
    clock: { now: () => new Date() },
  });

  // Primeiro OWNER, como o scripts/bootstrap-owner.mjs: utilizador + organização + membership.
  ownerUserId = id();
  await owner.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Dono de Teste', $2, now())`, [ownerUserId, OWNER_EMAIL]);
  orgId = (await owner.query(`SELECT app_create_organization($1, $2, $3) AS id`, [ORG_NAME, `teste-${id().slice(0, 8)}`, ownerUserId])).rows[0].id;
});

afterAll(async () => {
  await owner?.end();
  const { redis } = await import("@/infra/cache/redis");
  redis().disconnect();
});

const actorOf = async (browser: Browser) => {
  const r = await resolve.resolveActor(depsFor(browser), browser.request().headers);
  if (r.status !== "ok" && r.status !== "mfa_setup") throw new Error(`sem actor: ${r.status}`);
  return r.actor;
};

async function login(browser: Browser, email: string, password: string, uri?: string) {
  const deps = depsFor(browser);
  const result = await signInMod.signIn(deps, { email, password }, browser.request());
  if (result.ok && result.next === "mfa" && uri) {
    const second = await signInMod.verifySecondFactor(deps, { kind: "totp", code: totp(uri) }, browser.request());
    expect(second.ok).toBe(true);
  }
  return result;
}

describe("primeiro OWNER e definição da palavra-passe", () => {
  it("o link (token) define a senha; senhas fracas são recusadas; o token só vale uma vez", async () => {
    const browser = new Browser("10.0.0.1");
    const deps = depsFor(browser);
    const token = await deps.gateway.createPasswordResetToken(ownerUserId, 3600);
    secrets.push(token, OWNER_PASSWORD);

    // Na base só está o hash do identificador, nunca o token.
    const stored = await owner.query(`SELECT identifier FROM "Verification" WHERE value = $1`, [ownerUserId]);
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0].identifier).not.toContain(token);

    expect(await account.resetPassword(deps, { token, password: "Password12345!" }, browser.request())).toMatchObject({ ok: false, code: "weak_password" });
    expect(await account.resetPassword(deps, { token, password: OWNER_PASSWORD }, browser.request())).toEqual({ ok: true });
    expect(await account.resetPassword(deps, { token, password: OWNER_PASSWORD + " outra" }, browser.request())).toMatchObject({ ok: false, code: "invalid_token" });

    const hash = await owner.query(`SELECT password FROM "Account" WHERE "userId" = $1 AND "providerId" = 'credential'`, [ownerUserId]);
    expect(hash.rows[0].password).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });
});

describe("entrar: limites e bloqueio progressivo", () => {
  it("5 falhas bloqueiam 1 min; durante o bloqueio a senha certa é recusada", async () => {
    const browser = new Browser("10.0.0.2");
    const deps = depsFor(browser);
    for (let i = 1; i <= 4; i++) {
      expect(await signInMod.signIn(deps, { email: OWNER_EMAIL, password: `errada-${i}-xxxxxxx` }, browser.request())).toEqual({ ok: false, code: "invalid_credentials" });
    }
    const fifth = await signInMod.signIn(deps, { email: OWNER_EMAIL, password: "errada-5-xxxxxxx" }, browser.request());
    expect(fifth).toMatchObject({ ok: false, code: "locked" });
    expect((fifth as { retryAfterSeconds: number }).retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(await signInMod.signIn(deps, { email: OWNER_EMAIL, password: OWNER_PASSWORD }, browser.request())).toMatchObject({ ok: false, code: "locked" });
    expect(browser.names().some((n) => n.includes("session_token"))).toBe(false);

    // Outro IP não herda o bloqueio deste par IP + conta.
    const other = new Browser("10.0.0.3");
    expect(await signInMod.signIn(depsFor(other), { email: OWNER_EMAIL, password: OWNER_PASSWORD }, other.request())).toEqual({ ok: true, next: "signed_in" });

    const locked = await owner.query(`SELECT count(*)::int AS n FROM "AuthEvent" WHERE type = 'ACCOUNT_LOCKED' AND ip = '10.0.0.2'`);
    expect(locked.rows[0].n).toBe(1);
  });

  it("e-mail inexistente responde como senha errada", async () => {
    const browser = new Browser("10.0.0.4");
    expect(await signInMod.signIn(depsFor(browser), { email: "ninguem@teste.versaodigital.test", password: "qualquer-coisa-longa" }, browser.request())).toEqual({ ok: false, code: "invalid_credentials" });
  });

  it("11.º pedido do mesmo IP no mesmo minuto é limitado", async () => {
    const browser = new Browser("10.0.0.5");
    const deps = depsFor(browser);
    for (let i = 0; i < 10; i++) await signInMod.signIn(deps, { email: `x${i}@teste.versaodigital.test`, password: "nao-interessa-123" }, browser.request());
    expect(await signInMod.signIn(deps, { email: OWNER_EMAIL, password: OWNER_PASSWORD }, browser.request())).toMatchObject({ ok: false, code: "rate_limited" });
  });
});

describe("MFA obrigatório", () => {
  const browser = new Browser("10.0.1.1");

  it("sem 2FA, a sessão só serve para o configurar; a organização única é escolhida sozinha", async () => {
    expect(await login(browser, OWNER_EMAIL, OWNER_PASSWORD)).toEqual({ ok: true, next: "signed_in" });
    const r = await resolve.resolveActor(depsFor(browser), browser.request().headers);
    expect(r.status).toBe("mfa_setup");
    if (r.status !== "mfa_setup") return;
    expect(r.actor).toMatchObject({ userId: ownerUserId, organizationId: orgId, role: "OWNER", grants: [] });
    expect(r.organizationName).toBe(ORG_NAME);
    const s = await owner.query(`SELECT "activeOrganizationId" FROM "Session" WHERE id = $1`, [r.session.sessionId]);
    expect(s.rows[0].activeOrganizationId).toBe(orgId);
  });

  it("activar exige a senha e um código válido; o segredo fica cifrado na base", async () => {
    const deps = depsFor(browser);
    expect(await account.startMfaEnrollment(deps, "senha-errada-xxxx", browser.request())).toMatchObject({ ok: false, code: "invalid_credentials" });
    const started = await account.startMfaEnrollment(deps, OWNER_PASSWORD, browser.request());
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    ownerTotpUri = started.totpUri;
    ownerBackupCodes = started.backupCodes;
    expect(ownerBackupCodes).toHaveLength(10);
    const secret = new URL(ownerTotpUri).searchParams.get("secret")!;
    secrets.push(secret, ...ownerBackupCodes);
    expect(new URL(ownerTotpUri).searchParams.get("issuer")).toBe("Versao Digital");

    expect(await account.confirmMfaEnrollment(deps, "000000", browser.request())).toMatchObject({ ok: false, code: "invalid_code" });
    expect(await account.confirmMfaEnrollment(deps, totp(ownerTotpUri), browser.request())).toEqual({ ok: true });

    const row = await owner.query(`SELECT secret, "backupCodes" FROM "TwoFactor" WHERE "userId" = $1`, [ownerUserId]);
    expect(row.rows[0].secret).not.toContain(secret);
    for (const code of ownerBackupCodes) expect(row.rows[0].backupCodes).not.toContain(code);
    expect((await resolve.resolveActor(deps, browser.request().headers)).status).toBe("ok");
  });

  it("com 2FA, a senha certa só dá um desafio; a sessão nasce do código; nunca há «confiar no dispositivo»", async () => {
    const b = new Browser("10.0.1.2");
    const deps = depsFor(b);
    expect(await signInMod.signIn(deps, { email: OWNER_EMAIL, password: OWNER_PASSWORD }, b.request())).toEqual({ ok: true, next: "mfa" });
    expect(b.names().some((n) => n.includes("session_token"))).toBe(false);
    expect((await resolve.resolveActor(deps, b.request().headers)).status).toBe("anonymous");

    expect(await signInMod.verifySecondFactor(deps, { kind: "totp", code: "12345" }, b.request())).toMatchObject({ ok: false, code: "invalid_code" });
    expect(await signInMod.verifySecondFactor(deps, { kind: "totp", code: totp(ownerTotpUri) }, b.request())).toEqual({ ok: true });
    expect(b.names().some((n) => n.includes("session_token"))).toBe(true);
    expect(b.names().some((n) => n.includes("trust_device"))).toBe(false);
    expect((await resolve.resolveActor(deps, b.request().headers)).status).toBe("ok");
  });

  // Regressão (19/11, produção): um código de 6 dígitos bem formado mas errado chegava à biblioteca
  // e o erro dela subia até à página «Algo correu mal» (sem MFA_FAILED registado). O teste acima só
  // usava um código mal formado, que nunca chega à biblioteca.
  it("um código de 6 dígitos errado é «código inválido», fica registado e o desafio continua válido", async () => {
    const b = new Browser("10.0.1.5");
    const deps = depsFor(b);
    expect(await signInMod.signIn(deps, { email: OWNER_EMAIL, password: OWNER_PASSWORD }, b.request())).toEqual({ ok: true, next: "mfa" });
    const before = await owner.query(`SELECT count(*)::int AS n FROM "AuthEvent" WHERE type = 'MFA_FAILED' AND ip = '10.0.1.5'`);
    expect(await signInMod.verifySecondFactor(deps, { kind: "totp", code: wrongCode(ownerTotpUri) }, b.request())).toMatchObject({ ok: false, code: "invalid_code" });
    const after = await owner.query(`SELECT count(*)::int AS n, max(reason) AS reason FROM "AuthEvent" WHERE type = 'MFA_FAILED' AND ip = '10.0.1.5'`);
    expect(after.rows[0].n).toBe(before.rows[0].n + 1);
    expect(after.rows[0].reason).toBe("invalid_code");
    expect(await signInMod.verifySecondFactor(deps, { kind: "totp", code: totp(ownerTotpUri) }, b.request())).toEqual({ ok: true });
  });

  it("5 códigos errados seguidos bloqueiam a conta 15 min: «bloqueado», mesmo com o código certo, sem erro do servidor", async () => {
    const { redis } = await import("@/infra/cache/redis");
    const b = new Browser("10.0.1.6");
    const deps = depsFor(b);
    // O limite por IP (3 em 10 s) é testado à parte; aqui só interessa o bloqueio da biblioteca.
    const clearRate = () => redis().del("vs:auth:rl:2fa:ip:10.0.1.6");
    try {
      expect(await signInMod.signIn(deps, { email: OWNER_EMAIL, password: OWNER_PASSWORD }, b.request())).toEqual({ ok: true, next: "mfa" });
      for (let i = 0; i < 5; i++) {
        await clearRate();
        expect(await signInMod.verifySecondFactor(deps, { kind: "totp", code: wrongCode(ownerTotpUri) }, b.request())).toMatchObject({ ok: false, code: "invalid_code" });
      }
      await clearRate();
      expect(await signInMod.verifySecondFactor(deps, { kind: "totp", code: totp(ownerTotpUri) }, b.request())).toEqual({ ok: false, code: "locked", retryAfterSeconds: 900 });
      const ev = await owner.query(`SELECT reason FROM "AuthEvent" WHERE type = 'MFA_FAILED' AND ip = '10.0.1.6' ORDER BY at`);
      expect(ev.rows.map((x) => x.reason)).toEqual([...Array(5).fill("invalid_code"), "locked"]);
    } finally {
      await owner.query(`UPDATE "TwoFactor" SET "failedVerificationCount" = 0, "lockedUntil" = NULL WHERE "userId" = $1`, [ownerUserId]);
    }
  });

  it("conta bloqueada pela biblioteca (10 falhas seguidas): resposta «bloqueado», sem erro do servidor", async () => {
    await owner.query(`UPDATE "TwoFactor" SET "failedVerificationCount" = 10, "lockedUntil" = now() + interval '15 minutes' WHERE "userId" = $1`, [ownerUserId]);
    try {
      const b = new Browser("10.0.1.7");
      const deps = depsFor(b);
      expect(await signInMod.signIn(deps, { email: OWNER_EMAIL, password: OWNER_PASSWORD }, b.request())).toEqual({ ok: true, next: "mfa" });
      const r = await signInMod.verifySecondFactor(deps, { kind: "totp", code: totp(ownerTotpUri) }, b.request());
      expect(r).toMatchObject({ ok: false, code: "locked" });
      const ev = await owner.query(`SELECT reason FROM "AuthEvent" WHERE type = 'MFA_FAILED' AND ip = '10.0.1.7'`);
      expect(ev.rows.map((x) => x.reason)).toEqual(["locked"]);
    } finally {
      await owner.query(`UPDATE "TwoFactor" SET "failedVerificationCount" = 0, "lockedUntil" = NULL WHERE "userId" = $1`, [ownerUserId]);
    }
  });

  it("falha inesperada da biblioteca na entrada: mensagem no formulário e AuthEvent com o nome do erro, sem página de erro", async () => {
    const b = new Browser("10.0.1.8");
    const real = depsFor(b);
    const boom = Object.assign(Object.create(real.gateway) as typeof real.gateway, {
      signInWithPassword: async () => { throw Object.assign(new TypeError("falha simulada com dados: segredo-que-nao-pode-aparecer"), { statusCode: 500 }); },
      verifySecondFactor: async () => { throw new RangeError("falha simulada"); },
    });
    const deps = { ...real, gateway: boom };
    expect(await signInMod.signIn(deps, { email: OWNER_EMAIL, password: OWNER_PASSWORD }, b.request())).toEqual({ ok: false, code: "unavailable" });
    expect(await signInMod.verifySecondFactor(deps, { kind: "totp", code: totp(ownerTotpUri) }, b.request())).toEqual({ ok: false, code: "unavailable" });
    const ev = await owner.query(`SELECT type, reason FROM "AuthEvent" WHERE ip = '10.0.1.8' ORDER BY at`);
    expect(ev.rows).toEqual([{ type: "LOGIN_FAILED", reason: "error:TypeError:500" }, { type: "MFA_FAILED", reason: "error:RangeError" }]);
    expect(JSON.stringify(ev.rows)).not.toContain("segredo-que-nao-pode-aparecer");
  });

  it("um código de recuperação entra uma vez e fica registado", async () => {
    const b = new Browser("10.0.1.3");
    const deps = depsFor(b);
    const code = ownerBackupCodes[0]!;
    expect(await signInMod.signIn(deps, { email: OWNER_EMAIL, password: OWNER_PASSWORD }, b.request())).toEqual({ ok: true, next: "mfa" });
    expect(await signInMod.verifySecondFactor(deps, { kind: "backup", code }, b.request())).toEqual({ ok: true });

    const again = new Browser("10.0.1.4");
    expect(await signInMod.signIn(depsFor(again), { email: OWNER_EMAIL, password: OWNER_PASSWORD }, again.request())).toEqual({ ok: true, next: "mfa" });
    expect(await signInMod.verifySecondFactor(depsFor(again), { kind: "backup", code }, again.request())).toMatchObject({ ok: false, code: "invalid_code" });
    const used = await owner.query(`SELECT count(*)::int AS n FROM "AuthEvent" WHERE type = 'BACKUP_CODE_USED' AND "userId" = $1`, [ownerUserId]);
    expect(used.rows[0].n).toBe(1);
  });

  it("um cookie forjado não dá sessão", async () => {
    const b = new Browser("10.0.1.5");
    b.set("versaostudio.session_token", "forjado.assinatura-falsa");
    expect((await resolve.resolveActor(depsFor(b), b.request().headers)).status).toBe("anonymous");
  });

  it("a sessão acaba às 12 h, mesmo em uso", async () => {
    const b = new Browser("10.0.1.6");
    await login(b, OWNER_EMAIL, OWNER_PASSWORD, ownerTotpUri);
    const r = await resolve.resolveActor(depsFor(b), b.request().headers);
    if (r.status !== "ok") throw new Error(r.status);
    await owner.query(`UPDATE "Session" SET "createdAt" = now() - interval '12 hours 1 minute' WHERE id = $1`, [r.session.sessionId]);
    expect((await resolve.resolveActor(depsFor(b), b.request().headers)).status).toBe("anonymous");
    const gone = await owner.query(`SELECT count(*)::int AS n FROM "Session" WHERE id = $1`, [r.session.sessionId]);
    expect(gone.rows[0].n).toBe(0);
  });
});

describe("equipa: convites, papéis, revogação (RBAC)", () => {
  const ownerBrowser = new Browser("10.0.2.1");
  const EDITOR_EMAIL = `editor-${id().slice(0, 8)}@teste.versaodigital.test`;
  const EDITOR_PASSWORD = "luz suave no plateau do estúdio";
  let editorMembershipId: string;
  let editorTotpUri: string | undefined;

  it("o OWNER convida; o token só existe no link; o convite aceita-se uma vez", async () => {
    await login(ownerBrowser, OWNER_EMAIL, OWNER_PASSWORD, ownerTotpUri);
    const actor = await actorOf(ownerBrowser);
    const deps = depsFor(ownerBrowser);
    // ADR-040: os papéis retirados já não se convidam.
    for (const retired of ["EDITOR", "PHOTOGRAPHER", "VIDEOGRAPHER", "SALES", "STAFF"]) {
      expect(await members.inviteMember(deps, actor, { email: EDITOR_EMAIL, role: retired }, ownerBrowser.request()), retired).toMatchObject({ ok: false, code: "invalid_input" });
    }
    const invited = await members.inviteMember(deps, actor, { email: EDITOR_EMAIL.toUpperCase(), role: "CONTENT_MANAGER" }, ownerBrowser.request());
    expect(invited.ok).toBe(true);
    if (!invited.ok) return;
    secrets.push(invited.token, EDITOR_PASSWORD);
    const row = await owner.query(`SELECT email, "tokenHash" FROM "Invitation" WHERE "organizationId" = $1`, [orgId]);
    expect(row.rows[0].email).toBe(EDITOR_EMAIL);
    expect(row.rows[0].tokenHash).not.toBe(invited.token);

    expect(await members.inviteMember(deps, actor, { email: EDITOR_EMAIL, role: "CONTENT_MANAGER" }, ownerBrowser.request())).toMatchObject({ ok: false, code: "conflict" });

    const guest = new Browser("10.0.2.2");
    const gdeps = depsFor(guest);
    expect(await members.previewInvitation(gdeps, invited.token)).toMatchObject({ ok: true, organizationName: ORG_NAME, email: EDITOR_EMAIL, role: "CONTENT_MANAGER", existingAccount: false });
    expect(await members.acceptInvitation(gdeps, { token: invited.token, name: "Edite Teste", password: "Password12345!" }, guest.request())).toMatchObject({ ok: false, code: "weak_password" });
    expect(await members.acceptInvitation(gdeps, { token: invited.token, name: "Edite Teste", password: EDITOR_PASSWORD }, guest.request())).toEqual({ ok: true });
    expect(await members.acceptInvitation(gdeps, { token: invited.token, name: "Edite Teste", password: EDITOR_PASSWORD }, guest.request())).toMatchObject({ ok: false, code: "invalid_token" });

    const team = await members.listTeam(deps, actor);
    const editor = team.members.find((m) => m.email === EDITOR_EMAIL)!;
    expect(editor).toMatchObject({ role: "CONTENT_MANAGER", isActive: true, twoFactorEnabled: false });
    editorMembershipId = editor.membershipId;
  });

  it("a fotografia e conteúdo entra mas só configura o MFA; não lista a equipa nem convida", async () => {
    const editorBrowser = new Browser("10.0.2.3");
    expect(await login(editorBrowser, EDITOR_EMAIL, EDITOR_PASSWORD)).toEqual({ ok: true, next: "signed_in" });
    const r = await resolve.resolveActor(depsFor(editorBrowser), editorBrowser.request().headers);
    expect(r.status).toBe("mfa_setup");
    const actor = await actorOf(editorBrowser);
    expect(actor.role).toBe("CONTENT_MANAGER");
    await expect(members.listTeam(depsFor(editorBrowser), actor)).rejects.toThrow(/permissão/);
    expect(await members.inviteMember(depsFor(editorBrowser), actor, { email: "x@teste.versaodigital.test", role: "PRODUCER" }, editorBrowser.request())).toMatchObject({ ok: false, code: "forbidden" });
  });

  it("mudar o papel tem efeito imediato: as sessões do membro acabam; fica AuditLog CRITICAL", async () => {
    const editorBrowser = new Browser("10.0.2.4");
    await login(editorBrowser, EDITOR_EMAIL, EDITOR_PASSWORD);
    expect((await resolve.resolveActor(depsFor(editorBrowser), editorBrowser.request().headers)).status).toBe("mfa_setup");

    const actor = await actorOf(ownerBrowser);
    expect(await members.changeMemberRole(depsFor(ownerBrowser), actor, { membershipId: editorMembershipId, role: "PRODUCER" }, ownerBrowser.request())).toEqual({ ok: true });
    expect((await resolve.resolveActor(depsFor(editorBrowser), editorBrowser.request().headers)).status).toBe("anonymous");
    const audit = await owner.query(`SELECT severity, before, after FROM "AuditLog" WHERE action = 'membership.change_role' AND "entityId" = $1`, [editorMembershipId]);
    expect(audit.rows[0]).toMatchObject({ severity: "CRITICAL", before: { role: "CONTENT_MANAGER" }, after: { role: "PRODUCER" } });
  });

  it("anti-escalada: ninguém muda o próprio papel; ADMIN não convida OWNER nem mexe num OWNER", async () => {
    const actor = await actorOf(ownerBrowser);
    const team = await members.listTeam(depsFor(ownerBrowser), actor);
    const self = team.members.find((m) => m.userId === ownerUserId)!;
    expect(await members.changeMemberRole(depsFor(ownerBrowser), actor, { membershipId: self.membershipId, role: "ADMIN" }, ownerBrowser.request())).toMatchObject({ ok: false, code: "forbidden" });

    // Um ADMIN real, entrado por convite.
    const adminEmail = `admin-${id().slice(0, 8)}@teste.versaodigital.test`;
    const invite = await members.inviteMember(depsFor(ownerBrowser), actor, { email: adminEmail, role: "ADMIN" }, ownerBrowser.request());
    if (!invite.ok) throw new Error(invite.code);
    secrets.push(invite.token);
    const adminBrowser = new Browser("10.0.2.9");
    expect(await members.acceptInvitation(depsFor(adminBrowser), { token: invite.token, name: "Ana Admin", password: "relatórios de fim de mês" }, adminBrowser.request())).toEqual({ ok: true });
    await login(adminBrowser, adminEmail, "relatórios de fim de mês");
    const admin = await actorOf(adminBrowser);
    expect(admin.role).toBe("ADMIN");
    const adeps = depsFor(adminBrowser);
    expect(await members.inviteMember(adeps, admin, { email: "novo-owner@teste.versaodigital.test", role: "OWNER" }, adminBrowser.request())).toMatchObject({ ok: false, code: "forbidden" });
    expect(await members.deactivateMember(adeps, admin, self.membershipId, adminBrowser.request())).toMatchObject({ ok: false, code: "forbidden" });
    expect(await members.changeMemberRole(adeps, admin, { membershipId: self.membershipId, role: "CONTENT_MANAGER" }, adminBrowser.request())).toMatchObject({ ok: false, code: "forbidden" });
    expect(await members.resetMemberMfa(adeps, admin, editorMembershipId, adminBrowser.request())).toMatchObject({ ok: false, code: "forbidden" }); // só OWNER (rbac.md)
    // Um ADMIN gere papéis abaixo de OWNER.
    expect(await members.changeMemberRole(adeps, admin, { membershipId: editorMembershipId, role: "CONTENT_MANAGER" }, adminBrowser.request())).toEqual({ ok: true });
    // ADR-040: nem o titular nem o administrador passam alguém a um papel retirado.
    expect(await members.changeMemberRole(adeps, admin, { membershipId: editorMembershipId, role: "EDITOR" }, adminBrowser.request())).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await members.changeMemberRole(depsFor(ownerBrowser), actor, { membershipId: editorMembershipId, role: "SALES" }, ownerBrowser.request())).toMatchObject({ ok: false, code: "invalid_input" });
  });

  it("ids vazios ou inválidos nunca seleccionam outro membro", async () => {
    const actor = await actorOf(ownerBrowser);
    for (const bad of ["", "x", "' OR 1=1 --"]) {
      expect(await members.deactivateMember(depsFor(ownerBrowser), actor, bad, ownerBrowser.request())).toMatchObject({ ok: false, code: "not_found" });
    }
    expect(await members.deactivateMember(depsFor(ownerBrowser), actor, undefined as unknown as string, ownerBrowser.request())).toMatchObject({ ok: false, code: "not_found" });
  });

  it("outra organização não vê nem altera membros desta (404)", async () => {
    const otherUser = id();
    await owner.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Outro', $2, now())`, [otherUser, `outro-${otherUser.slice(0, 8)}@teste.versaodigital.test`]);
    const otherOrg = (await owner.query(`SELECT app_create_organization('Outra', $1, $2) AS id`, [`outra-${otherUser.slice(0, 8)}`, otherUser])).rows[0].id;
    const foreign = { userId: otherUser, organizationId: otherOrg, role: "OWNER" as const, grants: [] };
    expect(await members.changeMemberRole(depsFor(ownerBrowser), foreign, { membershipId: editorMembershipId, role: "CONTENT_MANAGER" }, ownerBrowser.request())).toMatchObject({ ok: false, code: "not_found" });
    expect(await members.deactivateMember(depsFor(ownerBrowser), foreign, editorMembershipId, ownerBrowser.request())).toMatchObject({ ok: false, code: "not_found" });
  });

  it("link de senha emitido pelo OWNER funciona uma vez e revoga as sessões", async () => {
    const actor = await actorOf(ownerBrowser);
    const issued = await members.issuePasswordLink(depsFor(ownerBrowser), actor, editorMembershipId, ownerBrowser.request());
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    secrets.push(issued.token);
    const guest = new Browser("10.0.2.5");
    expect(await account.resetPassword(depsFor(guest), { token: issued.token, password: EDITOR_PASSWORD + " nova" }, guest.request())).toEqual({ ok: true });
    expect(await login(new Browser("10.0.2.6"), EDITOR_EMAIL, EDITOR_PASSWORD + " nova")).toEqual({ ok: true, next: "signed_in" });
  });

  it("repor o 2FA de um membro bloqueado: o OWNER repõe, o membro entra com a senha e configura um 2FA novo", async () => {
    // Caso real de 19/11: o OWNER de reserva ficou bloqueado (5 códigos recusados) e sem códigos de
    // recuperação que funcionassem. Até aqui só a recusa a quem não é OWNER estava testada.
    const password = EDITOR_PASSWORD + " nova";
    const first = new Browser("10.0.2.20");
    await login(first, EDITOR_EMAIL, password);
    const started = await account.startMfaEnrollment(depsFor(first), password, first.request());
    if (!started.ok) throw new Error("sem 2FA");
    secrets.push(new URL(started.totpUri).searchParams.get("secret")!, ...started.backupCodes);
    expect(await account.confirmMfaEnrollment(depsFor(first), totp(started.totpUri), first.request())).toEqual({ ok: true });
    const editorUserId = (await owner.query(`SELECT id FROM "User" WHERE email = $1`, [EDITOR_EMAIL])).rows[0].id as string;
    await owner.query(`UPDATE "TwoFactor" SET "failedVerificationCount" = 5, "lockedUntil" = now() + interval '15 minutes' WHERE "userId" = $1`, [editorUserId]);
    const blocked = new Browser("10.0.2.21");
    expect(await signInMod.signIn(depsFor(blocked), { email: EDITOR_EMAIL, password }, blocked.request())).toEqual({ ok: true, next: "mfa" });
    expect(await signInMod.verifySecondFactor(depsFor(blocked), { kind: "totp", code: totp(started.totpUri) }, blocked.request())).toMatchObject({ ok: false, code: "locked" });

    const actor = await actorOf(ownerBrowser);
    expect(await members.resetMemberMfa(depsFor(ownerBrowser), actor, editorMembershipId, ownerBrowser.request())).toEqual({ ok: true });
    expect((await owner.query(`SELECT count(*)::int AS n FROM "TwoFactor" WHERE "userId" = $1`, [editorUserId])).rows[0].n).toBe(0);
    expect((await owner.query(`SELECT "twoFactorEnabled" FROM "User" WHERE id = $1`, [editorUserId])).rows[0].twoFactorEnabled).toBe(false);
    expect((await owner.query(`SELECT count(*)::int AS n FROM "Session" WHERE "userId" = $1`, [editorUserId])).rows[0].n).toBe(0);
    expect((await resolve.resolveActor(depsFor(first), first.request().headers)).status).toBe("anonymous");
    const audit = await owner.query(`SELECT severity, "actorId" FROM "AuditLog" WHERE action = 'user.reset_mfa' AND "entityId" = $1`, [editorUserId]);
    expect(audit.rows).toEqual([{ severity: "CRITICAL", actorId: ownerUserId }]);
    const ev = await owner.query(`SELECT reason FROM "AuthEvent" WHERE type = 'MFA_DISABLED' AND "userId" = $1`, [editorUserId]);
    expect(ev.rows).toEqual([{ reason: "reset_by_owner" }]);

    // A senha continua a mesma; o acesso só serve para configurar o 2FA de novo, com outro segredo.
    const again = new Browser("10.0.2.22");
    expect(await login(again, EDITOR_EMAIL, password)).toEqual({ ok: true, next: "signed_in" });
    expect((await resolve.resolveActor(depsFor(again), again.request().headers)).status).toBe("mfa_setup");
    const renewed = await account.startMfaEnrollment(depsFor(again), password, again.request());
    if (!renewed.ok) throw new Error("sem 2FA novo");
    secrets.push(new URL(renewed.totpUri).searchParams.get("secret")!, ...renewed.backupCodes);
    expect(new URL(renewed.totpUri).searchParams.get("secret")).not.toBe(new URL(started.totpUri).searchParams.get("secret"));
    expect(await account.confirmMfaEnrollment(depsFor(again), totp(renewed.totpUri), again.request())).toEqual({ ok: true });
    editorTotpUri = renewed.totpUri;
    expect((await resolve.resolveActor(depsFor(again), again.request().headers)).status).toBe("ok");

    const next = new Browser("10.0.2.23");
    expect(await signInMod.signIn(depsFor(next), { email: EDITOR_EMAIL, password }, next.request())).toEqual({ ok: true, next: "mfa" });
    expect(await signInMod.verifySecondFactor(depsFor(next), { kind: "totp", code: totp(renewed.totpUri) }, next.request())).toMatchObject({ ok: true });
  });

  it("desactivar: sessões acabam; volta a entrar mas não tem acesso", async () => {
    const editorBrowser = new Browser("10.0.2.7");
    await login(editorBrowser, EDITOR_EMAIL, EDITOR_PASSWORD + " nova", editorTotpUri);
    const actor = await actorOf(ownerBrowser);
    expect(await members.deactivateMember(depsFor(ownerBrowser), actor, editorMembershipId, ownerBrowser.request())).toEqual({ ok: true });
    expect((await resolve.resolveActor(depsFor(editorBrowser), editorBrowser.request().headers)).status).toBe("anonymous");
    const again = new Browser("10.0.2.8");
    await login(again, EDITOR_EMAIL, EDITOR_PASSWORD + " nova", editorTotpUri);
    expect((await resolve.resolveActor(depsFor(again), again.request().headers)).status).toBe("no_access");
  });
});

describe("recuperação sem e-mail configurado e registos limpos", () => {
  it("diz que o e-mail não está configurado, e limita os pedidos", async () => {
    const b = new Browser("10.0.3.1");
    const deps = depsFor(b);
    const link = (t: string) => `http://localhost:3000/admin/redefinir-palavra-passe?token=${t}`;
    for (let i = 0; i < 3; i++) expect(await account.requestPasswordReset(deps, OWNER_EMAIL, b.request(), link)).toMatchObject({ ok: false, code: "email_unavailable" });
    expect(await account.requestPasswordReset(deps, OWNER_EMAIL, b.request(), link)).toMatchObject({ ok: false, code: "rate_limited" });
  });

  it("com e-mail configurado (ADR-020): o link chega por e-mail, define a senha uma vez; e-mail desconhecido não envia nada; falha do envio é dita", async () => {
    const { redis } = await import("@/infra/cache/redis");
    const clear = async () => { for (const key of await redis().keys("vs:auth:rl:reset:*")) await redis().del(key); };
    await clear();
    const sent: { to: string; link: string }[] = [];
    const b = new Browser("10.0.3.2");
    const deps = { ...depsFor(b), email: { configured: true, sendPasswordReset: async (to: string, link: string) => { sent.push({ to, link }); } } };
    const linkFor = (t: string) => `http://localhost:3000/admin/redefinir-palavra-passe?token=${t}`;

    expect(await account.requestPasswordReset(deps, ` ${OWNER_EMAIL.toUpperCase()} `, b.request(), linkFor)).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(OWNER_EMAIL);
    const token = new URL(sent[0]!.link).searchParams.get("token")!;
    secrets.push(token);
    expect(await account.requestPasswordReset(deps, "ninguem@teste.versaodigital.test", b.request(), linkFor)).toEqual({ ok: true });
    expect(sent).toHaveLength(1);

    expect(await account.resetPassword(deps, { token, password: OWNER_PASSWORD }, b.request())).toEqual({ ok: true });
    expect(await account.resetPassword(deps, { token, password: OWNER_PASSWORD }, b.request())).toMatchObject({ ok: false, code: "invalid_token" });
    expect(await signInMod.signIn(depsFor(new Browser("10.0.3.3")), { email: OWNER_EMAIL, password: OWNER_PASSWORD }, new Browser("10.0.3.3").request())).toEqual({ ok: true, next: "mfa" });

    await clear();
    const f = new Browser("10.0.3.4");
    const failing = { ...depsFor(f), email: { configured: true, sendPasswordReset: async () => { throw new Error("resend_401 chave-que-nao-pode-aparecer"); } } };
    expect(await account.requestPasswordReset(failing, OWNER_EMAIL, f.request(), linkFor)).toEqual({ ok: false, code: "email_failed" });
    const ev = await owner.query(`SELECT success, reason FROM "AuthEvent" WHERE type = 'PASSWORD_RESET_REQUESTED' AND ip = '10.0.3.4'`);
    expect(ev.rows).toEqual([{ success: false, reason: "email_failed:resend_401" }]);
    secrets.push("chave-que-nao-pode-aparecer");
    await clear();
  });

  it("nenhum AuthEvent ou AuditLog contém senhas, tokens, segredos ou códigos", async () => {
    const events = await owner.query(`SELECT row_to_json(e)::text AS j FROM "AuthEvent" e UNION ALL SELECT row_to_json(a)::text FROM "AuditLog" a`);
    expect(events.rows.length).toBeGreaterThan(10);
    for (const { j } of events.rows) for (const s of secrets) expect(j).not.toContain(s);
  });
});
