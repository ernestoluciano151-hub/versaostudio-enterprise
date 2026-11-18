import { randomUUID } from "node:crypto";
import { normalizeEmail } from "@/domain/identity/auth-policies";
import { PASSWORD_MESSAGES, checkPassword } from "@/domain/identity/password-policy";

// Primeiro OWNER (P-10, docs/security/secrets-and-owner-bootstrap.md §4.3). Corre só pelo
// terminal do servidor (deploy/bootstrap-owner.sh), com a ligação do dono do esquema.
//
// - A conta é criada como a aplicação cria as contas dos convites: utilizador e conta
//   «credential» do Better Auth, com o hash da função de palavra-passe configurada no Better Auth
//   (`emailAndPassword.password.hash`, argon2id). O teste prova que o Better Auth entra com ela.
// - Tudo numa transacção com um bloqueio próprio: duas execuções simultâneas não criam duas
//   organizações, e uma falha a meio não deixa utilizador, conta nem organização.
// - Só corre numa base sem organizações. Depois disso, recusa e explica: os membros entram por
//   convite. Não há opção para passar por cima.
// - Auditoria CRITICAL com quem correu o comando (utilizador e máquina), nunca a palavra-passe.

export type Db = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
};

export type OwnerInput = { name: string; email: string; organization: string; slug: string; password: string };
export type Operator = { osUser: string; host: string };
type Hash = (password: string) => Promise<string>;

export type RefusalCode = "invalid_input" | "weak_password" | "already_initialized" | "email_exists" | "not_owner";

export class BootstrapRefused extends Error {
  constructor(readonly code: RefusalCode, message: string) {
    super(message);
    this.name = "BootstrapRefused";
  }
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const LOCK_KEY = "versaostudio.bootstrap-owner";

function clean(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

/** Valida e normaliza a entrada. Lança BootstrapRefused com uma mensagem para o terminal. */
export function validateOwnerInput(raw: OwnerInput): OwnerInput {
  const name = clean(raw.name);
  const organization = clean(raw.organization);
  const slug = raw.slug.trim();
  const email = normalizeEmail(raw.email);
  if (name.length < 2 || name.length > 120) throw new BootstrapRefused("invalid_input", "Nome: 2 a 120 caracteres.");
  if (!email) throw new BootstrapRefused("invalid_input", "E-mail inválido.");
  if (organization.length < 2 || organization.length > 160) throw new BootstrapRefused("invalid_input", "Organização: 2 a 160 caracteres.");
  if (!SLUG.test(slug) || slug.length > 60) throw new BootstrapRefused("invalid_input", "Slug: minúsculas, números e hífens, até 60 caracteres.");
  assertPassword(raw.password, email);
  return { name, email, organization, slug, password: raw.password };
}

function assertPassword(password: string, email: string): void {
  const problem = checkPassword(password, { email });
  if (problem) throw new BootstrapRefused("weak_password", PASSWORD_MESSAGES[problem]);
}

async function inTransaction<T>(db: Db, work: () => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  try {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [LOCK_KEY]);
    const result = await work();
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function audit(db: Db, organizationId: string, action: string, userId: string, after: Record<string, unknown>): Promise<void> {
  // A RLS é forçada também para o dono: o registo entra no contexto da organização.
  await db.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
  await db.query(
    `INSERT INTO "AuditLog" (id, "organizationId", "actorType", action, "entityType", "entityId", severity, after)
     VALUES ($1, $2, 'SYSTEM', $3, 'User', $4, 'CRITICAL', $5)`,
    [randomUUID(), organizationId, action, userId, JSON.stringify(after)],
  );
}

/** Cria o primeiro OWNER e a organização inicial. Só numa base sem organizações. */
export async function bootstrapOwner(db: Db, raw: OwnerInput, operator: Operator, hash: Hash): Promise<{ userId: string; organizationId: string }> {
  const input = validateOwnerInput(raw);
  // O hash (argon2id, ~100 ms) fica fora da transacção e do bloqueio.
  const passwordHash = await hash(input.password);
  return inTransaction(db, async () => {
    const orgs = await db.query(`SELECT count(*)::int AS n FROM "Organization"`);
    if (Number(orgs.rows[0]?.n) > 0) {
      throw new BootstrapRefused("already_initialized",
        "A inicialização já foi concluída: já existe uma organização com OWNER. Novos membros entram por convite no backoffice; para recuperar o acesso do OWNER use --reset-password.");
    }
    const existing = await db.query(`SELECT 1 FROM "User" WHERE email = $1`, [input.email]);
    if (existing.rowCount) throw new BootstrapRefused("email_exists", "Já existe um utilizador com este e-mail.");

    const userId = randomUUID();
    await db.query(`INSERT INTO "User" (id, name, email, "emailVerified", "updatedAt") VALUES ($1, $2, $3, false, now())`, [userId, input.name, input.email]);
    await db.query(
      `INSERT INTO "Account" (id, "userId", "accountId", "providerId", password, "updatedAt") VALUES ($1, $2, $2, 'credential', $3, now())`,
      [randomUUID(), userId, passwordHash],
    );
    const created = await db.query(`SELECT app_create_organization($1, $2, $3) AS id`, [input.organization, input.slug, userId]);
    const organizationId = String(created.rows[0]?.id);
    await audit(db, organizationId, "bootstrap.owner", userId, {
      email: input.email, organization: input.organization, slug: input.slug, operator, via: "deploy/bootstrap-owner.sh",
    });
    return { userId, organizationId };
  });
}

/**
 * Nova palavra-passe para um OWNER activo que perdeu a sua (o e-mail de recuperação ainda não está
 * configurado). Termina todas as sessões dele; o 2FA mantém-se obrigatório.
 */
export async function resetOwnerPassword(db: Db, rawEmail: string, password: string, operator: Operator, hash: Hash): Promise<{ userId: string }> {
  const email = normalizeEmail(rawEmail);
  if (!email) throw new BootstrapRefused("invalid_input", "E-mail inválido.");
  assertPassword(password, email);
  const passwordHash = await hash(password);
  return inTransaction(db, async () => {
    const owners = await db.query(
      `SELECT u.id AS "userId", m."organizationId" FROM "User" u
         JOIN "Membership" m ON m."userId" = u.id AND m.role = 'OWNER' AND m."isActive"
        WHERE u.email = $1 AND u."deletedAt" IS NULL ORDER BY m."createdAt" LIMIT 1`,
      [email],
    );
    if (!owners.rowCount) throw new BootstrapRefused("not_owner", "Não há um OWNER activo com este e-mail.");
    const userId = String(owners.rows[0]!.userId);
    const organizationId = String(owners.rows[0]!.organizationId);
    const updated = await db.query(`UPDATE "Account" SET password = $1, "updatedAt" = now() WHERE "userId" = $2 AND "providerId" = 'credential'`, [passwordHash, userId]);
    if (updated.rowCount !== 1) throw new BootstrapRefused("not_owner", "O OWNER não tem conta com palavra-passe.");
    await db.query(`DELETE FROM "Session" WHERE "userId" = $1`, [userId]);
    await audit(db, organizationId, "bootstrap.reset_owner_password", userId, { email, operator, via: "deploy/bootstrap-owner.sh" });
    return { userId };
  });
}
