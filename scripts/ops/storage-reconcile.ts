// Reconciliação diária base ↔ R2 dos ficheiros (ST-4.4, STORAGE-ARCHITECTURE.md §6.3). Corre pelo
// deploy/storage-reconcile.sh (cron), num contentor descartável «storage-tools» com só a ligação da
// app à base e o token dos ficheiros. Reporta e grava em StorageReconciliation; nunca apaga nem
// corrige. Imprime só ids abreviados e contagens.
//
// Saída: 0 sem divergências · 1 com divergências · 2 erro · 3 R2_FILES_* por configurar.
import { reconcileStorage } from "@/application/storage/reconcile-storage";
import { formatBytes } from "@/domain/storage/storage-policy";
import { parseStorageToolsEnv } from "@/infra/config/env";
import { setDatabaseUrl } from "@/infra/db/prisma";
import { R2ObjectStorage } from "@/infra/storage/r2-storage";
import { PrismaReconcileStore } from "@/infra/storage/storage-admin-store";

try {
  const env = parseStorageToolsEnv(process.env);
  const prisma = setDatabaseUrl(env.DATABASE_URL);
  if (!env.R2_FILES_ENDPOINT || !env.R2_FILES_BUCKET || !env.R2_FILES_ACCESS_KEY_ID || !env.R2_FILES_SECRET_ACCESS_KEY) {
    process.stderr.write("AVISO: R2_FILES_* por configurar; nada a reconciliar.\n");
    await prisma.$disconnect();
    process.exit(3);
  }
  const objects = new R2ObjectStorage({
    endpoint: env.R2_FILES_ENDPOINT, bucket: env.R2_FILES_BUCKET, accessKeyId: env.R2_FILES_ACCESS_KEY_ID, secretAccessKey: env.R2_FILES_SECRET_ACCESS_KEY,
  });
  const results = await reconcileStorage({ store: new PrismaReconcileStore(() => prisma), objects, clock: { now: () => new Date() } });
  for (const { organizationId, report: r, divergent } of results) {
    console.log(`${divergent ? "DIVERGE" : "OK     "} organização ${organizationId.slice(0, 8)}: ${r.objectCount} objectos (${formatBytes(r.objectBytes)}); `
      + `órfãos ${r.orphanObjects}, em falta ${r.missingObjects}, tamanho diferente ${r.sizeMismatches}, abandonados ${r.staleUploads}, contadores ${r.counterDrift}`);
  }
  await prisma.$disconnect();
  process.exit(results.some((r) => r.divergent) ? 1 : 0);
} catch (error) {
  process.stderr.write(`ERRO: ${error instanceof Error ? error.message.split("\n")[0] : "reconciliação falhou"}\n`);
  process.exit(2);
}
