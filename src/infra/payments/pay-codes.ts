// Código do link de pagamento (ADR-046 D7). O código só existe no link dado ao cliente: a base guarda o SHA-256.
// 24 octetos aleatórios dão 192 bits, acima dos 128 que o porto exige, e 32 caracteres em base64url.
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { PayCodeFactory } from "@/application/billing/ports";

const CODE_BYTES = 24;

const sha256 = (code: string): string => createHash("sha256").update(code, "utf8").digest("hex");

export const payCodes: PayCodeFactory = {
  create() {
    const code = randomBytes(CODE_BYTES).toString("base64url");
    return { code, hash: sha256(code) };
  },
  hash: sha256,
};
