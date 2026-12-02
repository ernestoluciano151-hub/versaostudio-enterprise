import "server-only";
import { createHash, randomInt } from "node:crypto";
import type { InviteCodeFactory } from "@/application/client-auth/ports";
import { INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH } from "@/domain/identity/client-access";

/**
 * Códigos de convite do portal (ADR-042 Fase 3): 12 símbolos de um alfabeto de 31, tirados com randomInt (sem
 * enviesamento), ≈ 59 bits. Com o limite de 10 tentativas por hora e IP e a validade de 7 dias, não se adivinham.
 * Na base fica só o SHA-256 em hexadecimal da forma canónica (sem hífenes).
 */
export const inviteCodeFactory: InviteCodeFactory = {
  create() {
    let code = "";
    for (let i = 0; i < INVITE_CODE_LENGTH; i++) code += INVITE_CODE_ALPHABET[randomInt(INVITE_CODE_ALPHABET.length)];
    return { code, hash: inviteCodeFactory.hash(code) };
  },
  hash(normalizedCode: string) {
    return createHash("sha256").update(normalizedCode).digest("hex");
  },
};
