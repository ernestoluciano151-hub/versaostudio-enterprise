#!/usr/bin/env node
// Primeiro OWNER (ADR-014 §2.8). Corre UMA vez, pelo responsável, no servidor:
//
//   cd /opt/versaostudio/app && APP_TAG=$(cat ../shared/current_tag) \
//     docker compose --env-file ../shared/compose.env --profile tools run --rm migrate \
//     node scripts/bootstrap-owner.mjs --email titular@exemplo.ao --name "Nome" \
//       --organization "Versão Digital LDA" --slug versao-digital --app-url https://<domínio>
//
// Cria o utilizador, a organização e a membership OWNER (app_create_organization), e imprime
// SÓ neste terminal um link para definir a palavra-passe, válido 60 min. Não há senhas
// temporárias e o token não fica guardado: na base só o hash do identificador, no formato que o
// Better Auth usa (verification.storeIdentifier = "hashed"). Recusa correr se já houver organizações.
//
// --reissue --email <e-mail> --app-url <url>: emite um novo link para um OWNER activo que já
// existe (o primeiro link expirou, ou o único OWNER perdeu a palavra-passe e o e-mail ainda não
// está configurado). Não cria nem apaga nada; fica AuditLog CRITICAL.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import pg from "pg";

const { values } = parseArgs({
  options: {
    email: { type: "string" }, name: { type: "string" }, organization: { type: "string" }, slug: { type: "string" },
    "app-url": { type: "string" }, "allow-additional": { type: "boolean", default: false },
    reissue: { type: "boolean", default: false },
  },
});

function fail(message) {
  console.error(`ERRO: ${message}`);
  process.exit(1);
}

const reissue = values.reissue;
const email = values.email?.trim().toLowerCase();
const name = values.name?.trim();
const organization = values.organization?.trim();
const slug = values.slug?.trim();
const appUrl = (values["app-url"] ?? process.env.APP_URL ?? "").replace(/\/+$/, "");
const databaseUrl = process.env.MIGRATION_DATABASE_URL;

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) fail("--email inválido");
if (!reissue) {
  if (!name || name.length < 2 || name.length > 120) fail("--name obrigatório (2 a 120 caracteres)");
  if (!organization || organization.length < 2 || organization.length > 160) fail("--organization obrigatório");
  if (!slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 60) fail("--slug inválido (minúsculas, números e hífens)");
}
if (!/^https:\/\/[^/]+$|^http:\/\/localhost(:\d+)?$/.test(appUrl)) fail("--app-url (ou APP_URL) tem de ser https://domínio (ou http://localhost)");
if (!databaseUrl) fail("MIGRATION_DATABASE_URL em falta (corre dentro do contentor migrate)");

/** Token no formato do Better Auth: na base só o SHA-256 de «reset-password:<token>». */
async function issueLink(db, userId) {
  const token = randomBytes(32).toString("base64url");
  const identifier = createHash("sha256").update(`reset-password:${token}`).digest("base64url");
  await db.query(
    `INSERT INTO "Verification" (id, identifier, value, "expiresAt", "updatedAt") VALUES ($1, $2, $3, now() + interval '60 minutes', now())`,
    [randomUUID(), identifier, userId],
  );
  return `${appUrl}/admin/redefinir-palavra-passe?token=${token}`;
}

async function audit(db, organizationId, action, userId, after) {
  await db.query(`SELECT set_config('app.organization_id', $1, true)`, [organizationId]);
  await db.query(
    `INSERT INTO "AuditLog" (id, "organizationId", "actorType", action, "entityType", "entityId", severity, after)
     VALUES ($1, $2, 'SYSTEM', $3, 'User', $4, 'CRITICAL', $5)`,
    [randomUUID(), organizationId, action, userId, JSON.stringify(after)],
  );
}

async function createOwner(db) {
  const orgs = await db.query(`SELECT count(*)::int AS n FROM "Organization"`);
  if (orgs.rows[0].n > 0 && !values["allow-additional"]) throw new Error("já existem organizações; o primeiro OWNER já foi criado. Novos membros entram por convite.");
  const existing = await db.query(`SELECT 1 FROM "User" WHERE email = $1`, [email]);
  if (existing.rowCount) throw new Error("já existe um utilizador com este e-mail (para um novo link: --reissue)");

  const userId = randomUUID();
  await db.query(`INSERT INTO "User" (id, name, email, "emailVerified", "updatedAt") VALUES ($1, $2, $3, false, now())`, [userId, name, email]);
  const created = await db.query(`SELECT app_create_organization($1, $2, $3) AS id`, [organization, slug, userId]);
  const url = await issueLink(db, userId);
  await audit(db, created.rows[0].id, "bootstrap.owner", userId, { email, organization, slug });
  return [`Organização «${organization}» criada; ${email} é OWNER.`, "Abra este link (válido 60 min, uso único) para definir a palavra-passe; a seguir configura o 2FA:", url];
}

async function reissueLink(db) {
  const owners = await db.query(
    `SELECT u.id AS "userId", m."organizationId" FROM "User" u
       JOIN "Membership" m ON m."userId" = u.id AND m.role = 'OWNER' AND m."isActive"
      WHERE u.email = $1 ORDER BY m."createdAt" LIMIT 1`,
    [email],
  );
  if (!owners.rowCount) throw new Error("não há um OWNER activo com este e-mail");
  const { userId, organizationId } = owners.rows[0];
  const url = await issueLink(db, userId);
  await audit(db, organizationId, "bootstrap.reissue_link", userId, { email });
  return [`Novo link para ${email} (válido 60 min, uso único). Ao usá-lo, as sessões anteriores terminam:`, url];
}

const client = new pg.Client({ connectionString: databaseUrl, options: "-c TimeZone=UTC" });
await client.connect();
let lines = [];
try {
  await client.query("BEGIN");
  lines = reissue ? await reissueLink(client) : await createOwner(client);
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  await client.end().catch(() => {});
  fail(error instanceof Error ? error.message : String(error));
}
await client.end();
for (const line of lines) console.log(line);
