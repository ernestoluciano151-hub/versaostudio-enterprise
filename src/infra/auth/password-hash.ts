import "server-only";
import { hash, verify } from "@node-rs/argon2";

// argon2id com os parâmetros OWASP de docs/security/authentication.md §2 (ADR-014 §2.2).
// `algorithm: 2` é Algorithm.Argon2id (enum const da biblioteca, que o isolatedModules não deixa importar).
const OPTIONS = { algorithm: 2, memoryCost: 19 * 1024, timeCost: 2, parallelism: 1, outputLen: 32 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword({ hash: stored, password }: { hash: string; password: string }): Promise<boolean> {
  // Um hash noutro formato (ex.: scrypt por omissão da biblioteca) nunca é aceite: falha fechada.
  if (!stored.startsWith("$argon2id$")) return false;
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}
