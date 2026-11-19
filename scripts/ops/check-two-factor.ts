// Verificação da rotação do BETTER_AUTH_SECRET (deploy/rotate-auth-secret.sh check): cada 2FA tem de
// decifrar só com a versão actual — segredo TOTP e códigos de recuperação. Não entra em nenhuma
// conta e imprime só contagens. Sai com 1 se algum 2FA estiver partido.
import { createAuth } from "@/infra/auth/auth";
import { checkTwoFactor } from "@/infra/auth/reencrypt-two-factor";
import { db } from "@/infra/db/prisma";

try {
  const report = await checkTwoFactor(createAuth(), db());
  console.log(`2FA: ${report.total} no total, ${report.ok} decifram só com a versão actual, ${report.broken} partidos; ${report.backupCodes} códigos de recuperação por usar.`);
  await db().$disconnect();
  if (report.broken > 0) process.exit(1);
} catch (error) {
  process.stderr.write(`ERRO: ${error instanceof Error ? error.message : "verificação falhou"}\n`);
  process.exit(1);
}
