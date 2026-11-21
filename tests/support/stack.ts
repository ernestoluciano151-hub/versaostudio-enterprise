// Pilha descartável dos testes (test:db e browser), preparada como em produção:
//   1. Postgres 16 novo, só em 127.0.0.1, com deploy/postgres/init/ (extensões + papel da aplicação);
//   2. `prisma migrate deploy` do zero, com o papel dono do esquema (como o contentor «migrate»);
//   3. deploy/postgres/app-privileges.sql, como o deploy.sh faz a seguir às migrações;
//   4. o papel do verificador com login; Redis sem disco; S3 local (Versity); clamd real.
// No fim os contentores e os volumes são removidos. As palavras-passe são aleatórias e passam ao
// Docker pelo nome da variável de ambiente, não pela linha de comandos.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { TEST_CLAMD_LIMITS } from "../clamd-test-limits";
import { eicar } from "../db/scan-fixtures";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
// S3 local para os testes do armazenamento (ADR-016). O MinIO deixou de publicar imagens; o Versity
// S3 Gateway (Apache 2.0) valida as assinaturas SigV4 como o R2, incluindo os cabeçalhos assinados
// dos URLs pré-assinados. Região «auto», como o R2. Versão fixa (≥ 2 semanas de publicação).
const S3_IMAGE = "versity/versitygw:v1.10.0";

// clamd real (fase 8, ADR-022), com o clamd.conf de produção e limites mais pequenos, e uma base de
// assinaturas mínima feita aqui (só o EICAR): não descarrega as oficiais em cada execução. Mesma
// imagem da produção, lida do próprio docker-compose.yml (fonte única; fixa por digest, verificado
// em tests/tooling/scan-config.test.ts).
const CLAMAV_IMAGE = (() => {
  const m = /\n {2}clamav:\n(?: {4}#[^\n]*\n)* {4}image: (\S+)\n/.exec(readFileSync(`${ROOT}docker-compose.yml`, "utf8"));
  if (!m) throw new Error("imagem do serviço clamav não encontrada no docker-compose.yml");
  return m[1]!;
})();
function testClamdConf(): string {
  let conf = readFileSync(`${ROOT}deploy/clamav/clamd.conf`, "utf8");
  for (const [key, value] of Object.entries(TEST_CLAMD_LIMITS)) {
    const re = new RegExp(`^${key} .*$`, "m");
    if (!re.test(conf)) throw new Error(`clamd.conf sem ${key}`);
    conf = conf.replace(re, `${key} ${value}`);
  }
  return conf;
}

async function waitForClamd(host: string, port: number): Promise<void> {
  const { connect } = await import("node:net");
  for (let i = 0; i < 120; i++) {
    const pong = await new Promise<string>((resolve) => {
      const s = connect(port, host);
      let out = "";
      s.on("data", (d) => { out += d.toString(); });
      s.on("end", () => resolve(out));
      s.on("error", () => resolve(""));
      s.write("zPING\0");
    });
    if (pong.startsWith("PONG")) return;
    await sleep(500);
  }
  throw new Error("o clamd de teste não arrancou");
}

function docker(args: string[], env: Record<string, string> = {}): string {
  return execFileSync("docker", args, { encoding: "utf8", env: { ...process.env, ...env } }).trim();
}

async function waitForInit(NAME: string): Promise<void> {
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

async function waitForHttp(url: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(url);
      return; // qualquer resposta HTTP (mesmo 403) quer dizer que está a escutar
    } catch {
      await sleep(500);
    }
  }
  throw new Error("o S3 de teste não arrancou");
}

export interface Stack {
  readonly ownerUrl: string;
  readonly appUrl: string;
  readonly scannerUrl: string;
  readonly redisUrl: string;
  readonly migrateOutput: string;
  readonly container: string;
  readonly clamdHost: string;
  readonly clamdPort: number;
  readonly clamdContainer: string;
  readonly s3Endpoint: string;
  readonly s3AccessKey: string;
  readonly s3SecretKey: string;
  readonly teardown: () => void;
}

