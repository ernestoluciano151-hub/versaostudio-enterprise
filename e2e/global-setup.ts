// Pilha descartável para os testes no browser (fase 9, D1). Sobe a mesma pilha do test:db, cria o
// primeiro OWNER pelo mecanismo oficial (bootstrapOwner, a mesma função do deploy/bootstrap-owner.sh,
// com o hash argon2id da aplicação), semeia um cliente e um projecto «[TESTE]» e arranca a app
// (`next dev`) e o verificador contra ela. No fim pára tudo e apaga os contentores.
//
// A palavra-passe do OWNER é aleatória, gerada aqui, e só passa aos testes por process.env (herdado
// pelos workers); nunca é escrita em disco nem nos registos. O TOTP é activado pelos próprios
// testes, na página «Configurar 2FA», com a chave que a página mostra.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, mkdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { CreateBucketCommand, PutBucketCorsCommand, S3Client } from "@aws-sdk/client-s3";
import { startStack } from "../tests/support/stack";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.E2E_PORT ?? 3217);
const APP_URL = `http://localhost:${PORT}`;
const BUCKET = "versaostudio-e2e";

async function waitForApp(url: string, child: ChildProcess): Promise<void> {
  for (let i = 0; i < 240; i++) {
    if (child.exitCode !== null) throw new Error(`a app parou ao arrancar (código ${child.exitCode})`);
    try {
      const r = await fetch(url, { redirect: "manual" });
      if (r.status < 500) return;
    } catch {
      // ainda a arrancar
    }
    await sleep(1000);
  }
  throw new Error("a app não arrancou em 4 minutos");
}

