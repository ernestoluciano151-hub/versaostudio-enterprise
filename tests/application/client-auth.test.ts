// Casos de uso da entrada do cliente (ADR-042 Fase 3) com dublês em memória: as regras sem base nem rede. Os
// fluxos com o Better Auth real, o Postgres (RLS) e o Redis estão em tests/db/client-auth.test.ts.
import { beforeEach, describe, expect, it } from "vitest";
import { activateInvitation, createClientInvitation, previewInvitation } from "@/application/client-auth/invitation";
import type {
  ActivateInvitationInput, ClientAccount, ClientAuthDeps, ClientInvitationLookup, ClientPortalLink,
} from "@/application/client-auth/ports";
import { InvitationNotPendingError } from "@/application/client-auth/ports";
import { requestClientPasswordReset } from "@/application/client-auth/recover";
import { resolveClientActor } from "@/application/client-auth/resolve-client";
import {
  requestAccessCode, resendSecondFactorCode, signInClient, signInWithAccessCode, verifyClientSecondFactor,
} from "@/application/client-auth/sign-in";
import type { AuthEventInput, SessionInfo } from "@/application/identity/ports";
import { ForbiddenError, type Actor } from "@/domain/identity/authorization";
import { CLIENT_SESSION_ABSOLUTE_SECONDS } from "@/domain/identity/client-access";

const NOW = new Date("2026-11-26T10:00:00Z");
const request = (ip = "10.1.1.1") => ({ headers: new Headers(), ip, userAgent: "vitest" });

interface World {
  accounts: Map<string, ClientAccount>;
  links: Map<string, ClientPortalLink[]>;
  invitations: Map<string, ClientInvitationLookup>;
  activated: ActivateInvitationInput[];
  created: { actor: Actor; clientId: string; email: string; codeHash: string }[];
  emails: { kind: string; to: string; value: string }[];
  events: AuthEventInput[];
  passwordCalls: { email: string; remember: boolean }[];
  codeSignIns: string[];
  signedOut: number;
  session: SessionInfo | null;
  challengeUser: string | null;
  verifyResult: { status: "verified"; userId: string } | { status: "invalid" } | { status: "locked"; retryAfterSeconds: number };
  passwords: Map<string, string>;
  twoFactorUsers: Set<string>;
  emailConfigured: boolean;
}

let w: World;

function account(userId: string, email: string, extra: Partial<ClientAccount> = {}): ClientAccount {
  return { userId, email, name: "Pessoa", deletedAt: null, twoFactorEnabled: false, isStaff: false, hasPortalAccess: true, ...extra };
}

