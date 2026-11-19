// Limpeza dos uploads abandonados (ST-5.2, STORAGE-ARCHITECTURE.md §5.6). Corre pelo
// deploy/storage-cleanup.sh (cron, de hora a hora), no contentor descartável «storage-tools» (só a
// ligação da app à base e o token dos ficheiros). Aborta no R2 e marca ABORTED os uploads
// PENDING/UPLOADING com mais de 24 h; a reserva da quota sai pelo trigger. Nunca toca num ficheiro
// concluído. Imprime só ids abreviados e contagens.
//
// Saída: 0 tudo limpo · 1 alguns ficaram por abortar (R2 em falha; a próxima execução repete) ·
// 2 erro · 3 R2_FILES_* por configurar.
import { cleanupAbandonedUploads } from "@/application/storage/upload";
import { parseStorageToolsEnv } from "@/infra/config/env";
import { setDatabaseUrl } from "@/infra/db/prisma";
import { R2ObjectStorage } from "@/infra/storage/r2-storage";
import { PrismaUploadCleanupStore } from "@/infra/storage/upload-store";

try {
  const env = parseStorageToolsEnv(process.env);
  const prisma = setDatabaseUrl(env.DATABASE_URL);
  if (!env.R2_FILES_ENDPOINT || !env.R2_FILES_BUCKET || !env.R2_FILES_ACCESS_KEY_ID || !env.R2_FILES_SECRET_ACCESS_KEY) {
    process.stderr.write("AVISO: R2_FILES_* por configurar; nada a limpar.\n");
    await prisma.$disconnect();
    process.exit(3);
  }
  const storage = new R2ObjectStorage({
    endpoint: env.R2_FILES_ENDPOINT, bucket: env.R2_FILES_BUCKET, accessKeyId: env.R2_FILES_ACCESS_KEY_ID, secretAccessKey: env.R2_FILES_SECRET_ACCESS_KEY,
  });
  const results = await cleanupAbandonedUploads({ store: new PrismaUploadCleanupStore(() => prisma), storage, clock: { now: () => new Date() } });
  for (const r of results) {
    if (r.aborted > 0 || r.failed > 0) console.log(`organização ${r.organizationId.slice(0, 8)}: ${r.aborted} abandonados cancelados, ${r.failed} por cancelar`);
  }
  const aborted = results.reduce((a, r) => a + r.aborted, 0);
  const failed = results.reduce((a, r) => a + r.failed, 0);
  console.log(`${new Date().toISOString()} limpeza: ${aborted} cancelados, ${failed} por cancelar, ${results.length} organizações`);
  await prisma.$disconnect();
  process.exit(failed > 0 ? 1 : 0);
} catch (error) {
  process.stderr.write(`ERRO: ${error instanceof Error ? error.message.split("\n")[0] : "limpeza falhou"}\n`);
  process.exit(2);
}
