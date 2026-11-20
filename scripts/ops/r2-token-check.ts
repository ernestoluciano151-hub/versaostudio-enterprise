// Prova de que o token do R2 do verificador só lê (ajuste à fase 8, 20/11;
// src/application/storage/token-check.ts). Corre DENTRO do contentor file-scanner, com o ambiente
// dele (o token que o verificador usa):
//
//   docker compose exec -T file-scanner node dist/ops/r2-token-check.mjs
//
// Saída: 0 = só leitura; 1 = o token escreve, apaga ou não lê; 2 = configuração ou R2 indisponível.
// Nunca imprime o token nem URLs assinados.
import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { type ProbeResult, checkReadOnlyToken, probeKeyFor } from "@/application/storage/token-check";
import { parseScannerEnv } from "@/infra/config/env";

function denied(error: unknown): boolean {
  const e = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return e?.$metadata?.httpStatusCode === 403 || e?.name === "AccessDenied" || e?.Code === "AccessDenied";
}

async function attempt(run: () => Promise<unknown>): Promise<ProbeResult> {
  try {
    await run();
    return "ok";
  } catch (error) {
    if (denied(error)) return "denied";
    throw error;
  }
}

async function main(): Promise<number> {
  let env;
  try {
    env = parseScannerEnv(process.env);
  } catch (error) {
    console.error(`ERRO: ${error instanceof Error ? error.message : "configuração inválida"}`);
    return 2;
  }
  const client = new S3Client({
    region: "auto",
    endpoint: env.R2_FILES_ENDPOINT,
    credentials: { accessKeyId: env.R2_FILES_ACCESS_KEY_ID, secretAccessKey: env.R2_FILES_SECRET_ACCESS_KEY },
    forcePathStyle: true,
  });
  const Bucket = env.R2_FILES_BUCKET;
  try {
    const result = await checkReadOnlyToken({
      list: () => attempt(() => client.send(new ListObjectsV2Command({ Bucket, MaxKeys: 1, Prefix: "org/" }))),
      put: (Key) => attempt(() => client.send(new PutObjectCommand({ Bucket, Key, Body: "prova" }))),
      delete: (Key) => attempt(() => client.send(new DeleteObjectCommand({ Bucket, Key }))),
    }, probeKeyFor(randomUUID()));
    console.log(result.ok ? result.message : `ERRO: ${result.message}`);
    return result.ok ? 0 : 1;
  } catch (error) {
    const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    console.error(`ERRO: R2 indisponível (${e?.name ?? "erro"}${e?.$metadata?.httpStatusCode ? ` ${e.$metadata.httpStatusCode}` : ""})`);
    return 2;
  } finally {
    client.destroy();
  }
}

process.exitCode = await main();