function makeDeps(): ClientAuthDeps {
  const counters = new Map<string, number>();
  const locks = new Map<string, number>();
  const failures = new Map<string, number>();
  return {
    gateway: {
      signInWithPassword: async () => ({ status: "invalid" }),
      verifySecondFactor: async () => ({ status: "invalid" }),
      getSession: async () => w.session,
      signOut: async () => { w.signedOut++; w.session = null; },
      startMfaEnrollment: async () => null,
      confirmMfaEnrollment: async () => false,
      changePassword: async () => false,
      resetPassword: async () => null,
      createPasswordResetToken: async (userId) => `token-for-${userId}-xxxxxxxxxxxx`,
      listSessions: async () => [],
      revokeOtherSessions: async () => {},
    },
    client: {
      async signInWithPassword(email, password, remember) {
        w.passwordCalls.push({ email, remember });
        const acc = [...w.accounts.values()].find((a) => a.email === email);
        if (!acc || w.passwords.get(acc.userId) !== password) return { status: "invalid" };
        if (w.twoFactorUsers.has(acc.userId)) { w.challengeUser = acc.userId; return { status: "mfa_required", headers: new Headers() }; }
        return { status: "signed_in", userId: acc.userId };
      },
      async createSecondFactorCode() {
        return w.challengeUser ? { userId: w.challengeUser, code: "482913" } : null;
      },
      verifySecondFactorCode: async () => w.verifyResult,
      createAccessCode: async () => "135790",
      async signInWithAccessCode(email, code) {
        w.codeSignIns.push(email);
        const acc = [...w.accounts.values()].find((a) => a.email === email);
        return acc && code === "135790" ? { status: "signed_in", userId: acc.userId } : { status: "invalid" };
      },
      setEmailSecondStep: async (_enabled, password) => password === "cacimbo no miradouro da lua",
    },
    attempts: {
      async hit(key, max, windowSeconds) {
        const n = (counters.get(key) ?? 0) + 1;
        counters.set(key, n);
        return { allowed: n <= max, retryAfterSeconds: windowSeconds };
      },
      lockedFor: async (key) => locks.get(key) ?? 0,
      async addFailure(key) { const n = (failures.get(key) ?? 0) + 1; failures.set(key, n); return n; },
      lock: async (key, seconds) => { locks.set(key, seconds); },
      clear: async (key) => { failures.delete(key); },
    },
    events: { record: async (event) => { w.events.push(event); } },
    directory: {
      accountByEmail: async (email) => [...w.accounts.values()].find((a) => a.email === email) ?? null,
      accountById: async (id) => w.accounts.get(id) ?? null,
      portalAccess: async (userId) => ({ isStaff: w.accounts.get(userId)?.isStaff ?? false, links: w.links.get(userId) ?? [] }),
      emailInUse: async (email) => [...w.accounts.values()].some((a) => a.email === email),
      touchLastLogin: async () => {},
      findInvitation: async (hash) => w.invitations.get(hash) ?? null,
      async activateInvitation(input) {
        w.activated.push(input);
        const inv = [...w.invitations.values()].find((i) => i.id === input.invitationId);
        if (!inv || inv.acceptedAt) throw new InvitationNotPendingError();
        w.invitations.set(`hash:${inv.id}`, { ...inv, acceptedAt: input.now });
        const userId = `u-${input.email}`;
        w.accounts.set(userId, account(userId, input.email));
        w.passwords.set(userId, "cacimbo no miradouro da lua");
        return { userId };
      },
      async createInvitation(actor, input) {
        if (input.clientId !== "cli-a") return null;
        w.created.push({ actor, ...input });
        return { id: "inv-new", clientName: "Cliente A" };
      },
    },
    email: {
      get configured() { return w.emailConfigured; },
      sendAccessCode: async (to, code) => { w.emails.push({ kind: "access", to, value: code }); },
      sendSecondFactorCode: async (to, code) => { w.emails.push({ kind: "2fa", to, value: code }); },
      sendPasswordReset: async (to, link) => { w.emails.push({ kind: "reset", to, value: link }); },
    },
    whatsapp: { configured: false },
    codes: { create: () => ({ code: "K7PQM2XD9RTA", hash: "hash:new" }), hash: (code) => `hash:${code}` },
    hasher: { hash: async (p) => `argon(${p.length})`, verify: async () => false, credentialHash: async () => null },
    clock: { now: () => NOW },
  };
}

beforeEach(() => {
  w = {
    accounts: new Map(), links: new Map(), invitations: new Map(), activated: [], created: [], emails: [], events: [],
    passwordCalls: [], codeSignIns: [], signedOut: 0, session: null, challengeUser: null, verifyResult: { status: "invalid" },
    passwords: new Map(), twoFactorUsers: new Set(), emailConfigured: true,
  };
  w.accounts.set("u-ana", account("u-ana", "ana@cliente-a.ao"));
  w.passwords.set("u-ana", "cacimbo no miradouro da lua");
  w.links.set("u-ana", [{ organizationId: "org-1", clientId: "cli-a", clientName: "Cliente A", isPrimary: true }]);
  w.accounts.set("u-staff", account("u-staff", "producao@versaodigital.ao", { isStaff: true, hasPortalAccess: false }));
  w.passwords.set("u-staff", "senha da equipa muito longa");
});

