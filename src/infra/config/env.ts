import "server-only";
import { z } from "zod";

// Variáveis do servidor, validadas uma vez no arranque. Uma variável em falta ou mal formada
// pára a aplicação com uma mensagem clara, em vez de falhar mais tarde num pedido qualquer.
// Nada aqui pode começar por NEXT_PUBLIC_ (CLAUDE.md, regra 13).
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url(),
  DATABASE_URL: z.string().startsWith("postgresql://"),
  REDIS_URL: z.string().startsWith("redis://"),
  // Assina os cookies de sessão e cifra os segredos TOTP e os códigos de recuperação (ADR-014 §2.4).
  // Perdê-la invalida todos os 2FA: guarda-se como a chave das cópias (P-7).
  BETTER_AUTH_SECRET: z.string().min(32),
});

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | undefined;

export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Configuração do servidor inválida: ${fields}. Ver docs/operations/environment-variables.md.`);
  }
  cached = parsed.data;
  return cached;
}