export default async function setup(): Promise<() => Promise<void>> {
  if (!/^http:\/\/localhost:\d+$/.test(APP_URL)) throw new Error("os testes no browser só correm contra localhost");
  // Outra coisa a responder nesta porta faria os testes correr contra a aplicação errada.
  const busy = await fetch(APP_URL, { redirect: "manual" }).then(() => true, () => false);
  if (busy) throw new Error(`${APP_URL} já responde: escolha outra porta com E2E_PORT`);
  const stack = await startStack(`vs-e2e-${process.pid}`);
  const children: ChildProcess[] = [];
  const teardown = async () => {
    for (const c of children) c.kill("SIGTERM");
    await sleep(1500);
    for (const c of children) if (c.exitCode === null) c.kill("SIGKILL");
    stack.teardown();
  };
  try {
    // O browser envia directamente para o S3 (URLs pré-assinados), como para o R2: o bucket precisa
    // de CORS para a origem da app, como o bucket de produção (ADR-016 §2.5).
    const s3 = new S3Client({ region: "auto", endpoint: stack.s3Endpoint, forcePathStyle: true, credentials: { accessKeyId: stack.s3AccessKey, secretAccessKey: stack.s3SecretKey } });
    await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
    await s3.send(new PutBucketCorsCommand({
      Bucket: BUCKET,
      CORSConfiguration: { CORSRules: [{ AllowedOrigins: [APP_URL], AllowedMethods: ["PUT", "GET", "HEAD"], AllowedHeaders: ["*"], ExposeHeaders: ["ETag"], MaxAgeSeconds: 600 }] },
    }));
    s3.destroy();

    // Primeiro OWNER, pelo mecanismo oficial (e2e/support/seed.ts), e o projecto «[TESTE]».
    execFileSync("npx", [
      "esbuild", "e2e/support/seed.ts", "--bundle", "--platform=node", "--target=node24", "--format=esm", "--packages=external",
      "--alias:server-only=./scripts/ops/server-only.ts", "--outfile=dist/e2e/seed.mjs", "--log-level=warning",
    ], { cwd: ROOT, stdio: "inherit" });
    const email = `owner-${randomBytes(4).toString("hex")}@teste.versaodigital.test`;
    const password = `e2e ${randomBytes(12).toString("base64url")} talatona`;
    const seeded = JSON.parse(execFileSync("node", [`${ROOT}dist/e2e/seed.mjs`], {
      cwd: ROOT, input: JSON.stringify({ email, password }), encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", E2E_SEED_DATABASE_URL: stack.ownerUrl, DATABASE_URL: stack.appUrl },
    })) as { organizationId: string; userId: string; clientId: string; projectId: string; otherProjectId: string };

    const authSecret = randomBytes(32).toString("base64url");
    // Chave IndexNow descartável (ADR-030): o ficheiro da chave em /<chave>.txt. Nada é enviado nos testes.
    const indexNowKey = randomBytes(16).toString("hex");
    // Ambiente mínimo e explícito: a app só recebe o que precisa (nada do ambiente de quem corre os
    // testes) e corre sem modo interactivo.
    const appEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "/tmp", CI: "1",
      NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1", PORT: String(PORT),
      APP_URL, DATABASE_URL: stack.appUrl, REDIS_URL: stack.redisUrl, BETTER_AUTH_SECRET: authSecret, INDEXNOW_KEY: indexNowKey,
      // Pedidos de orçamento (SP-3): gravados na organização semeada. Sem LEADS_NOTIFY_TO: nenhum e-mail sai.
      SITE_ORGANIZATION_ID: seeded.organizationId,
      // Pagamentos por referência (ADR-046) com o gateway falso: sem rede e sem credenciais.
      PAYMENTS_GATEWAY: "fake",
      R2_FILES_ENDPOINT: stack.s3Endpoint, R2_FILES_BUCKET: BUCKET, R2_FILES_ACCESS_KEY_ID: stack.s3AccessKey, R2_FILES_SECRET_ACCESS_KEY: stack.s3SecretKey,
    };
    const app = spawn("npx", ["next", "dev", "--hostname", "localhost", "--port", String(PORT)], { cwd: ROOT, env: appEnv, stdio: ["ignore", "pipe", "pipe"] });
    children.push(app);
    // Registos da app em .playwright/app.log (fora do git), para ver uma falha. A app nunca regista segredos.
    mkdirSync(`${ROOT}.playwright`, { recursive: true });
    const logFile = createWriteStream(`${ROOT}.playwright/app.log`);
    let appLog = "";
    const keep = (d: Buffer) => { logFile.write(d); appLog = (appLog + d.toString()).slice(-20_000); };
    app.stdout?.on("data", keep);
    app.stderr?.on("data", keep);
    await waitForApp(`${APP_URL}/admin/entrar`, app).catch((error: unknown) => {
      throw new Error(`${String(error)}\n${appLog.slice(-4000)}`);
    });
    // A app tem de continuar de pé depois do primeiro pedido (um processo que sai faria os testes
    // falhar com «ligação recusada», sem explicação).
    await sleep(3_000);
    if (app.exitCode !== null) throw new Error(`a app parou depois de arrancar (código ${app.exitCode}); ver .playwright/app.log`);

    // O verificador empacotado, como em produção, com o papel versaostudio_scanner e o clamd real.
    execFileSync("npm", ["run", "build:ops"], { cwd: ROOT, stdio: "ignore" });
    const scanner = spawn("node", [`${ROOT}dist/ops/file-scanner.mjs`], {
      cwd: ROOT, stdio: "ignore",
      env: {
        PATH: process.env.PATH ?? "", NODE_ENV: "test", DATABASE_URL: stack.scannerUrl,
        R2_FILES_ENDPOINT: stack.s3Endpoint, R2_FILES_BUCKET: BUCKET, R2_FILES_ACCESS_KEY_ID: stack.s3AccessKey, R2_FILES_SECRET_ACCESS_KEY: stack.s3SecretKey,
        CLAMD_HOST: stack.clamdHost, CLAMD_PORT: String(stack.clamdPort),
      },
    });
    children.push(scanner);

    Object.assign(process.env, {
      E2E_OWNER_EMAIL: email, E2E_OWNER_PASSWORD: password, E2E_OWNER_ID: seeded.userId, E2E_ORG_ID: seeded.organizationId,
      E2E_CLIENT_ID: seeded.clientId, E2E_PROJECT_ID: seeded.projectId, E2E_OTHER_PROJECT_ID: seeded.otherProjectId, E2E_OWNER_DB_URL: stack.ownerUrl, E2E_BUCKET: BUCKET,
      E2E_INDEXNOW_KEY: indexNowKey, E2E_REDIS_URL: stack.redisUrl,
    });
  } catch (error) {
    await teardown();
    throw error;
  }
  return teardown;
}
