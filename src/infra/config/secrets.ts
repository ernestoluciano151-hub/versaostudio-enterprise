import { readFileSync } from "node:fs";

// Segredos do servidor (docs/security/secrets-and-owner-bootstrap.md §4.1). Em produção chegam
// só por ficheiro: X_FILE aponta para /run/secrets/…, montado pelo Docker Compose apenas no
// contentor que precisa dele. Assim o valor não fica no ambiente do contentor (docker inspect).
// As mensagens de erro têm só nomes, nunca valores.

/** Segredos que podem chegar por ficheiro (X_FILE). Em produção, só por ficheiro. */
export const FILE_SECRETS = [
  "BETTER_AUTH_SECRET", "DATABASE_URL", "R2_FILES_SECRET_ACCESS_KEY", "RESEND_API_KEY", "TURNSTILE_SECRET_KEY",
  // Pagamentos por referência (ADR-046 §3): os quatro valores da AppyPay, postos por deploy/configure-payments.sh.
  "APPYPAY_CLIENT_ID", "APPYPAY_CLIENT_SECRET", "APPYPAY_REFERENCE_KEY", "APPYPAY_WEBHOOK_SECRET",
] as const;

/**
 * O Better Auth lê estas variáveis directamente do ambiente e, se existissem, passariam por cima
 * da configuração validada aqui. Nunca podem estar definidas.
 */
export const FORBIDDEN_ENV = ["BETTER_AUTH_SECRETS", "AUTH_SECRET"] as const;

type Source = Record<string, string | undefined>;
type Reader = (path: string) => string;

/** Lê os X_FILE e devolve o ambiente com os valores, mais os nomes com problemas. */
export function resolveSecretFiles(source: Source, read: Reader = (path) => readFileSync(path, "utf8")): { env: Source; errors: string[] } {
  const env: Source = { ...source };
  const errors: string[] = [];
  const production = source.NODE_ENV === "production";

  for (const name of FORBIDDEN_ENV) {
    if (source[name] !== undefined) errors.push(name);
  }

  for (const name of FILE_SECRETS) {
    const fileVar = `${name}_FILE`;
    const path = source[fileVar];
    delete env[fileVar];
    if (path === undefined || path === "") {
      // Directamente no ambiente: só fora de produção (desenvolvimento e testes).
      if (production && source[name] !== undefined) errors.push(`${name} (em produção só por ${fileVar})`);
      continue;
    }
    if (source[name] !== undefined) {
      errors.push(`${name} (definido também em ${fileVar})`);
      continue;
    }
    try {
      const value = read(path).replace(/\s+$/, "");
      env[name] = value === "" ? undefined : value;
    } catch {
      errors.push(fileVar);
    }
  }
  return { env, errors };
}

export type AuthSecret = { version: number; value: string };

const PLACEHOLDERS = /changeme|change-me|placeholder|your[-_]?secret|better-auth-secret|example/i;

/** Bits de entropia, à maneira do Better Auth: comprimento × log2(caracteres distintos). */
function entropyBits(value: string): number {
  const unique = new Set(value).size;
  return unique === 0 ? 0 : value.length * Math.log2(unique);
}

/** Porque é que um segredo não serve, ou null. Sem valores na resposta. */
export function secretProblem(value: string): "short" | "placeholder" | "low_entropy" | null {
  if (value.length < 32) return "short";
  if (PLACEHOLDERS.test(value)) return "placeholder";
  if (entropyBits(value) < 120) return "low_entropy";
  return null;
}

/**
 * O BETTER_AUTH_SECRET: uma linha `<versão>:<segredo>` por versão, a primeira a actual (o
 * ficheiro de produção), ou um só segredo sem versão (desenvolvimento e testes, versão 1).
 * Lança um erro só com o motivo.
 */
export function parseAuthSecrets(raw: string): AuthSecret[] {
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
  if (lines.length === 0) throw new Error("vazio");
  const versioned = lines.map((line) => /^(\d{1,6}):(.+)$/.exec(line));
  let secrets: AuthSecret[];
  if (versioned.every((m) => m !== null)) {
    secrets = versioned.map((m) => ({ version: Number(m![1]), value: m![2]!.trim() }));
  } else if (lines.length === 1 && versioned[0] === null) {
    secrets = [{ version: 1, value: lines[0]! }];
  } else {
    throw new Error("formato: uma linha <versão>:<segredo> por versão");
  }
  const seen = new Set<number>();
  for (const secret of secrets) {
    if (seen.has(secret.version)) throw new Error(`versão ${secret.version} repetida`);
    seen.add(secret.version);
    const problem = secretProblem(secret.value);
    if (problem) throw new Error(`versão ${secret.version}: ${problem}`);
  }
  return secrets;
}
