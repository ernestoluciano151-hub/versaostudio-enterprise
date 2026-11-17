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
  // Bucket dos ficheiros (ADR-016, storage-r2-tasks §2.1). Todas ou nenhuma: sem elas a aplicação
  // arranca sem armazenamento; com algumas só, não arranca. Colocadas pelo responsável no servidor.
  R2_FILES_ENDPOINT: z.url().optional(),
  R2_FILES_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/).optional(),
  R2_FILES_ACCESS_KEY_ID: z.string().min(16).max(128).optional(),
  R2_FILES_SECRET_ACCESS_KEY: z.string().min(32).max(256).optional(),
}).superRefine((env, ctx) => {
  const storage = [env.R2_FILES_ENDPOINT, env.R2_FILES_BUCKET, env.R2_FILES_ACCESS_KEY_ID, env.R2_FILES_SECRET_ACCESS_KEY];
  const set = storage.filter((value) => value !== undefined).length;
  if (set !== 0 && set !== storage.length) {
    ctx.addIssue({ code: "custom", path: ["R2_FILES_*"], message: "as 4 variáveis R2_FILES_* vão juntas" });
  }
  // Só a origem (esquema, anfitrião, porta). Um caminho como /versaostudio-app (o que o painel do
  // Cloudflare mostra no «S3 API») duplicaria o bucket em todos os pedidos.
  if (env.R2_FILES_ENDPOINT) {
    const url = new URL(env.R2_FILES_ENDPOINT);
    if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash || url.username || url.password) {
      ctx.addIssue({ code: "custom", path: ["R2_FILES_ENDPOINT"], message: "só a origem, sem caminho nem bucket" });
    }
  }
  // Em produção só HTTPS; http só para o S3 local dos testes e do desenvolvimento.
  if (env.R2_FILES_ENDPOINT && !env.R2_FILES_ENDPOINT.startsWith("https://")) {
    const local = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(env.R2_FILES_ENDPOINT);
    if (env.NODE_ENV === "production" || !local) ctx.addIssue({ code: "custom", path: ["R2_FILES_ENDPOINT"], message: "tem de ser https://" });
  }
});

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | undefined;

/** Valida um conjunto de variáveis. A mensagem de erro tem só os nomes, nunca os valores. */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))].join(", ");
    throw new Error(`Configuração do servidor inválida: ${fields}. Ver docs/operations/environment-variables.md.`);
  }
  return parsed.data;
}

export function serverEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
