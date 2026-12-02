// Convite de cliente para DESENVOLVIMENTO (ADR-042 Fase 3). Stub até haver o ecrã da equipa (depois da fusão com
// feature/paineis-equipa). Recusa-se a correr em produção ou contra uma base que não seja local. Cria, se faltar,
// uma organização de exemplo e uma empresa cliente «[EXEMPLO]», e um convite para o e-mail indicado. Escreve o
// código no terminal (é a única vez que existe em claro; na base fica o hash).
//
//   npx esbuild scripts/dev/convite-cliente.ts --bundle --platform=node --target=node24 --format=esm \
//     --packages=external --alias:server-only=./scripts/ops/server-only.ts --outfile=dist/dev/convite-cliente.mjs
//   node --env-file=.env.local dist/dev/convite-cliente.mjs --email cliente@exemplo.ao [--empresa "Nome"]
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import pg from "pg";
import { normalizeEmail } from "@/domain/identity/auth-policies";
import { CLIENT_INVITATION_TTL_SECONDS, formatInviteCode } from "@/domain/identity/client-access";
import { hashPassword } from "@/infra/auth/password-hash";
import { inviteCodeFactory } from "@/infra/client-auth/invite-codes";
import { bootstrapOwner } from "@/infra/ops/bootstrap-owner";

function fail(message: string): never {
  process.stderr.write(`ERRO: ${message}\n`);
  process.exit(1);
}

if (process.env.NODE_ENV === "production") fail("só em desenvolvimento.");
const url = process.env.MIGRATION_DATABASE_URL;
if (!url || !/@(127\.0\.0\.1|localhost):\d+\//.test(url)) fail("MIGRATION_DATABASE_URL tem de apontar para a base local de desenvolvimento.");

const { values } = parseArgs({ options: { email: { type: "string" }, empresa: { type: "string" } } });
const email = normalizeEmail(values.email ?? "");
if (!email) fail("indique --email com um e-mail válido.");
const company = `[EXEMPLO] ${(values.empresa ?? "Empresa de demonstração").slice(0, 100)}`;

const db = new pg.Client({ connectionString: url });
await db.connect();
try {
  let org = (await db.query<{ id: string }>(`SELECT id FROM "Organization" ORDER BY "createdAt" LIMIT 1`)).rows[0]?.id;
  if (!org) {
    // Organização de exemplo com um titular sem palavra-passe conhecida (só para o portal ter onde existir).
    ({ organizationId: org } = await bootstrapOwner(
      db,
      { name: "Titular [EXEMPLO]", email: `titular-${randomBytes(3).toString("hex")}@exemplo.test`, organization: "Versão Digital [EXEMPLO]", slug: "versao-digital-exemplo", password: randomBytes(24).toString("base64url") },
      { osUser: "dev", host: "localhost" },
      hashPassword,
    ));
  }
  const clientId = `devcli${randomBytes(6).toString("hex")}`;
  await db.query(`INSERT INTO "Client" (id, "organizationId", type, name, email, "updatedAt") VALUES ($1, $2, 'COMPANY', $3, $4, now())`, [clientId, org, company, email]);
  const { code, hash } = inviteCodeFactory.create();
  const expiresAt = new Date(Date.now() + CLIENT_INVITATION_TTL_SECONDS * 1000);
  await db.query(
    `INSERT INTO "ClientInvitation" (id, "organizationId", "clientId", email, "codeHash", "expiresAt") VALUES ($1, $2, $3, $4, $5, $6)`,
    [`devinv${randomBytes(6).toString("hex")}`, org, clientId, email, hash, expiresAt],
  );
  process.stdout.write(`Convite para ${email} (${company}), válido até ${expiresAt.toISOString()}:\n\n  ${formatInviteCode(code)}\n\n`);
} finally {
  await db.end();
}
