#!/usr/bin/env node
// Primeiro OWNER (ADR-014 §2.8). Corre UMA vez, pelo responsável, no servidor:
//
//   cd /opt/versaostudio/app && APP_TAG=$(cat ../shared/current_tag) \
//     docker compose --env-file ../shared/compose.env run --rm migrate \
//     node scripts/bootstrap-owner.mjs --email titular@exemplo.ao --name "Nome" --organization "Versão Digital LDA" --slug versao-digital
//
// Cria o utilizador, a organização e a membership OWNER (app_create_organization), e imprime
// SÓ neste terminal um link para definir a palavra-passe, válido 60 min. Não há senhas
// temporárias e o token não fica guardado: na base só o hash do identificador, no formato que o
// Better Auth usa (verification.storeIdentifier = "hashed"). Recusa correr se já houver organizações.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import pg from "pg";

const { values } = parseArgs({
  options: {
    email: { type: "string" }, name: { type: "string" }, organization: { type: "string" }, slug: { type: "string" },
    "app-url": { type: "string" }, "allow-additional": { type: "boolean", default: false },
  },
});

function fail(message) {
  console.error(`ERRO: ${message}`);
  process.exit(1);
}

const email = values.email?.trim().toLowerCase();
const name = values.name?.trim();
const organization = values.organization?.trim();
const slug = values.slug?.trim();
const appUrl = (values["app-url"] ?? process.env.APP_URL ?? "").replace(/\/+$/, "");
const databaseUrl = process.env.MIGRATION_DATABASE_URL;

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) fail("--email inválido");
if (!name || name.length < 2 || name.length > 120) fail("--name obrigatório (2 a 120 caracteres)");
if (!organization || organization.length < 2 || organization.length > 160) fail("--organization obrigatório");
if (!slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 60) fail("--slug inválido (minúsculas, números e hífens)");
if (!/^https:\/\/[^/]+$|^http:\/\/localhost(:\d+)?$/.test(appUrl)) fail("--app-url (ou APP_URL) tem de ser https://domínio (ou http://localhost)");
if (!databaseUrl) fail("MIGRATION_DATABASE_URL em falta (corre dentro do contentor migrate)");

const client = new pg.Client({ connectionString: databaseUrl, options: "-c TimeZone=UTC" });
await client.connect();
try {
  await client.query("BEGIN");
  const orgs = await client.query(`SELECT count(*)::int AS n FROM "Organization"`);
  if (orgs.rows[0].n > 0 && !values["allow-additional"]) fail("já existem organizações; o primeiro OWNER já foi criado. Novos membros entram por convite.");
  const existing = await client.query(`SELECT 1 FROM "User" WHERE email = $1`, [email]);
  if (existing.rowCount) fail("já existe um utilizador com este e-mail");

  const userId = randomUUID();
  await client.query(`INSERT INTO "User" (id, name, email, "emailVerified", "updatedAt") VALUES ($1, $2, $3, false, now())`, [userId, name, email]);
  const created = await client.query(`SELECT app_create_organization($1, $2, $3) AS id`, [organization, slug, userId]);
  const organizationId = created.rows[0].id;

  const token = randomBytes(32).toString("base64url");
  const identifier = createHash("sha256").update(`reset-password:${token}`).digest("base64url");
  await client.query(
    `INSERT INTO "Verification" (id, identifier, value, "expiresAt", "updatedAt") VALUES ($1, $2, $3, now() + interval '60 minutes', now())`,
    [randomUUID(), identifier, userId],
  );

  await client.query(`SELECT set_config('app.organization_id', $1, true)`, [organizationId]);
  await client.query(
    `INSERT INTO "AuditLog" (id, "organizationId", "actorType", action, "entityType", "entityId", severity, after)
     VALUES ($1, $2, 'SYSTEM', 'bootstrap.owner', 'User', $3, 'CRITICAL', $4)`,
    [randomUUID(), organizationId, userId, JSON.stringify({ email, organization, slug })],
  );
  await client.query("COMMIT");

  console.log(`Organização «${organization}» criada; ${email} é OWNER.`);
  console.log("Abra este link (válido 60 min, uso único) para definir a palavra-passe; a seguir configura o 2FA:");
  console.log(`${appUrl}/admin/redefinir-palavra-passe?token=${token}`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await client.end();
}
