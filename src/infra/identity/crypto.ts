import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { PasswordHasher, TokenFactory } from "@/application/identity/ports";
import type { PrismaClient } from "@/generated/prisma/client";
import { hashPassword, verifyPassword } from "@/infra/auth/password-hash";

/** Tokens de convite: 32 bytes aleatórios; na base só o SHA-256 (ADR-014 §2.8). */
export const tokenFactory: TokenFactory = {
  create() {
    const token = randomBytes(32).toString("base64url");
    return { token, hash: tokenFactory.hash(token) };
  },
  hash(token: string) {
    return createHash("sha256").update(token).digest("base64url");
  },
};

export class Argon2PasswordHasher implements PasswordHasher {
  constructor(private readonly prisma: () => PrismaClient) {}

  hash(password: string): Promise<string> {
    return hashPassword(password);
  }

  verify(hash: string, password: string): Promise<boolean> {
    return verifyPassword({ hash, password });
  }

  async credentialHash(userId: string): Promise<string | null> {
    const account = await this.prisma().account.findFirst({ where: { userId, providerId: "credential" }, select: { password: true } });
    return account?.password ?? null;
  }
}