describe("entrar com senha", () => {
  it("um cliente entra; «Lembrar este dispositivo» chega à biblioteca", async () => {
    const deps = makeDeps();
    expect(await signInClient(deps, { email: "Ana@Cliente-A.ao ", password: "cacimbo no miradouro da lua", remember: true }, request())).toEqual({ ok: true, next: "signed_in" });
    expect(await signInClient(deps, { email: "ana@cliente-a.ao", password: "cacimbo no miradouro da lua", remember: false }, request("10.1.1.2"))).toMatchObject({ ok: true });
    expect(w.passwordCalls.map((c) => c.remember)).toEqual([true, false]);
    expect(w.events.filter((e) => e.type === "LOGIN_SUCCESS")).toHaveLength(2);
  });

  it("uma conta da equipa recebe «Credenciais inválidas» e nunca chega à biblioteca por aqui", async () => {
    const deps = makeDeps();
    const result = await signInClient(deps, { email: "producao@versaodigital.ao", password: "senha da equipa muito longa", remember: false }, request());
    expect(result).toEqual({ ok: false, code: "invalid_credentials" });
    expect(w.passwordCalls).toHaveLength(0);
    expect(w.events.at(-1)).toMatchObject({ type: "LOGIN_FAILED", reason: "portal_staff_account" });
  });

  it("conta sem empresa cliente ou desactivada: a mesma resposta que uma senha errada", async () => {
    w.accounts.set("u-sem", account("u-sem", "sem@empresa.ao", { hasPortalAccess: false }));
    w.accounts.set("u-off", account("u-off", "off@empresa.ao", { deletedAt: NOW }));
    const deps = makeDeps();
    for (const email of ["sem@empresa.ao", "off@empresa.ao", "ninguem@empresa.ao"]) {
      expect(await signInClient(deps, { email, password: "qualquer coisa longa", remember: false }, request()), email).toEqual({ ok: false, code: "invalid_credentials" });
    }
    expect(w.passwordCalls).toHaveLength(0);
  });

  it("bloqueio progressivo por IP + conta: à 5.ª falha bloqueia, e durante o bloqueio nem a senha certa entra", async () => {
    const deps = makeDeps();
    for (let i = 1; i <= 4; i++) {
      expect(await signInClient(deps, { email: "ana@cliente-a.ao", password: `errada ${i} xxxxxxxx`, remember: false }, request())).toEqual({ ok: false, code: "invalid_credentials" });
    }
    expect(await signInClient(deps, { email: "ana@cliente-a.ao", password: "errada 5 xxxxxxxx", remember: false }, request())).toEqual({ ok: false, code: "locked", retryAfterSeconds: 60 });
    expect(await signInClient(deps, { email: "ana@cliente-a.ao", password: "cacimbo no miradouro da lua", remember: false }, request())).toMatchObject({ ok: false, code: "locked" });
    expect(w.events.some((e) => e.type === "ACCOUNT_LOCKED")).toBe(true);
  });

  it("limite por IP: à 11.ª tentativa no mesmo minuto, recusa sem perguntar à biblioteca", async () => {
    const deps = makeDeps();
    for (let i = 0; i < 10; i++) await signInClient(deps, { email: `x${i}@empresa.ao`, password: "qualquer coisa", remember: false }, request());
    expect(await signInClient(deps, { email: "ana@cliente-a.ao", password: "cacimbo no miradouro da lua", remember: false }, request())).toMatchObject({ ok: false, code: "rate_limited" });
  });
});

