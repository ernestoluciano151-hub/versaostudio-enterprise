// Verificador de ficheiros (fase 8, ST-8.5 e ST-8.6; ADR-022). Processo contínuo no contentor
// «file-scanner» (docker-compose.yml): um ficheiro de cada vez, pela fila da base
// (application/storage/scan.ts). Liga-se com o papel versaostudio_scanner, lê do R2 com o token
// dos ficheiros e envia ao clamd na rede interna «scan».
//
// Registos: uma linha por ficheiro (id abreviado, estado, duração, tamanho). Nunca o nome do
// ficheiro, a chave, URLs ou credenciais. Batimento em /tmp/heartbeat (tmpfs) a cada 15 s enquanto o
// processo vive, também durante uma análise longa; lido pelo healthcheck do contentor. O progresso
// da fila vê-o o monitor.sh na base.
//
// Com o clamd em baixo (arranque, actualização, reinício), não reserva ficheiros: cada reserva gasta
// uma das 3 tentativas, e uma paragem de 15 minutos punha tudo em ERROR.
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { PRODUCTION_INSPECTION_LIMITS } from "@/application/storage/archive-inspect";
import { scanNextFile } from "@/application/storage/scan";
import { parseScannerEnv } from "@/infra/config/env";
import { setDatabaseUrl } from "@/infra/db/prisma";
import { ClamdClient } from "@/infra/storage/clamd";
import { R2ObjectStorage } from "@/infra/storage/r2-storage";
import { PrismaScanStore } from "@/infra/storage/scan-store";

const IDLE_MS = 5_000;
const ERROR_BACKOFF_MS = 30_000;
const HEARTBEAT_MS = 15_000;
let stopping = false;
// As esperas acabam com o sinal: o docker stop dá 10 s antes do SIGKILL.
const stop = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { stopping = true; stop.abort(); });
const wait = (ms: number) => sleep(ms, undefined, { signal: stop.signal }).catch(() => undefined);

const beat = () => {
  try {
    writeFileSync("/tmp/heartbeat", `${Date.now()}\n`);
  } catch {
    // sem /tmp gravável (desenvolvimento): o healthcheck falha e isso vê-se
  }
};
const mb = (n: bigint) => `${(Number(n) / 1_000_000).toFixed(1)} MB`;

try {
  const env = parseScannerEnv(process.env);
  const prisma = setDatabaseUrl(env.DATABASE_URL);
  const deps = {
    store: new PrismaScanStore(() => prisma),
    reader: new R2ObjectStorage({
      endpoint: env.R2_FILES_ENDPOINT, bucket: env.R2_FILES_BUCKET, accessKeyId: env.R2_FILES_ACCESS_KEY_ID,
      secretAccessKey: env.R2_FILES_SECRET_ACCESS_KEY, requestTimeoutMs: 120_000,
    }),
    scanner: new ClamdClient({ host: env.CLAMD_HOST, port: env.CLAMD_PORT }),
    archive: PRODUCTION_INSPECTION_LIMITS,
    clock: { now: () => Date.now() },
  };
  console.log(`${new Date().toISOString()} verificador a arrancar (clamd ${env.CLAMD_HOST}:${env.CLAMD_PORT})`);
  beat();
  const heartbeat = setInterval(beat, HEARTBEAT_MS);
  let clamdDown = false;
  while (!stopping) {
    try {
      await deps.scanner.ping();
      if (clamdDown) console.log(`${new Date().toISOString()} clamd disponível de novo`);
      clamdDown = false;
    } catch {
      if (!clamdDown) console.log(`${new Date().toISOString()} clamd indisponível: à espera, sem reservar ficheiros`);
      clamdDown = true;
      await wait(ERROR_BACKOFF_MS);
      continue;
    }
    try {
      const step = await scanNextFile(deps);
      if (step.kind === "idle") {
        await wait(IDLE_MS);
        continue;
      }
      const id = step.job.fileId.slice(0, 8);
      const size = mb(step.job.sizeBytes);
      if (step.kind === "done") {
        console.log(`${new Date().toISOString()} ficheiro ${id}: ${step.status} em ${step.durationMs} ms (${size}, tentativa ${step.job.attempts})`);
      } else {
        console.log(`${new Date().toISOString()} ficheiro ${id}: ${step.kind.toUpperCase()} — ${step.reason} (${size}, tentativa ${step.job.attempts})`);
      }
    } catch (error) {
      // A base falhou (não um ficheiro): esperar e tentar de novo, sem sair.
      process.stderr.write(`${new Date().toISOString()} ERRO na fila: ${error instanceof Error ? error.message.split("\n")[0]!.slice(0, 200) : "falha"}\n`);
      await wait(ERROR_BACKOFF_MS);
    }
  }
  clearInterval(heartbeat);
  await prisma.$disconnect();
  console.log(`${new Date().toISOString()} verificador parado`);
  process.exit(0);
} catch (error) {
  process.stderr.write(`ERRO: ${error instanceof Error ? error.message.split("\n")[0] : "o verificador não arrancou"}\n`);
  process.exit(2);
}