/** Sobe a pilha descartável com o prefixo `NAME` nos contentores. O chamador corre `teardown()`. */
export async function startStack(NAME: string): Promise<Stack> {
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
  const s3AccessKey = `test${randomBytes(8).toString("hex")}`;
  const s3SecretKey = randomBytes(24).toString("hex");
  docker(
    ["run", "-d", "--rm", "--name", `${NAME}-s3`, "-p", "127.0.0.1::7070", "--tmpfs", "/data",
      "-e", "ROOT_ACCESS_KEY", "-e", "ROOT_SECRET_KEY", S3_IMAGE, "--port", ":7070", "--region", "auto", "posix", "/data"],
    { ROOT_ACCESS_KEY: s3AccessKey, ROOT_SECRET_KEY: s3SecretKey },
  );
  const clamDir = mkdtempSync(join(tmpdir(), "vs-clamd-"));
  writeFileSync(join(clamDir, "clamd.conf"), testClamdConf());
  const md5 = (await import("node:crypto")).createHash("md5").update(eicar()).digest("hex");
  execFileSync("mkdir", ["-p", join(clamDir, "db")]);
  writeFileSync(join(clamDir, "db", "test.hdb"), `${md5}:${eicar().length}:Eicar-Test-Signature\n`);
  docker(["run", "-d", "--rm", "--name", `${NAME}-clamd`, "-p", "127.0.0.1::3310", "--tmpfs", "/scantmp:uid=1000,gid=1000",
    "-v", `${join(clamDir, "db")}:/var/lib/clamav`, "-v", `${join(clamDir, "clamd.conf")}:/etc/clamav/clamd.conf:ro`,
    CLAMAV_IMAGE, "clamd", "--foreground"]);
  const teardown = () => {
    // No Linux do CI o arranque do clamd passa a pasta das assinaturas para o utilizador do contentor, e
    // quem corre os testes deixa de a conseguir apagar: devolve-a antes de remover o contentor.
    const owner = typeof process.getuid === "function" ? `${process.getuid()}:${process.getgid?.() ?? process.getuid()}` : null;
    if (owner) {
      try {
        execFileSync("docker", ["exec", "-u", "0", `${NAME}-clamd`, "chown", "-R", owner, "/var/lib/clamav"], { stdio: "ignore" });
      } catch {
        // contentor já parado: o rmSync abaixo diz se ficou alguma coisa
      }
    }
    execFileSync("docker", ["rm", "-f", "-v", NAME, `${NAME}-redis`, `${NAME}-s3`, `${NAME}-clamd`], { stdio: "ignore" });
    rmSync(clamDir, { recursive: true, force: true });
  };
  try {
    await waitForInit(NAME);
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

    // Papel do verificador (ADR-022): nasce sem login; aqui, como o deploy/postgres/scanner-login.sh.
    const scannerPassword = randomBytes(32).toString("hex");
    const owner = new pg.Client({ connectionString: ownerUrl });
    await owner.connect();
    await owner.query(`ALTER ROLE versaostudio_scanner WITH LOGIN PASSWORD '${scannerPassword}'`);
    await owner.end();
    const scannerUrl = `postgresql://versaostudio_scanner:${scannerPassword}@127.0.0.1:${port}/versaostudio`;

    const clamdPort = Number(docker(["port", `${NAME}-clamd`, "3310/tcp"]).split(":").pop());
    await waitForClamd("127.0.0.1", clamdPort);

    const redisPort = docker(["port", `${NAME}-redis`, "6379/tcp"]).split(":").pop();

    const s3Port = docker(["port", `${NAME}-s3`, "7070/tcp"]).split(":").pop();
    const s3Endpoint = `http://127.0.0.1:${s3Port}`;
    await waitForHttp(s3Endpoint);
    return {
      ownerUrl, appUrl, scannerUrl, redisUrl: `redis://127.0.0.1:${redisPort}`, migrateOutput, container: NAME,
      clamdHost: "127.0.0.1", clamdPort, clamdContainer: `${NAME}-clamd`, s3Endpoint, s3AccessKey, s3SecretKey, teardown,
    };
  } catch (error) {
    teardown();
    throw error;
  }
}