describe("verificação em dois passos (código por e-mail)", () => {
  beforeEach(() => { w.twoFactorUsers.add("u-ana"); });

  it("com o 2FA ligado, a senha certa envia o código para o e-mail da conta", async () => {
    const deps = makeDeps();
    expect(await signInClient(deps, { email: "ana@cliente-a.ao", password: "cacimbo no miradouro da lua", remember: false }, request())).toEqual({ ok: true, next: "code" });
    expect(w.emails).toEqual([{ kind: "2fa", to: "ana@cliente-a.ao", value: "482913" }]);
  });

  it("um desafio da equipa nunca recebe código por e-mail (o 2FA da equipa é só TOTP)", async () => {
    w.challengeUser = "u-staff";
    const deps = makeDeps();
    expect(await resendSecondFactorCode(deps, request())).toEqual({ ok: false, code: "invalid_code" });
    expect(w.emails).toHaveLength(0);
    expect(w.events.at(-1)).toMatchObject({ type: "MFA_FAILED", reason: "portal_code_refused_not_client" });
  });

  it("«Reenviar código»: um por minuto por IP", async () => {
    w.challengeUser = "u-ana";
    const deps = makeDeps();
    expect(await resendSecondFactorCode(deps, request())).toEqual({ ok: true });
    expect(await resendSecondFactorCode(deps, request())).toMatchObject({ ok: false, code: "rate_limited" });
    expect(w.emails).toHaveLength(1);
  });

  it("código certo entra; se a sessão for de uma conta da equipa, é fechada logo", async () => {
    const deps = makeDeps();
    w.verifyResult = { status: "verified", userId: "u-ana" };
    expect(await verifyClientSecondFactor(deps, { code: "482 913" }, request())).toEqual({ ok: true });
    w.verifyResult = { status: "verified", userId: "u-staff" };
    expect(await verifyClientSecondFactor(deps, { code: "482913" }, request("10.9.9.9"))).toEqual({ ok: false, code: "invalid_code" });
    expect(w.signedOut).toBe(1);
  });

  it("código mal formado não chega à biblioteca; conta bloqueada pela biblioteca diz quanto falta", async () => {
    const deps = makeDeps();
    expect(await verifyClientSecondFactor(deps, { code: "12ab56" }, request())).toEqual({ ok: false, code: "invalid_code" });
    w.verifyResult = { status: "locked", retryAfterSeconds: 900 };
    expect(await verifyClientSecondFactor(deps, { code: "123456" }, request("10.2.2.2"))).toEqual({ ok: false, code: "locked", retryAfterSeconds: 900 });
  });

  it("sem envio de e-mail configurado, a pessoa sabe que tem de falar com o gestor", async () => {
    w.emailConfigured = false;
    const deps = makeDeps();
    expect(await signInClient(deps, { email: "ana@cliente-a.ao", password: "cacimbo no miradouro da lua", remember: false }, request())).toEqual({ ok: false, code: "email_unavailable" });
  });
});

describe("código de acesso sem senha", () => {
  it("só um cliente recebe; a resposta é igual para quem não tem conta ou é da equipa (sem enumeração)", async () => {
    const deps = makeDeps();
    for (const email of ["ana@cliente-a.ao", "producao@versaodigital.ao", "ninguem@empresa.ao"]) {
      expect(await requestAccessCode(deps, { email, channel: "email" }, request(`10.3.0.${email.length}`)), email).toEqual({ ok: true });
    }
    expect(w.emails).toEqual([{ kind: "access", to: "ana@cliente-a.ao", value: "135790" }]);
  });

  it("com o 2FA ligado não há código sem senha", async () => {
    w.accounts.set("u-ana", { ...w.accounts.get("u-ana")!, twoFactorEnabled: true });
    const deps = makeDeps();
    expect(await requestAccessCode(deps, { email: "ana@cliente-a.ao", channel: "email" }, request())).toEqual({ ok: true });
    expect(w.emails).toHaveLength(0);
    expect(await signInWithAccessCode(deps, { email: "ana@cliente-a.ao", code: "135790" }, request())).toEqual({ ok: false, code: "invalid_code" });
    expect(w.codeSignIns).toHaveLength(0);
  });

  it("WhatsApp ainda não existe: diz-o e não envia nada (stub)", async () => {
    const deps = makeDeps();
    const result = await requestAccessCode(deps, { email: "ana@cliente-a.ao", channel: "whatsapp" }, request());
    expect(result).toMatchObject({ ok: false, code: "invalid_input" });
    expect(w.emails).toHaveLength(0);
  });

  it("limites: 3 pedidos por e-mail por hora e 5 por IP", async () => {
    const deps = makeDeps();
    for (let i = 0; i < 3; i++) expect(await requestAccessCode(deps, { email: "ana@cliente-a.ao", channel: "email" }, request(`10.4.0.${i}`))).toEqual({ ok: true });
    expect(await requestAccessCode(deps, { email: "ana@cliente-a.ao", channel: "email" }, request("10.4.0.9"))).toMatchObject({ ok: false, code: "rate_limited" });
    const ipDeps = makeDeps();
    for (let i = 0; i < 5; i++) await requestAccessCode(ipDeps, { email: `p${i}@empresa.ao`, channel: "email" }, request("10.5.0.1"));
    expect(await requestAccessCode(ipDeps, { email: "ana@cliente-a.ao", channel: "email" }, request("10.5.0.1"))).toMatchObject({ ok: false, code: "rate_limited" });
  });

  it("entrar com o código: conta da equipa nunca, cliente sim", async () => {
    const deps = makeDeps();
    expect(await signInWithAccessCode(deps, { email: "producao@versaodigital.ao", code: "135790" }, request())).toEqual({ ok: false, code: "invalid_code" });
    expect(w.codeSignIns).toEqual([]);
    expect(await signInWithAccessCode(deps, { email: "ana@cliente-a.ao", code: "135 790" }, request())).toEqual({ ok: true });
    expect(w.events.map((e) => e.type)).toContain("MAGIC_LINK_USED");
  });
});

