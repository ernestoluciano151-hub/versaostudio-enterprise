import "server-only";
import { z } from "zod";
import { INDEXNOW_KEY_PATTERN } from "@/domain/content/indexnow";
import { parseAuthSecrets, resolveSecretFiles, type AuthSecret } from "@/infra/config/secrets";

// Variáveis do servidor, validadas uma vez no arranque. Uma variável em falta ou mal formada
// pára a aplicação com uma mensagem clara, em vez de falhar mais tarde num pedido qualquer.
// Nada aqui pode começar por NEXT_PUBLIC_ (CLAUDE.md, regra 13).
const fields = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url(),
  DATABASE_URL: z.string().startsWith("postgresql://"),
  REDIS_URL: z.string().startsWith("redis://"),
  // Assina os cookies de sessão e cifra os segredos TOTP e os códigos de recuperação (ADR-014 §2.4).
  // Com versões (uma linha <versão>:<segredo>, a primeira a actual): rodar termina as sessões e os
  // 2FA continuam com a versão anterior até serem recifrados (secrets-and-owner-bootstrap.md §4.2).
  // Em produção vem de BETTER_AUTH_SECRET_FILE (Docker Compose secret), nunca do ambiente.
  BETTER_AUTH_SECRET: z.string().superRefine((value, ctx) => {
    try {
      parseAuthSecrets(value);
    } catch {
      ctx.addIssue({ code: "custom", message: "segredo inválido ou fraco" });
    }
  }),
  // Bucket dos ficheiros (ADR-016, storage-r2-tasks §2.1). Todas ou nenhuma: sem elas a aplicação
  // arranca sem armazenamento; com algumas só, não arranca. Colocadas pelo responsável no servidor.
  R2_FILES_ENDPOINT: z.url().optional(),
  R2_FILES_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/).optional(),
  R2_FILES_ACCESS_KEY_ID: z.string().min(16).max(128).optional(),
  R2_FILES_SECRET_ACCESS_KEY: z.string().min(32).max(256).optional(),
  // Envio de e-mail pelo Resend (ADR-020). As duas ou nenhuma: sem elas a recuperação por e-mail diz
  // que o envio não está configurado. A chave vem só de RESEND_API_KEY_FILE em produção.
  RESEND_API_KEY: z.string().regex(/^re_[A-Za-z0-9_-]{16,200}$/).optional(),
  EMAIL_FROM: z.string().max(200).refine(isSenderAddress, "remetente «Nome <endereço>» ou «endereço»").optional(),
  // Chave IndexNow (ADR-030 §2.1): pública por natureza (publicada em /<chave>.txt), mas fora do código.
  // Colocada por deploy/configure-indexnow.sh set. Sem ela não há ficheiro da chave nem envios.
  INDEXNOW_KEY: z.string().regex(INDEXNOW_KEY_PATTERN).optional(),
  // Pedidos de orçamento do site (SP-3, ADR-032). A organização que recebe os leads: o id, nunca vindo do
  // pedido; a base confirma que existe em cada escrita (app_set_tenant). Sem ela, o formulário manda para o
  // WhatsApp. O endereço que recebe o aviso de cada pedido (opcional; precisa do Resend ligado). Ambos sem
  // segredos, no app.env, colocados por deploy/configure-leads.sh.
  SITE_ORGANIZATION_ID: z.string().regex(/^[a-z0-9-]{20,64}$/).optional(),
  // Segredo do Turnstile (SP-3.10, ADR-032 §2.3): só por TURNSTILE_SECRET_KEY_FILE em produção, colocado por
  // deploy/configure-turnstile.sh. Vazio = o servidor não confirma o widget.
  TURNSTILE_SECRET_KEY: z.string().regex(/^[0-9]x[A-Za-z0-9_-]{16,128}$/).optional(),
  LEADS_NOTIFY_TO: z.string().max(200).regex(/^[^<>\s@]+@[^<>\s@]+\.[a-z]{2,}$/i).optional(),
});

