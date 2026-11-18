// Primeiro OWNER (P-10). Não se corre directamente: deploy/bootstrap-owner.sh abre o contentor
// «migrate» com um terminal e só a ligação do dono do esquema montada.
//
//   deploy/bootstrap-owner.sh                    primeiro OWNER e organização inicial
//   deploy/bootstrap-owner.sh --reset-password   nova palavra-passe para um OWNER activo
//
// Tudo é pedido no terminal; a palavra-passe sem eco, duas vezes. Nunca vem em argumentos,
// variáveis de ambiente ou ficheiros, e nunca é escrita em lado nenhum (só o hash, na base).
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import pg from "pg";
import { hashPassword } from "@/infra/auth/password-hash";
import { BootstrapRefused, bootstrapOwner, resetOwnerPassword, type Db, type Operator } from "@/infra/ops/bootstrap-owner";

function fail(message: string, code = 1): never {
  process.stderr.write(`ERRO: ${message}\n`);
  process.exit(code);
}

/** Lê uma linha sem eco (modo raw). Ctrl-C cancela. */
function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          process.stdout.write("\n");
          fail("cancelado.", 130);
        } else if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        } else if (ch === "\u007f" || ch === "\b") {
          value = [...value].slice(0, -1).join("");
        } else if (ch >= " ") {
          value += ch;
        }
      }
    };
    stdin.on("data", onData);
  });
}

async function newPassword(): Promise<string> {
  const first = await readHidden("Palavra-passe (12 a 128 caracteres, sem eco): ");
  const second = await readHidden("Repita a palavra-passe: ");
  if (first !== second) fail("as palavras-passe não coincidem. Nada foi criado.");
  return first;
}

function ownerDatabaseUrl(): string {
  const file = process.env.MIGRATION_DATABASE_URL_FILE;
  const url = file ? readFileSync(file, "utf8").trim() : process.env.MIGRATION_DATABASE_URL;
  if (!url?.startsWith("postgresql://")) fail("ligação do dono do esquema em falta (corre pelo deploy/bootstrap-owner.sh).");
  return url;
}

/**
 * Só aceita --reset-password. Qualquer outro argumento termina com código 2, sem stack trace e sem
 * repetir o que foi escrito (pode ser uma palavra-passe): só o nome de uma opção com forma de opção.
 */
function parseCli(): { "reset-password": boolean } {
  try {
    return parseArgs({ options: { "reset-password": { type: "boolean", default: false } }, strict: true }).values;
  } catch {
    const first = process.argv.slice(2).find((arg) => arg !== "--reset-password") ?? "";
    const name = first.split("=")[0]!;
    const shown = /^--?[a-z][a-z-]{0,31}$/.test(name) ? name : "(argumento)";
    fail(`opção não aceite: ${shown}. Uso: bootstrap-owner [--reset-password]; a palavra-passe é sempre pedida no terminal.`, 2);
  }
}

async function main(): Promise<void> {
  const values = parseCli();
  if (!process.stdin.isTTY || !process.stdout.isTTY) fail("precisa de um terminal interactivo (deploy/bootstrap-owner.sh).");
  const operator: Operator = {
    osUser: process.env.OPERATOR_USER?.slice(0, 64) || "desconhecido",
    host: process.env.OPERATOR_HOST?.slice(0, 128) || "desconhecido",
  };

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (question: string) => (await rl.question(question)).trim();
  let answers: { email: string; name: string; organization: string; slug: string };
  if (values["reset-password"]) {
    answers = { email: await ask("E-mail do OWNER: "), name: "", organization: "", slug: "" };
  } else {
    answers = {
      name: await ask("Nome do OWNER: "),
      email: await ask("E-mail: "),
      organization: await ask("Organização (ex.: Versão Digital LDA): "),
      slug: await ask("Slug da organização (ex.: versao-digital): "),
    };
  }
  rl.close();
  const password = await newPassword();

  const client = new pg.Client({ connectionString: ownerDatabaseUrl(), options: "-c TimeZone=UTC" });
  await client.connect();
  const db: Db = { query: (text, values) => client.query(text, values) };
  try {
    if (values["reset-password"]) {
      await resetOwnerPassword(db, answers.email, password, operator, hashPassword);
      console.log(`Palavra-passe do OWNER ${answers.email.toLowerCase()} redefinida. As sessões dele terminaram; o 2FA continua obrigatório.`);
    } else {
      await bootstrapOwner(db, { ...answers, password }, operator, hashPassword);
      console.log(`Organização «${answers.organization}» criada; ${answers.email.toLowerCase()} é OWNER.`);
      console.log("Entre em /admin/entrar com o e-mail e a palavra-passe. O 2FA é configurado a seguir (obrigatório): guarde os 10 códigos de recuperação.");
    }
  } catch (error) {
    if (error instanceof BootstrapRefused) fail(error.message);
    fail("a operação falhou e nada foi alterado (a transacção foi desfeita).");
  } finally {
    await client.end().catch(() => {});
  }
}

await main();
