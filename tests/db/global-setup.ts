// Postgres 16 descartável para os testes da base de dados, preparado como em produção:
//   1. contentor novo, só em 127.0.0.1, com deploy/postgres/init/ (extensões + papel da aplicação);
//   2. `prisma migrate deploy` do zero, com o papel dono do esquema (como o contentor «migrate»);
//   3. deploy/postgres/app-privileges.sql, como o deploy.sh faz a seguir às migrações;
//   4. os testes ligam-se como dono e como versaostudio_app.
// No fim o contentor e o volume são removidos. As palavras-passe são aleatórias e passam ao
// Docker pelo nome da variável de ambiente, não pela linha de comandos.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    ownerUrl: string;
    appUrl: string;
    redisUrl: string;
    migrateOutput: string;
    container: string;
  }
}

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const NAME = `vs-dbtest-${process.pid}`;

function docker(args: string[], env: Record<string, string> = {}): string {
  return execFileSync("docker", args, { encoding: "utf8", env: { ...process.env, ...env } }).trim();
}

async function waitForInit(): Promise<void> {
  for (let i = 0; i < 120; i++) {
    const logs = execFileSync("docker", ["logs", NAME], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (logs.includes("PostgreSQL init process complete")) return;
    await sleep(500);
  }
  throw new Error("o Postgres de teste não terminou a inicialização");
}

async function waitForConnection(url: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    const client = new pg.Client({ connectionString: url });
    try {
      await client.connect();
      await client.end();
      return;
    } catch {
      await sleep(500);
    }
  }
  throw new Error("sem ligação ao Postgres de teste");
}

export default async function setup(project: TestProject): Promise<() => void> {
  const ownerPassword = randomBytes(16).toString("hex");
  const appPassword = randomBytes(16).toString("hex");
  docker(
    [
      "run", "-d", "--rm", "--name", NAME, "-p", "127.0.0.1::5432",
      "-e", "POSTGRES_USER=versaostudio_owner", "-e", "POSTGRES_DB=versaostudio", "-e", "TZ=UTC",
      "-e", "POSTGRES_PASSWORD", "-e", "PG_APP_PASSWORD",
      "-v", `${ROOT}deploy/postgres/init:/docker-entrypoint-initdb.d:ro`,
      "postgres:16-alpine",
    ],
    { POSTGRES_PASSWORD: ownerPassword, PG_APP_PASSWORD: appPassword },
  );
  // Redis descartável para os limites de tentativas e bloqueios (Etapa 6), sem disco.
  docker(["run", "-d", "--rm", "--name", `${NAME}-redis`, "-p", "127.0.0.1::6379", "redis:7-alpine", "redis-server", "--save", "", "--appendonly", "no"]);
  const teardown = () => {
    execFileSync("docker", ["rm", "-f", "-v", NAME, `${NAME}-redis`], { stdio: "ignore" });
  };
  try {
    await waitForInit();
    const port = docker(["port", NAME, "5432/tcp"]).split(":").pop();
    const ownerUrl = `postgresql://versaostudio_owner:${ownerPassword}@127.0.0.1:${port}/versaostudio`;
    const appUrl = `postgresql://versaostudio_app:${appPassword}@127.0.0.1:${port}/versaostudio`;
    await waitForConnection(ownerUrl);

    const migrateOutput = execFileSync("npx", ["prisma", "migrate", "deploy"], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, MIGRATION_DATABASE_URL: ownerUrl },
    });
    // Como o deploy/deploy.sh: depois das migrações, os privilégios da aplicação.
    execFileSync("docker", ["exec", "-i", NAME, "psql", "-U", "versaostudio_owner", "-d", "versaostudio", "-v", "ON_ERROR_STOP=1", "-q"], {
      input: readFileSync(`${ROOT}deploy/postgres/app-privileges.sql`),
      stdio: ["pipe", "ignore", "inherit"],
    });

    const redisPort = docker(["port", `${NAME}-redis`, "6379/tcp"]).split(":").pop();
    project.provide("redisUrl", `redis://127.0.0.1:${redisPort}`);
    project.provide("ownerUrl", ownerUrl);
    project.provide("appUrl", appUrl);
    project.provide("migrateOutput", migrateOutput);
    project.provide("container", NAME);
  } catch (error) {
    teardown();
    throw error;
  }
  return teardown;
}