/** «Versão Digital <nao-responder@mail.exemplo.com>» ou só o endereço. Sem quebras de linha. */
function isSenderAddress(value: string): boolean {
  const match = /^(?:([^<>\r\n"]{1,80}) <([^<>\s@]+@[^<>\s@]+\.[a-z]{2,})>|([^<>\s@]+@[^<>\s@]+\.[a-z]{2,}))$/i.exec(value);
  return match !== null;
}

function checkEmail(env: Pick<z.infer<typeof fields>, "RESEND_API_KEY" | "EMAIL_FROM" | "LEADS_NOTIFY_TO">, ctx: z.RefinementCtx): void {
  if ((env.RESEND_API_KEY === undefined) !== (env.EMAIL_FROM === undefined)) {
    ctx.addIssue({ code: "custom", path: ["RESEND_API_KEY+EMAIL_FROM"], message: "RESEND_API_KEY e EMAIL_FROM vão juntas" });
  }
  // Um destinatário sem envio configurado seria um aviso que nunca chega, em silêncio.
  if (env.LEADS_NOTIFY_TO !== undefined && env.RESEND_API_KEY === undefined) {
    ctx.addIssue({ code: "custom", path: ["LEADS_NOTIFY_TO"], message: "LEADS_NOTIFY_TO precisa do envio de e-mail (RESEND_API_KEY e EMAIL_FROM)" });
  }
}

type StorageFields = Pick<z.infer<typeof fields>, "NODE_ENV" | "R2_FILES_ENDPOINT" | "R2_FILES_BUCKET" | "R2_FILES_ACCESS_KEY_ID" | "R2_FILES_SECRET_ACCESS_KEY">;

function checkStorage(env: StorageFields, ctx: z.RefinementCtx): void {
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
}

const schema = fields.superRefine((env, ctx) => {
  checkStorage(env, ctx);
  checkEmail(env, ctx);
});

// Tarefas de armazenamento fora da aplicação (reconciliação diária, ST-4.4): só a base e o R2 dos
// ficheiros. Não recebem o BETTER_AUTH_SECRET nem o Redis (privilégio mínimo).
const storageToolsSchema = fields
  .pick({ NODE_ENV: true, DATABASE_URL: true, R2_FILES_ENDPOINT: true, R2_FILES_BUCKET: true, R2_FILES_ACCESS_KEY_ID: true, R2_FILES_SECRET_ACCESS_KEY: true })
  .superRefine(checkStorage);
export type StorageToolsEnv = z.infer<typeof storageToolsSchema>;

// Verificador de ficheiros (fase 8, ADR-022): a ligação do papel versaostudio_scanner, o R2 dos
// ficheiros (obrigatório: sem ele não há nada a verificar) e o clamd na rede interna.
const scannerSchema = fields
  .pick({ NODE_ENV: true, DATABASE_URL: true })
  .extend({
    R2_FILES_ENDPOINT: z.url(),
    R2_FILES_BUCKET: fields.shape.R2_FILES_BUCKET.unwrap(),
    R2_FILES_ACCESS_KEY_ID: fields.shape.R2_FILES_ACCESS_KEY_ID.unwrap(),
    R2_FILES_SECRET_ACCESS_KEY: fields.shape.R2_FILES_SECRET_ACCESS_KEY.unwrap(),
    CLAMD_HOST: z.string().regex(/^[a-z0-9.-]{1,253}$/i).default("clamav"),
    CLAMD_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  })
  .superRefine((env, ctx) => {
    checkStorage(env, ctx);
    if (!env.DATABASE_URL.startsWith("postgresql://versaostudio_scanner:")) {
      ctx.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "o verificador liga-se com o papel versaostudio_scanner" });
    }
  });
export type ScannerEnv = z.infer<typeof scannerSchema>;

/** Como parseServerEnv, para o verificador de ficheiros. */
export function parseScannerEnv(source: Record<string, string | undefined>, read?: (path: string) => string): ScannerEnv {
  const files = resolveSecretFiles(source, read);
  const parsed = scannerSchema.safeParse(files.env);
  const fieldsWithErrors = [...files.errors, ...(parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join(".")))];
  if (fieldsWithErrors.length > 0 || !parsed.success) {
    throw new Error(`Configuração inválida: ${[...new Set(fieldsWithErrors)].join(", ")}. Ver docs/operations/environment-variables.md.`);
  }
  return parsed.data;
}

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | undefined;

/**
 * Valida um conjunto de variáveis, depois de ler os segredos dos ficheiros X_FILE.
 * A mensagem de erro tem só os nomes, nunca os valores.
 */
export function parseServerEnv(source: Record<string, string | undefined>, read?: (path: string) => string): ServerEnv {
  const files = resolveSecretFiles(source, read);
  const parsed = schema.safeParse(files.env);
  const fields = [...files.errors, ...(parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join(".")))];
  if (fields.length > 0 || !parsed.success) {
    throw new Error(`Configuração do servidor inválida: ${[...new Set(fields)].join(", ")}. Ver docs/operations/environment-variables.md.`);
  }
  return parsed.data;
}

/** Como parseServerEnv, para as tarefas de armazenamento: base e R2, nada mais. */
export function parseStorageToolsEnv(source: Record<string, string | undefined>, read?: (path: string) => string): StorageToolsEnv {
  const files = resolveSecretFiles(source, read);
  const parsed = storageToolsSchema.safeParse(files.env);
  const fieldsWithErrors = [...files.errors, ...(parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join(".")))];
  if (fieldsWithErrors.length > 0 || !parsed.success) {
    throw new Error(`Configuração inválida: ${[...new Set(fieldsWithErrors)].join(", ")}. Ver docs/operations/environment-variables.md.`);
  }
  return parsed.data;
}

// Envio IndexNow depois do deploy (scripts/ops/indexnow-submit.ts): só a chave.
const indexNowSchema = fields.pick({ INDEXNOW_KEY: true });
export type IndexNowEnv = z.infer<typeof indexNowSchema>;

/** Como parseServerEnv, para o envio IndexNow. A mensagem tem só o nome da variável. */
export function parseIndexNowEnv(source: Record<string, string | undefined>): IndexNowEnv {
  const parsed = indexNowSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Configuração inválida: ${[...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))].join(", ")}. Ver docs/operations/environment-variables.md.`);
  }
  return parsed.data;
}

/** As versões do segredo do Better Auth, a actual primeiro. */
export function authSecrets(env: Pick<ServerEnv, "BETTER_AUTH_SECRET">): AuthSecret[] {
  return parseAuthSecrets(env.BETTER_AUTH_SECRET);
}

export function serverEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
