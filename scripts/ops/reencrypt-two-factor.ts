// Passo 3 da rotação do BETTER_AUTH_SECRET (docs/security/secrets-and-owner-bootstrap.md §4.2):
// depois de a versão nova estar em primeiro lugar no ficheiro e a app recriada, recifra os
// segredos TOTP e os códigos de recuperação com ela. Corre pelo deploy/rotate-auth-secret.sh,
// com os mesmos segredos da app. Imprime só contagens.
import { createAuth } from "@/infra/auth/auth";
import { reencryptTwoFactor } from "@/infra/auth/reencrypt-two-factor";
import { db } from "@/infra/db/prisma";

try {
  const report = await reencryptTwoFactor(createAuth(), db());
  console.log(`2FA: ${report.total} no total, ${report.reencrypted} recifrados, ${report.alreadyCurrent} já na versão actual.`);
  await db().$disconnect();
} catch (error) {
  process.stderr.write(`ERRO: ${error instanceof Error ? error.message : "recifra falhou"}\n`);
  process.exit(1);
}
