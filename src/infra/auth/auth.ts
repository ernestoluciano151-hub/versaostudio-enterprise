import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { emailOTP, twoFactor } from "better-auth/plugins";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/domain/identity/password-policy";
import { SESSION_REFRESH_SECONDS, STAFF_SESSION_IDLE_SECONDS } from "@/domain/identity/auth-policies";
import { ACCESS_CODE_TTL_SECONDS, SECOND_FACTOR_CODE_TTL_SECONDS } from "@/domain/identity/client-access";
import { holdSecondFactorCode } from "@/infra/client-auth/code-capture";
import { authSecrets, serverEnv, type ServerEnv } from "@/infra/config/env";
import { db } from "@/infra/db/prisma";
import type { PrismaClient } from "@/generated/prisma/client";
import { hashPassword, verifyPassword } from "@/infra/auth/password-hash";

// Better Auth (ADR-014). A biblioteca trata tokens, cookies, sessões e TOTP; as regras de negócio
// (papéis, organizações, bloqueio, auditoria) ficam no nosso domínio e nos casos de uso.
//
// A API HTTP da biblioteca NÃO é montada (não há /api/auth/[...all]): todos os fluxos passam por
// server actions que chamam `auth.api.*` depois dos limites e do bloqueio (src/application/identity).
// Assim não há endpoints da biblioteca expostos (registo, apagar conta, desligar 2FA, etc.).

/** Bloqueio da conta pelo plugin de 2FA depois de 5 códigos errados seguidos. */
export const TWO_FACTOR_LOCKOUT_SECONDS = 900;

/**
 * Exportado para a rotação (scripts/ops) e para os testes criarem instâncias com outras versões
 * do segredo ou noutra base.
 */
export function createAuth(env: ServerEnv = serverEnv(), client: PrismaClient = db()) {
  const https = env.APP_URL.startsWith("https://");
  const secrets = authSecrets(env);
  return betterAuth({
    appName: "Versão Digital",
    baseURL: env.APP_URL,
    // A primeira versão assina os cookies e cifra os dados novos; as outras só decifram o que já
    // estava cifrado com elas. `secret` (legado) decifra o que foi cifrado antes das versões: a
    // versão mais antiga (secrets-and-owner-bootstrap.md §4.2).
    secrets,
    secret: secrets[secrets.length - 1]!.value,
    trustedOrigins: [env.APP_URL],
    database: prismaAdapter(client, { provider: "postgresql" }),
    telemetry: { enabled: false },
    // Os limites são nossos, no Redis, à frente de cada chamada (ADR-014 §2.5).
    rateLimit: { enabled: false },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true, // as contas nascem de convites ou do primeiro OWNER
      autoSignIn: false,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      password: { hash: hashPassword, verify: verifyPassword },
    },
    session: {
      expiresIn: STAFF_SESSION_IDLE_SECONDS,
      updateAge: SESSION_REFRESH_SECONDS,
      // Sem cache em cookie: cada pedido consulta a base, para a revogação contar já (§2.3).
      cookieCache: { enabled: false },
      additionalFields: {
        activeOrganizationId: { type: "string", required: false, input: false },
      },
    },
    user: {
      additionalFields: {
        phone: { type: "string", required: false, input: false },
        locale: { type: "string", required: false, input: false },
        lastLoginAt: { type: "date", required: false, input: false },
        deletedAt: { type: "date", required: false, input: false },
      },
    },
    verification: { storeIdentifier: "hashed" },
    advanced: {
      // Cookies __Host-: Secure, Path=/, sem Domain (§2.3). O prefixo __Secure- da biblioteca sai.
      useSecureCookies: false,
      cookiePrefix: https ? "__Host-versaostudio" : "versaostudio",
      defaultCookieAttributes: { secure: https, httpOnly: true, sameSite: "lax", path: "/" },
      // O Nginx escreve X-Real-IP; a app não está exposta directamente.
      ipAddress: { ipAddressHeaders: ["x-real-ip"] },
    },
    plugins: [
      twoFactor({
        issuer: "Versao Digital",
        totpOptions: { digits: 6, period: 30 },
        backupCodeOptions: { amount: 10, length: 10 },
        twoFactorCookieMaxAge: 600, // desafio de 10 min entre a senha e o código
        accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: TWO_FACTOR_LOCKOUT_SECONDS },
        // Área do Cliente (ADR-042 Fase 3): segundo passo opcional com um código por e-mail. A equipa continua só
        // com TOTP e códigos de recuperação (as acções do /admin nunca chamam o código por e-mail). O código não é
        // enviado aqui: fica no pedido do portal, que só o envia a uma conta do portal (code-capture.ts).
        otpOptions: { sendOTP: holdSecondFactorCode, period: SECOND_FACTOR_CODE_TTL_SECONDS / 60, storeOTP: "hashed", allowedAttempts: 5 },
      }),
      // Área do Cliente (ADR-042 Fase 3): código de acesso sem senha. Sem registo (disableSignUp), código com hash,
      // 3 tentativas. O código é criado com createVerificationOTP e enviado pelo caso de uso; a função de envio
      // da biblioteca não se usa. A entrada por código não passa pelo 2FA: o caso de uso só a permite a contas do
      // portal sem verificação em dois passos (src/application/client-auth/sign-in.ts).
      emailOTP({
        disableSignUp: true,
        otpLength: 6,
        expiresIn: ACCESS_CODE_TTL_SECONDS,
        storeOTP: "hashed",
        allowedAttempts: 3,
        async sendVerificationOTP() {
          throw new Error("O código de acesso é enviado pelo caso de uso do portal, não pela biblioteca.");
        },
      }),
      nextCookies(), // tem de ser o último
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { auth?: Auth };

export function auth(): Auth {
  globalForAuth.auth ??= createAuth();
  return globalForAuth.auth;
}
