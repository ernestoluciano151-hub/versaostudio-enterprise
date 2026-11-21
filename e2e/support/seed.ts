// Semente da pilha dos testes no browser (fase 9, D1), empacotada pelo global-setup com o esbuild
// (como o build:ops: `server-only` troca-se pelo stub). Cria o primeiro OWNER pelo mecanismo oficial
// (bootstrapOwner + hashPassword argon2id, as funções do deploy/bootstrap-owner.sh) e um cliente e um
// projecto «[TESTE]». A palavra-passe chega pelo stdin, em JSON; nunca em argumentos nem no ambiente.
// Escreve no stdout só os identificadores.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { hashPassword } from "@/infra/auth/password-hash";
import { bootstrapOwner } from "@/infra/ops/bootstrap-owner";

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { email: string; password: string };

const url = process.env.E2E_SEED_DATABASE_URL;
if (!url || !/@127\.0\.0\.1:\d+\//.test(url)) throw new Error("E2E_SEED_DATABASE_URL tem de ser a base local dos testes");
const db = new pg.Client({ connectionString: url });
await db.connect();
try {
  const { organizationId, userId } = await bootstrapOwner(
    db,
    { name: "Titular de Teste", email: input.email, organization: "Versão Digital [TESTE]", slug: "versao-digital-teste", password: input.password },
    { osUser: "e2e", host: "localhost" },
    hashPassword,
  );
  // Ainda não há interface para criar clientes e projectos; o test:db faz o mesmo.
  const clientId = `e2ecli${randomBytes(6).toString("hex")}`;
  const projectId = `e2eprj${randomBytes(6).toString("hex")}`;
  await db.query(`INSERT INTO "Client" (id, "organizationId", name, email, "updatedAt") VALUES ($1, $2, 'Cliente [TESTE]', 'cliente-e2e@teste.versaodigital.test', now())`, [clientId, organizationId]);
  await db.query(
    `INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, "updatedAt") VALUES ($1, $2, $3, 'E2E-1', '[TESTE] Projecto do browser', 'PHOTOGRAPHY', now())`,
    [projectId, organizationId, clientId],
  );
  // Um segundo projecto, para «mover».
  const otherProjectId = `e2eprj${randomBytes(6).toString("hex")}`;
  await db.query(
    `INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, "updatedAt") VALUES ($1, $2, $3, 'E2E-2', '[TESTE] Outro projecto', 'PHOTOGRAPHY', now())`,
    [otherProjectId, organizationId, clientId],
  );
  process.stdout.write(JSON.stringify({ organizationId, userId, clientId, projectId, otherProjectId }));
} finally {
  await db.end();
}
