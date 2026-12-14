// Apoio dos testes no browser (fase 9, D1). Tudo contra a pilha local e descartável do global-setup.
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { type Browser, type BrowserContext, type Page, type TestInfo, expect } from "@playwright/test";
import { Redis } from "ioredis";
import pg from "pg";

export const OWNER_STATE = ".playwright/owner.json";
export const TOTP_SECRET_FILE = ".playwright/owner-totp";

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} em falta: os testes no browser correm com o global-setup`);
  return value;
}

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of input.replace(/[\s=]+/g, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}

/** Código TOTP (RFC 6238, SHA-1, 30 s, 6 dígitos) da chave manual que a página mostra. */
export function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0xf;
  return ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

export const ownerSecret = () => readFileSync(TOTP_SECRET_FILE, "utf8").trim();

/** O dono do esquema da base descartável: para os dados que ainda não têm interface (entregáveis). */
export async function withDb<T>(fn: (db: pg.Client) => Promise<T>): Promise<T> {
  const url = env("E2E_OWNER_DB_URL");
  if (!/@127\.0\.0\.1:\d+\//.test(url)) throw new Error("a base dos testes no browser tem de ser local");
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

/**
 * Zera o contador de usos de links de uso único por IP (10 por hora, `LIMITS.tokenUsePerIp`) no Redis descartável.
 * Todos os browsers dos testes saem do mesmo 127.0.0.1, e os painéis convidam mais de 10 membros por execução. O
 * limite não muda; os testes dele estão nos unitários e no `test:db`.
 */
export async function resetTokenUseLimit(): Promise<void> {
  await resetLimit("vs:auth:rl:token:ip:*");
}

/**
 * Zera o contador de entradas por IP (10 por minuto, `LIMITS.signInPerIp`) no Redis descartável. O teste de um
 * utilizador de cada papel põe nove membros a entrar seguidos, do mesmo 127.0.0.1. O limite não muda.
 */
export async function resetSignInLimit(): Promise<void> {
  await resetLimit("vs:auth:rl:signin:ip:*");
}

/**
 * Zera o contador de códigos 2FA por IP (3 em 10 segundos, `LIMITS.secondFactorPerIp`) no Redis descartável.
 * Cada membro novo gasta dois (gerar a chave e activar). Numa máquina rápida, dois membros seguidos passam o
 * limite, a activação é recusada e o membro fica em «Verificação em dois passos» (visto a 01/12). O limite não muda.
 */
export async function resetSecondFactorLimit(): Promise<void> {
  await resetLimit("vs:auth:rl:2fa:ip:*");
}

async function resetLimit(pattern: string): Promise<void> {
  const url = env("E2E_REDIS_URL");
  if (!/^redis:\/\/127\.0\.0\.1:\d+$/.test(url)) throw new Error("o Redis dos testes no browser tem de ser local");
  const redis = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: true });
  await redis.connect();
  try {
    const keys = await redis.keys(pattern);
    if (keys.length) await redis.del(...keys);
  } finally {
    redis.disconnect();
  }
}

export const uid = (prefix: string) => `${prefix}${randomBytes(8).toString("hex")}`;

/** PNG pequeno e válido nos primeiros bytes (a verificação de tipo lê a assinatura). */
export function png(bytes = 4096): Buffer {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(bytes)]);
}

/** Envia pela página «Enviar ficheiros» (ou «Nova versão») e espera pelo «Concluído». */
export async function upload(page: Page, file: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  await page.locator('input[type="file"]').setInputFiles(file);
  const row = page.locator("li", { hasText: file.name });
  await expect(row.getByText("Concluído")).toBeVisible({ timeout: 90_000 });
}

/** Abre um ficheiro pela biblioteca, pelo nome. */
export async function openFile(page: Page, name: string): Promise<void> {
  await page.goto("/admin/ficheiros");
  await page.getByRole("link", { name }).first().click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

/** Recarrega até a etiqueta da verificação aparecer (o verificador corre a cada 5 s). */
export async function waitForScan(page: Page, label: string): Promise<void> {
  await expect(async () => {
    await page.reload();
    // Só o campo «Verificação» dos detalhes: é dele que dependem os botões. O histórico pode já dizer
    // «Verificado: sem ameaças» numa página desenhada a meio da verificação, com os detalhes ainda «Em
    // verificação» e sem «Descarregar» (falhou assim no CI a 23/11, em `ece220a`, uma vez em três). A
    // etiqueta vem com mais texto («Verificado · data»): basta contê-la.
    const field = page.locator("xpath=//dt[normalize-space()='Verificação']/following-sibling::dd[1]");
    await expect(field).toContainText(label, { timeout: 2_000 });
  }).toPass({ timeout: 90_000, intervals: [2_000] });
}

/**
 * Convida (pela página «Equipa» do titular) um membro com este papel e põe-no a entrar com palavra-passe e 2FA
 * reais, noutro contexto do browser. Igual ao `joinTeam` de panels.spec.ts, que fica como está.
 */
export async function joinTeamAs(page: Page, browser: Browser, info: TestInfo, role: string, name: string): Promise<{ context: BrowserContext; member: Page; userId: string }> {
  const email = `${uid(`e2e${role.toLowerCase()}`)}@exemplo.ao`;
  await page.goto("/admin/equipa");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.locator("form").filter({ has: page.getByRole("button", { name: "Criar convite" }) }).locator('select[name="role"]').selectOption(role);
  await page.getByRole("button", { name: "Criar convite" }).click();
  const invite = new URL(await page.getByLabel("Link de uso único").inputValue());
  const context = await browser.newContext({ baseURL: info.project.use.baseURL, locale: "pt-AO", timezoneId: "Africa/Luanda", storageState: { cookies: [], origins: [] } });
  const member = await context.newPage();
  const password = randomBytes(18).toString("base64url");
  await resetTokenUseLimit();
  await resetSignInLimit();
  await member.goto(invite.pathname + invite.search);
  await member.getByLabel("Nome", { exact: true }).fill(name);
  await member.locator('input[name="password"]').fill(password);
  await member.locator('input[name="confirm"]').fill(password);
  await member.getByRole("button", { name: "Aceitar convite" }).click();
  await expect(member.getByText(/^Convite aceite\./)).toBeVisible();
  await member.goto("/admin/entrar");
  await member.getByLabel("E-mail").fill(email);
  await member.getByLabel("Palavra-passe").fill(password);
  await member.getByRole("button", { name: "Continuar" }).click();
  await expect(member).not.toHaveURL(/\/admin\/entrar$/);
  await member.goto("/admin");
  await expect(member).toHaveURL(/\/admin\/configurar-mfa$/);
  // Gerar e activar gastam dois dos 3 códigos em 10 s por IP; logo depois da sessão do titular (auth.setup), o CI
  // passava o limite e o membro ficava aqui («Demasiados pedidos seguidos», PR n.º 43). O limite não muda.
  await resetSecondFactorLimit();
  await member.getByLabel("Palavra-passe").fill(password);
  await member.getByRole("button", { name: "Gerar chave" }).click();
  const secret = (await member.getByLabel("Chave manual").innerText()).replace(/\s+/g, "");
  await member.getByLabel("Código de 6 dígitos").fill(totp(secret));
  await member.getByRole("button", { name: "Activar" }).click();
  await expect(member).not.toHaveURL(/\/admin\/configurar-mfa$/);
  const userId = await withDb(async (db) => (await db.query<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [email])).rows[0]!.id);
  return { context, member, userId };
}