describe("recuperar a senha", () => {
  it("só uma conta do portal recebe o link, com o caminho do portal; a resposta é igual para as outras", async () => {
    const deps = makeDeps();
    const link = (t: string) => `https://exemplo.test/cliente/entrar/redefinir?token=${t}`;
    for (const email of ["ana@cliente-a.ao", "producao@versaodigital.ao", "ninguem@empresa.ao"]) {
      expect(await requestClientPasswordReset(deps, email, request(`10.6.0.${email.length}`), link)).toEqual({ ok: true });
    }
    expect(w.emails).toEqual([{ kind: "reset", to: "ana@cliente-a.ao", value: "https://exemplo.test/cliente/entrar/redefinir?token=token-for-u-ana-xxxxxxxxxxxx" }]);
  });
});

describe("convite", () => {
  const pending = (extra: Partial<ClientInvitationLookup> = {}): ClientInvitationLookup => ({
    id: "inv-1", organizationId: "org-1", clientId: "cli-b", clientName: "Cliente B, Lda.", clientHasTaxId: false, clientActive: true,
    email: "rui@cliente-b.ao", expiresAt: new Date(NOW.getTime() + 86_400_000), acceptedAt: null, revokedAt: null, ...extra,
  });
  const input = { code: "k7pq m2xd 9rta", name: "Rui Exemplo", taxId: "5000.123.456", password: "cacimbo no miradouro da lua", acceptTerms: true };

  it("validar mostra só a empresa, o e-mail e se falta o NIF", async () => {
    w.invitations.set("hash:K7PQM2XD9RTA", pending());
    const result = await previewInvitation(makeDeps(), "K7PQ-M2XD-9RTA", request());
    expect(result).toEqual({ ok: true, preview: { companyName: "Cliente B, Lda.", email: "rui@cliente-b.ao", companyHasTaxId: false } });
  });

  it("código desconhecido, expirado, usado, revogado ou de empresa apagada: a mesma resposta", async () => {
    const cases: Partial<ClientInvitationLookup>[] = [
      { expiresAt: new Date(NOW.getTime() - 1) }, { acceptedAt: NOW }, { revokedAt: NOW }, { clientActive: false },
    ];
    expect(await previewInvitation(makeDeps(), "K7PQ-M2XD-9RTA", request())).toEqual({ ok: false, code: "invalid_token" });
    for (const extra of cases) {
      w.invitations.set("hash:K7PQM2XD9RTA", pending(extra));
      expect(await previewInvitation(makeDeps(), "K7PQ-M2XD-9RTA", request()), JSON.stringify(extra)).toEqual({ ok: false, code: "invalid_token" });
    }
    expect(await previewInvitation(makeDeps(), "não é um código", request())).toEqual({ ok: false, code: "invalid_token" });
  });

  it("activar: nome, NIF normalizado, versões dos termos e da política; a sessão abre sem «Lembrar»", async () => {
    w.invitations.set("hash:K7PQM2XD9RTA", pending());
    const result = await activateInvitation(makeDeps(), input, request());
    expect(result).toEqual({ ok: true, signedIn: true, email: "rui@cliente-b.ao" });
    expect(w.activated[0]).toMatchObject({ clientId: "cli-b", email: "rui@cliente-b.ao", name: "Rui Exemplo", taxId: "5000123456", termsVersion: expect.stringMatching(/^\d{4}-/), privacyVersion: expect.stringMatching(/^\d{4}-/) });
    expect(w.activated[0]!.passwordHash).not.toContain("cacimbo");
    expect(w.passwordCalls.at(-1)).toEqual({ email: "rui@cliente-b.ao", remember: false });
  });

  it("com NIF já registado na empresa, o NIF escrito não substitui o da equipa", async () => {
    w.invitations.set("hash:K7PQM2XD9RTA", pending({ clientHasTaxId: true }));
    await activateInvitation(makeDeps(), { ...input, taxId: "9999999999" }, request());
    expect(w.activated[0]!.taxId).toBeNull();
  });

  it("recusa: sem aceitar os termos, senha fraca ou com o e-mail, NIF inválido, nome vazio", async () => {
    w.invitations.set("hash:K7PQM2XD9RTA", pending({ email: "joana.silva@cliente-b.ao" }));
    const deps = makeDeps();
    expect(await activateInvitation(deps, { ...input, acceptTerms: false }, request())).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await activateInvitation(deps, { ...input, password: "Password12345!" }, request())).toMatchObject({ ok: false, code: "weak_password" });
    expect(await activateInvitation(deps, { ...input, password: "Joana.Silva no miradouro" }, request())).toMatchObject({ ok: false, code: "weak_password" });
    expect(await activateInvitation(deps, { ...input, taxId: "12345" }, request())).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await activateInvitation(deps, { ...input, name: " " }, request())).toMatchObject({ ok: false, code: "invalid_input" });
    expect(w.activated).toHaveLength(0);
  });

  it("um e-mail que já tem conta (da equipa ou de outro convite) não se junta por aqui", async () => {
    w.invitations.set("hash:K7PQM2XD9RTA", pending({ email: "producao@versaodigital.ao" }));
    expect(await activateInvitation(makeDeps(), input, request())).toMatchObject({ ok: false, code: "conflict" });
    expect(w.activated).toHaveLength(0);
  });

  it("dois pedidos ao mesmo tempo: o segundo recebe «convite inválido»", async () => {
    w.invitations.set("hash:K7PQM2XD9RTA", pending());
    const deps = makeDeps();
    deps.directory.activateInvitation = async () => { throw new InvitationNotPendingError(); };
    expect(await activateInvitation(deps, input, request())).toEqual({ ok: false, code: "invalid_token" });
  });

  it("limite: 10 tentativas por hora e IP (validar e activar contam juntos)", async () => {
    const deps = makeDeps();
    for (let i = 0; i < 10; i++) await previewInvitation(deps, "AAAA-BBBB-CCCC", request("10.7.0.1"));
    expect(await previewInvitation(deps, "AAAA-BBBB-CCCC", request("10.7.0.1"))).toMatchObject({ ok: false, code: "rate_limited" });
  });

  it("gerar: só com client:update de âmbito total; o CLIENT nunca convida", async () => {
    const owner: Actor = { userId: "u-owner", organizationId: "org-1", role: "OWNER", grants: [] };
    const sales: Actor = { userId: "u-sales", organizationId: "org-1", role: "FINANCE_MANAGER", grants: [] };
    const client: Actor = { userId: "u-ana", organizationId: "org-1", role: "CLIENT", grants: [] };
    const deps = makeDeps();
    const created = await createClientInvitation(deps, owner, { clientId: "cli-a", email: "Novo@Cliente-A.ao" }, request());
    expect(created).toEqual({ ok: true, code: "K7PQ-M2XD-9RTA", expiresAt: new Date(NOW.getTime() + 7 * 86_400_000), invitationId: "inv-new", clientName: "Cliente A" });
    expect(w.created[0]).toMatchObject({ email: "novo@cliente-a.ao", codeHash: "hash:new" });
    expect(await createClientInvitation(deps, owner, { clientId: "cli-de-outra-org", email: "x@y.ao" }, request())).toEqual({ ok: false, code: "not_found" });
    await expect(createClientInvitation(deps, client, { clientId: "cli-a", email: "x@y.ao" }, request())).rejects.toBeInstanceOf(ForbiddenError);
    // O financeiro e comercial (ADR-040) tem client:update? O resultado segue a matriz (rbac.md): sem âmbito total, recusa.
    const salesAttempt = createClientInvitation(deps, sales, { clientId: "cli-a", email: "x@y.ao" }, request());
    await salesAttempt.then((r) => expect(r.ok).toBe(true), (e: unknown) => expect(e).toBeInstanceOf(ForbiddenError));
  });

  it("gerar: um e-mail que já tem conta (equipa ou outra empresa) é recusado antes de gastar um convite", async () => {
    const owner: Actor = { userId: "u-owner", organizationId: "org-1", role: "OWNER", grants: [] };
    const deps = makeDeps();
    for (const email of ["producao@versaodigital.ao", "ANA@cliente-a.ao"]) {
      const r = await createClientInvitation(deps, owner, { clientId: "cli-a", email }, request());
      expect(r).toMatchObject({ ok: false, code: "conflict" });
    }
    expect(w.created).toHaveLength(0);
  });
});

