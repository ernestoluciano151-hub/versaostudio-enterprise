// Fase 8: o verificador empacotado (dist/ops/file-scanner.mjs) como processo, no que só o ciclo dele
// faz: sem clamd não reserva ficheiros (não gasta tentativas), escreve o batimento, recusa arrancar
// com o papel errado e pára depressa com SIGTERM (o docker stop dá 10 s). O caminho normal e a
// ausência de segredos na saída estão em tests/db/no-secrets.test.ts.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { connect, id, insert, seedTenant, type Tenant } from "./helpers";

const ROOT = new URL("../../", import.meta.url).pathname;
const SCRIPT = `${ROOT}dist/ops/file-scanner.mjs`;
let owner: pg.Client;
let app: pg.Client;
let T: Tenant;

beforeAll(async () => {
  execFileSync("npm", ["run", "build:ops"], { cwd: ROOT, stdio: "ignore" });
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `fsp-${id().slice(0, 6)}`);
});
afterAll(async () => {
  for (const c of [app, owner]) await c.end();
});

const env = (over: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  PATH: process.env.PATH ?? "", NODE_ENV: "test" as const, DATABASE_URL: inject("scannerUrl"),
  R2_FILES_ENDPOINT: inject("s3Endpoint"), R2_FILES_BUCKET: "versaostudio-scanproc",
  R2_FILES_ACCESS_KEY_ID: inject("s3AccessKey"), R2_FILES_SECRET_ACCESS_KEY: inject("s3SecretKey"),
  CLAMD_HOST: "127.0.0.1", CLAMD_PORT: String(inject("clamdPort")), ...over,
});

describe("verificador (processo)", () => {
  it("com o clamd em baixo não reserva ficheiros; SIGTERM pára em menos de 5 s", async () => {
    const fileId = id();
    await insert(owner, "FileObject", {
      id: fileId, organizationId: T.orgId, projectId: T.projectId, clientId: T.clientId, bucket: "versaostudio-scanproc",
      storageKey: `org/${T.orgId}/files/${fileId}`, fileName: "x.png", mimeType: "image/png", kind: "PHOTO", sizeBytes: "10", uploadedById: T.ownerUserId,
    });
    await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $2, "checksumSha256" = $3, "completedAt" = now() WHERE id = $1`, [fileId, "0".repeat(32), "0".repeat(64)]);

    // Uma porta onde nada escuta: o clamd «em baixo».
    const child = spawn("node", [SCRIPT], { env: env({ CLAMD_PORT: "1" }), stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d: Buffer) => { output += d.toString(); });
    child.stderr.on("data", (d: Buffer) => { output += d.toString(); });
    const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
    const deadline = Date.now() + 15_000;
    while (!output.includes("clamd indisponível") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 1_000));
    expect(output).toContain("clamd indisponível: à espera, sem reservar ficheiros");
    const row = (await owner.query(`SELECT "scanStatus", "scanAttempts", "scanStartedAt" FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];
    expect(row).toEqual({ scanStatus: "PENDING", scanAttempts: 0, scanStartedAt: null });

    const t0 = Date.now();
    child.kill("SIGTERM");
    expect(await exited).toBe(0);
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(output).toContain("verificador parado");
    // O ficheiro fica para um verificador com clamd (o resto da suite não depende dele).
    await owner.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN', "scannedAt" = now(), "sha256VerifiedAt" = now() WHERE id = $1`, [fileId]);
  }, 30_000);

  it("escreve o batimento que o healthcheck lê", async () => {
    // O caminho /tmp/heartbeat é fixo (tmpfs no contentor). Aqui só se confirma que o processo o
    // escreve ao arrancar e que o valor é um instante recente, como o healthcheck do compose espera.
    const before = Date.now();
    const child = spawn("node", [SCRIPT], { env: env({ CLAMD_PORT: "1" }), stdio: "ignore" });
    const exited = new Promise((resolve) => child.on("exit", resolve));
    await new Promise((r) => setTimeout(r, 1_500));
    child.kill("SIGTERM");
    await exited;
    const beat = Number(readFileSync("/tmp/heartbeat", "utf8"));
    expect(beat).toBeGreaterThanOrEqual(before);
    expect(Date.now() - beat).toBeLessThan(120_000);
  }, 30_000);

  it("recusa arrancar com outro papel da base, sem mostrar a ligação", () => {
    const appUrl = inject("appUrl");
    const r = spawnSync("node", [SCRIPT], { env: env({ DATABASE_URL: appUrl }), encoding: "utf8", timeout: 15_000 });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("DATABASE_URL");
    const password = decodeURIComponent(new URL(appUrl).password);
    expect(`${r.stdout}${r.stderr}`).not.toContain(password);
  });
});

// Ajuste à fase 8 (20/11): a prova do token só de leitura (dist/ops/r2-token-check.mjs), como corre no
// contentor. As credenciais do S3 dos testes escrevem: a prova tem de falhar e não deixar nada para trás.
describe("prova do token do verificador (processo)", () => {
  const TOKEN_SCRIPT = `${ROOT}dist/ops/r2-token-check.mjs`;

  it("um token que escreve → saída 1 com o motivo; a chave de prova é apagada; nenhum segredo na saída", async () => {
    const { CreateBucketCommand, ListObjectsV2Command, S3Client } = await import("@aws-sdk/client-s3");
    const s3 = new S3Client({ region: "auto", endpoint: inject("s3Endpoint"), forcePathStyle: true,
      credentials: { accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") } });
    await s3.send(new CreateBucketCommand({ Bucket: "versaostudio-scanproc" })).catch(() => undefined);
    const r = spawnSync("node", [TOKEN_SCRIPT], { env: env(), encoding: "utf8", timeout: 30_000 });
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe("ERRO: o token escreve no bucket: tem de ser só de leitura («Object Read only»)");
    const left = await s3.send(new ListObjectsV2Command({ Bucket: "versaostudio-scanproc", Prefix: "_probe/" }));
    expect(left.KeyCount ?? 0).toBe(0);
    expect(`${r.stdout}${r.stderr}`).not.toContain(inject("s3SecretKey"));
    s3.destroy();
  }, 60_000);

  it("sem configuração → saída 2 com «ERRO:», sem mostrar valores", () => {
    const r = spawnSync("node", [TOKEN_SCRIPT], { env: env({ R2_FILES_ACCESS_KEY_ID: "" }), encoding: "utf8", timeout: 15_000 });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/^ERRO: .*R2_FILES_ACCESS_KEY_ID/);
    expect(`${r.stdout}${r.stderr}`).not.toContain(inject("s3SecretKey"));
  });
});
