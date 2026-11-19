// Rotação do BETTER_AUTH_SECRET com o Better Auth real (secrets-and-owner-bootstrap.md §4.2):
// a versão nova termina as sessões, os 2FA continuam com a anterior, a recifra passa-os para a
// nova e só então a anterior pode sair. Sem a recifra, retirar a anterior parte os 2FA.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Auth } from "@/infra/auth/auth";
import type { BetterAuthGateway } from "@/infra/identity/auth-gateway";
import { Browser, totp } from "./auth-helpers";
import { freshDatabase, id } from "./helpers";

const S1 = randomBytes(32).toString("hex");
const S2 = randomBytes(32).toString("hex");
const EMAIL = `rotacao-${id().slice(0, 8)}@teste.versaodigital.test`;
const PASSWORD = "rotação do segredo em Talatona";

let owner: pg.Client;
let dropDb: () => Promise<void>;
let client: import("@/generated/prisma/client").PrismaClient;
let userId: string;
let instance: (secret: string) => Auth;
let gatewayFor: (auth: Auth, browser: Browser) => BetterAuthGateway;
let reencrypt: typeof import("@/infra/auth/reencrypt-two-factor").reencryptTwoFactor;
let check: typeof import("@/infra/auth/reencrypt-two-factor").checkTwoFactor;
let totpUri = "";
let backupCodes: string[] = [];

async function storedTwoFactor(): Promise<{ secret: string; backupCodes: string }> {
  const r = await owner.query(`SELECT secret, "backupCodes" FROM "TwoFactor" WHERE "userId" = $1`, [userId]);
  return r.rows[0];
}

/** Entra com senha + TOTP (ou código de recuperação). Devolve o browser com sessão, ou null. */
async function signIn(auth: Auth, ip: string, second: { kind: "totp" | "backup"; code: string }): Promise<Browser | null> {
  const browser = new Browser(ip);
  const gw = gatewayFor(auth, browser);
  const first = await gw.signInWithPassword(EMAIL, PASSWORD, browser.request().headers);
  if (first.status !== "mfa_required") return null;
  try {
    return (await gw.verifySecondFactor(second.kind, second.code, browser.request().headers)).status === "verified" ? browser : null;
  } catch {
    return null; // a biblioteca lança quando não consegue decifrar
  }
}

beforeAll(async () => {
  // Base própria: a recifra percorre todos os 2FA, e na base partilhada há 2FA de outros ficheiros
  // cifrados com outros segredos (em produção todos usam as mesmas chaves).
  const fresh = await freshDatabase();
  dropDb = fresh.drop;
  process.env.DATABASE_URL = fresh.appUrl;
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = S1;
  owner = new (await import("pg")).default.Client({ connectionString: fresh.ownerUrl });
  await owner.connect();

  const [{ createAuth }, { parseServerEnv }, { BetterAuthGateway }, { hashPassword }, rotation, { PrismaClient }, { PrismaPg }] = await Promise.all([
    import("@/infra/auth/auth"), import("@/infra/config/env"), import("@/infra/identity/auth-gateway"),
    import("@/infra/auth/password-hash"), import("@/infra/auth/reencrypt-two-factor"), import("@/generated/prisma/client"), import("@prisma/adapter-pg"),
  ]);
  client = new PrismaClient({ adapter: new PrismaPg({ connectionString: fresh.appUrl, options: "-c TimeZone=UTC" }) });
  instance = (secret) => createAuth(parseServerEnv({ ...process.env, BETTER_AUTH_SECRET: secret }), client);
  gatewayFor = (auth, browser) => new BetterAuthGateway(() => auth, browser.absorb);
  reencrypt = rotation.reencryptTwoFactor;
  check = rotation.checkTwoFactor;

  userId = id();
  await owner.query(`INSERT INTO "User" (id, name, email, "emailVerified", "updatedAt") VALUES ($1, 'Rotação', $2, true, now())`, [userId, EMAIL]);
  await owner.query(`INSERT INTO "Account" (id, "userId", "accountId", "providerId", password, "updatedAt") VALUES ($1, $2, $2, 'credential', $3, now())`,
    [id(), userId, await hashPassword(PASSWORD)]);
});

afterAll(async () => {
  await owner?.end();
  await client?.$disconnect();
  await dropDb?.();
}, 60_000);