describe("actor da Área do Cliente", () => {
  const session = (userId: string, createdAt = NOW): SessionInfo => ({
    sessionId: `s-${userId}`, userId, createdAt, activeOrganizationId: null,
    user: { email: "x@y.ao", name: "Pessoa", twoFactorEnabled: false, deletedAt: null },
  });

  it("cliente: papel CLIENT, sem concessões, com a empresa da ligação (nunca do pedido)", async () => {
    w.session = session("u-ana");
    const r = await resolveClientActor(makeDeps(), new Headers({ cookie: "clientId=cli-b" }));
    expect(r).toMatchObject({ status: "ok", clientName: "Cliente A", actor: { userId: "u-ana", organizationId: "org-1", role: "CLIENT", grants: [], clientId: "cli-a" } });
  });

  it("cliente A e cliente B resolvem cada um para a sua empresa", async () => {
    w.accounts.set("u-rui", account("u-rui", "rui@cliente-b.ao"));
    w.links.set("u-rui", [{ organizationId: "org-1", clientId: "cli-b", clientName: "Cliente B", isPrimary: true }]);
    w.session = session("u-ana");
    const a = await resolveClientActor(makeDeps(), new Headers());
    w.session = session("u-rui");
    const b = await resolveClientActor(makeDeps(), new Headers());
    expect(a.status === "ok" && a.actor.clientId).toBe("cli-a");
    expect(b.status === "ok" && b.actor.clientId).toBe("cli-b");
  });

  it("conta da equipa: nunca é cliente, mesmo ligada a uma empresa por engano", async () => {
    w.links.set("u-staff", [{ organizationId: "org-1", clientId: "cli-a", clientName: "Cliente A", isPrimary: true }]);
    w.session = session("u-staff");
    expect((await resolveClientActor(makeDeps(), new Headers())).status).toBe("not_client");
  });

  it("sem empresa cliente activa: not_client; sem sessão: anonymous", async () => {
    w.session = session("u-sem");
    expect((await resolveClientActor(makeDeps(), new Headers())).status).toBe("not_client");
    w.session = null;
    expect((await resolveClientActor(makeDeps(), new Headers())).status).toBe("anonymous");
  });

  it("depois de 30 dias a sessão acaba (e é fechada), mesmo em uso", async () => {
    w.session = session("u-ana", new Date(NOW.getTime() - CLIENT_SESSION_ABSOLUTE_SECONDS * 1000));
    expect((await resolveClientActor(makeDeps(), new Headers())).status).toBe("anonymous");
    expect(w.signedOut).toBe(1);
    w.session = session("u-ana", new Date(NOW.getTime() - (CLIENT_SESSION_ABSOLUTE_SECONDS - 60) * 1000));
    expect((await resolveClientActor(makeDeps(), new Headers())).status).toBe("ok");
  });
});
