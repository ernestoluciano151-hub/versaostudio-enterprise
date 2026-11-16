import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/domain/identity/password-policy";
import { SESSION_REFRESH_SECONDS, STAFF_SESSION_IDLE_SECONDS } from "@/domain/identity/auth-policies";
import { serverEnv } from "@/infra/config/env";
import { db } from "@/infra/db/prisma";
import { hashPassword, verifyPassword } from "@/infra/auth/password-hash";

// Better Auth (ADR-014). A biblioteca trata tokens, cookies, sessões e TOTP; as regras de negócio
// (papéis, organizações, bloqueio, auditoria) ficam no nosso domínio e nos casos de uso.
//
// A API HTTP da biblioteca NÃO é montada (não há /api/auth/[...all]): todos os fluxos passam por
// server actions que chamam `auth.api.*` depois dos limites e do bloqueio (src/application/identity).
// Assim não há endpoints da biblioteca expostos (registo, apagar conta, desligar 2FA, etc.).

function createAuth() {
  const env = serverEnv();
  const https = env.APP_URL.startsWith("https://");
  return betterAuth({
    appName: "Versão Digital",
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.APP_URL],
    database: prismaAdapter(db(), { provider: "postgresql" }),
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
        accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 900 },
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