describe("rotação do BETTER_AUTH_SECRET", () => {
  let oldSession: Browser;

  it("versão 1: entra, activa o 2FA; os dados ficam cifrados com a versão 1", async () => {
    const auth = instance(`1:${S1}`);
    oldSession = new Browser("10.9.0.1");
    const gw = gatewayFor(auth, oldSession);
    expect(await gw.signInWithPassword(EMAIL, PASSWORD, oldSession.request().headers)).toMatchObject({ status: "signed_in" });
    const enrollment = await gw.startMfaEnrollment(PASSWORD, oldSession.request().headers);
    expect(enrollment).not.toBeNull();
    totpUri = enrollment!.totpUri;
    backupCodes = enrollment!.backupCodes;
    expect(await gw.confirmMfaEnrollment(totp(totpUri), oldSession.request().headers)).toBe(true);
    expect(await gw.getSession(oldSession.request().headers)).not.toBeNull();

    const stored = await storedTwoFactor();
    expect(stored.secret.startsWith("$ba$1$")).toBe(true);
    expect(stored.backupCodes.startsWith("$ba$1$")).toBe(true);
  });

  it("versões 2 e 1: a sessão antiga termina; senha + TOTP continuam a entrar", async () => {
    const auth = instance(`2:${S2}\n1:${S1}`);
    expect(await gatewayFor(auth, oldSession).getSession(oldSession.request().headers)).toBeNull();
    const fresh = await signIn(auth, "10.9.0.2", { kind: "totp", code: totp(totpUri) });
    expect(fresh).not.toBeNull();
    expect(await gatewayFor(auth, fresh!).getSession(fresh!.request().headers)).not.toBeNull();
  });

  it("sem a recifra, retirar a versão 1 parte o 2FA (por isso a recifra é obrigatória)", async () => {
    expect(await signIn(instance(`2:${S2}`), "10.9.0.3", { kind: "totp", code: totp(totpUri) })).toBeNull();
  });

  it("antes da recifra, a verificação só com a versão actual acusa o 2FA ainda na versão 1", async () => {
    expect(await check(instance(`2:${S2}\n1:${S1}`), client)).toEqual({ total: 1, ok: 0, broken: 1, backupCodes: 0 });
  });

  it("a recifra passa o TOTP e os códigos de recuperação para a versão 2; repetir não muda nada", async () => {
    const auth = instance(`2:${S2}\n1:${S1}`);
    expect(await reencrypt(auth, client)).toMatchObject({ reencrypted: 1 });
    const stored = await storedTwoFactor();
    expect(stored.secret.startsWith("$ba$2$")).toBe(true);
    expect(stored.backupCodes.startsWith("$ba$2$")).toBe(true);
    expect(await reencrypt(auth, client)).toMatchObject({ reencrypted: 0 });
    // Depois da recifra, tudo decifra só com a versão 2: segredo TOTP e os 10 códigos de recuperação.
    expect(await check(auth, client)).toEqual({ total: 1, ok: 1, broken: 0, backupCodes: backupCodes.length });
  });

  it("o status do rotate-auth-secret.sh conta os 2FA por versão (só números)", async () => {
    const sql = readFileSync(new URL("../../deploy/sql/two-factor-versions.sql", import.meta.url), "utf8");
    const rows = (await owner.query(sql)).rows.map((r) => Object.values(r)[0]);
    expect(rows).toEqual(["versão 2: 1 2FA"]);
  });

  it("só com a versão 2: TOTP e código de recuperação funcionam; a sessão da versão 1 continua recusada", async () => {
    const auth = instance(`2:${S2}`);
    expect(await signIn(auth, "10.9.0.4", { kind: "totp", code: totp(totpUri) })).not.toBeNull();
    expect(await signIn(auth, "10.9.0.5", { kind: "backup", code: backupCodes[0]! })).not.toBeNull();
    // O código gasto sai da lista, que continua decifrável só com a versão 2.
    expect(await check(auth, client)).toEqual({ total: 1, ok: 1, broken: 0, backupCodes: backupCodes.length - 1 });
    expect(await gatewayFor(auth, oldSession).getSession(oldSession.request().headers)).toBeNull();
  });

  it("o segredo nunca fica na base em claro", async () => {
    const stored = await storedTwoFactor();
    const secretParam = new URL(totpUri).searchParams.get("secret")!;
    expect(stored.secret).not.toContain(secretParam);
    expect(stored.backupCodes).not.toContain(backupCodes[1]!);
  });
});
