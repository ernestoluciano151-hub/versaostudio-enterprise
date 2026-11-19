import "server-only";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import type { Auth } from "@/infra/auth/auth";
import type { PrismaClient } from "@/generated/prisma/client";

// Rotação do BETTER_AUTH_SECRET (docs/security/secrets-and-owner-bootstrap.md §4.2). Depois de
// pôr a versão nova em primeiro lugar, os segredos TOTP e os códigos de recuperação continuam
// cifrados com a anterior: este passo decifra-os com as versões que a instância conhece e
// volta a cifrá-los com a actual. Só então a versão anterior pode sair do ficheiro.
// Usa a configuração de chaves do próprio Better Auth ($context.secretConfig), a mesma que o
// plugin twoFactor usa para cifrar e decifrar.

export type ReencryptReport = { total: number; reencrypted: number; alreadyCurrent: number };

export async function reencryptTwoFactor(auth: Auth, db: PrismaClient): Promise<ReencryptReport> {
  const context = await auth.$context;
  const key = context.secretConfig;
  if (typeof key === "string") throw new Error("o Better Auth não está configurado com versões");
  const prefix = `$ba$${key.currentVersion}$`;

  const rows = await db.twoFactor.findMany({ select: { id: true, secret: true, backupCodes: true } });
  let reencrypted = 0;
  for (const row of rows) {
    if (row.secret.startsWith(prefix) && row.backupCodes.startsWith(prefix)) continue;
    const secret = await symmetricEncrypt({ key, data: await symmetricDecrypt({ key, data: row.secret }) });
    const backupCodes = await symmetricEncrypt({ key, data: await symmetricDecrypt({ key, data: row.backupCodes }) });
    // Só actualiza se a linha não mudou entretanto (um login pode gastar um código de recuperação).
    const updated = await db.twoFactor.updateMany({
      where: { id: row.id, secret: row.secret, backupCodes: row.backupCodes },
      data: { secret, backupCodes },
    });
    if (updated.count !== 1) throw new Error("um 2FA mudou durante a recifra: correr outra vez");
    reencrypted += 1;
  }
  return { total: rows.length, reencrypted, alreadyCurrent: rows.length - reencrypted };
}

export type CheckReport = { total: number; ok: number; broken: number; backupCodes: number };

/**
 * Prova, sem entrar em contas, que cada 2FA decifra só com a versão actual do segredo: o segredo
 * TOTP (o texto que a aplicação autenticadora guardou) e a lista de códigos de recuperação.
 * Devolve só contagens. Uma linha que não decifre, ou cujo conteúdo não tenha a forma esperada,
 * conta como partida: o TOTP e os códigos desse membro deixariam de funcionar.
 */
export async function checkTwoFactor(auth: Auth, db: PrismaClient): Promise<CheckReport> {
  const context = await auth.$context;
  const config = context.secretConfig;
  if (typeof config === "string") throw new Error("o Better Auth não está configurado com versões");
  const current = config.keys.get(config.currentVersion);
  if (!current) throw new Error("a versão actual não está nas chaves");
  // Só a versão actual, sem a legada: o que a app conseguirá decifrar depois do retire.
  const key = { currentVersion: config.currentVersion, keys: new Map([[config.currentVersion, current]]) };

  const rows = await db.twoFactor.findMany({ select: { secret: true, backupCodes: true } });
  let ok = 0;
  let backupCodes = 0;
  for (const row of rows) {
    try {
      const secret = await symmetricDecrypt({ key, data: row.secret });
      const codes: unknown = JSON.parse(await symmetricDecrypt({ key, data: row.backupCodes }));
      if (secret.length < 16 || !Array.isArray(codes) || !codes.every((c) => typeof c === "string" && c.length > 0)) continue;
      ok += 1;
      backupCodes += codes.length;
    } catch {
      // não decifra com a versão actual
    }
  }
  return { total: rows.length, ok, broken: rows.length - ok, backupCodes };
}
