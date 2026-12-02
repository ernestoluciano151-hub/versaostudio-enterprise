// Entrada da Área do Cliente no browser (ADR-042 Fase 3): os dois separadores, activar um convite até ao início
// do portal, senha errada, sair, e a separação equipa/cliente (o cliente não abre /admin; a sessão do OWNER não
// abre /cliente). O convite nasce na base descartável como a equipa o geraria: só o hash do código.
import { createHash, randomInt } from "node:crypto";
import { type Page, expect, test } from "@playwright/test";
import { PORTAL_CONTACTS, mailtoHref } from "../src/domain/content/contacts";
import { INVITE_CODE_ALPHABET, formatInviteCode } from "../src/domain/identity/client-access";
import { env, uid, withDb } from "./support/helpers";

const PASSWORD = "cacimbo no miradouro da lua";
const ANONYMOUS = { cookies: [], origins: [] };
const deviceIp = (project: string, offset: number) => `198.51.100.${["desktop", "tablet", "telemovel"].indexOf(project) + offset}`;

/** Uma empresa cliente nova e um convite pendente para ela; devolve o código (formatado) e o e-mail. */
async function seedInvitation(label: string): Promise<{ code: string; email: string; company: string }> {
  const org = env("E2E_ORG_ID");
  let raw = "";
  for (let i = 0; i < 12; i++) raw += INVITE_CODE_ALPHABET[randomInt(INVITE_CODE_ALPHABET.length)];
  const clientId = uid("e2ecli");
  const email = `${uid("cliente")}@exemplo.ao`;
  const company = `Empresa ${label} ${Date.now().toString(36)}`;
  await withDb(async (db) => {
    await db.query(`INSERT INTO "Client" (id, "organizationId", name, email, "updatedAt") VALUES ($1, $2, $3, $4, now())`, [clientId, org, company, email]);
    await db.query(
      `INSERT INTO "ClientInvitation" (id, "organizationId", "clientId", email, "codeHash", "expiresAt", "createdById") VALUES ($1, $2, $3, $4, $5, now() + interval '7 days', $6)`,
      [uid("e2einv"), org, clientId, email, createHash("sha256").update(raw).digest("hex"), env("E2E_OWNER_ID")],
    );
  });
  return { code: formatInviteCode(raw), email, company };
}

async function signOut(page: Page) {
  if ((page.viewportSize()?.width ?? 1366) < 1024) await page.locator("summary[aria-label=Menu]").click();
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/cliente\/entrar\?saida=1$/);
  await expect(page.getByText("Saiu da Área do Cliente.")).toBeVisible();
}

test.describe("entrada do cliente", () => {
  test.use({ storageState: ANONYMOUS });

  test("sem sessão, /cliente leva à entrada; os dois separadores e a ajuda", async ({ page }) => {
    await page.goto("/cliente");
    await expect(page).toHaveURL(/\/cliente\/entrar$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Área do Cliente");
    await expect(page.getByLabel("E-mail")).toBeVisible();
    await expect(page.getByLabel("Palavra-passe", { exact: true })).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Mostrar palavra-passe" }).click();
    await expect(page.getByLabel("Palavra-passe", { exact: true })).toHaveAttribute("type", "text");
    await expect(page.getByLabel(/Lembrar este dispositivo/)).not.toBeChecked();
    await expect(page.getByRole("link", { name: "Esqueci a palavra-passe" })).toHaveAttribute("href", "/cliente/entrar/recuperar");
    await expect(page.getByRole("link", { name: /Receber código de acesso/ })).toHaveAttribute("href", "/cliente/entrar/codigo");
    await expect(page.getByRole("link", { name: /^WhatsApp \+244/ })).toHaveAttribute("href", /^https:\/\/wa\.me\/244939183513/);
    await expect(page.getByRole("link", { name: "Voltar ao site" }).first()).toBeVisible();
    // ADR-044: «Não consegue entrar?» escreve para o suporte, com o assunto escrito.
    await expect(page.getByRole("link", { name: /^Não consegue entrar\?/ }))
      .toHaveAttribute("href", mailtoHref(PORTAL_CONTACTS.access.mailbox, { subject: PORTAL_CONTACTS.access.subject }));

    await page.getByRole("link", { name: "Activar convite" }).click();
    await expect(page).toHaveURL(/separador=convite$/);
    await expect(page.getByLabel("Código de convite")).toBeVisible();

    // Sem deslocação horizontal em nenhum tamanho.
    // Contra a largura do ecrã configurada: num telemóvel emulado, window.innerWidth cresce com o conteúdo largo.
    const width = page.viewportSize()?.width ?? 0;
    expect(await page.evaluate((w) => document.documentElement.scrollWidth <= w && window.innerWidth <= w, width)).toBe(true);
  });

  test("activar um convite, entrar no portal, sair, e voltar a entrar com a senha", async ({ page }, info) => {
    await page.setExtraHTTPHeaders({ "X-Real-IP": deviceIp(info.project.name, 40) });
    const invite = await seedInvitation(info.project.name);

    await page.goto("/cliente/entrar?separador=convite");
    await page.getByLabel("Código de convite").fill("AAAA-BBBB-CCCC");
    await page.getByRole("button", { name: "Validar código" }).click();
    await expect(page.locator("main").getByRole("alert")).toContainText("Este código de convite é inválido, já foi usado ou expirou.");

    // Minúsculas e espaços servem: o código é o mesmo.
    await page.getByLabel("Código de convite").fill(invite.code.toLowerCase().replaceAll("-", " "));
    await page.getByRole("button", { name: "Validar código" }).click();
    await expect(page.getByText("Código validado")).toBeVisible();
    await expect(page.getByText(invite.company)).toBeVisible();
    await expect(page.getByText(invite.email)).toBeVisible();

    await page.getByLabel("O seu nome").fill("Rosa Exemplo");
    await page.getByLabel("Crie a sua palavra-passe", { exact: true }).fill(PASSWORD);
    await expect(page.getByText(/Força:/)).toContainText(/Boa|Forte/);
    await page.getByLabel(/Li e aceito os/).check();
    await page.getByRole("button", { name: "Activar e entrar" }).click();

    await expect(page).toHaveURL(/\/cliente$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Rosa");
    await expect(page.getByRole("main").getByText(invite.company)).toBeVisible();

    // O cliente não entra na equipa.
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/sem-acesso$/);

    await page.goto("/cliente");
    await signOut(page);

    // Senha errada: mensagem genérica; a certa entra.
    await page.getByLabel("E-mail").fill(invite.email);
    await page.getByLabel("Palavra-passe", { exact: true }).fill("não é esta a senha certa");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.getByText(/^Credenciais inválidas/)).toBeVisible();
    await page.getByLabel("Palavra-passe", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page).toHaveURL(/\/cliente$/);

    // O mesmo convite não serve outra vez.
    await page.context().clearCookies();
    await page.goto("/cliente/entrar?separador=convite");
    await page.getByLabel("Código de convite").fill(invite.code);
    await page.getByRole("button", { name: "Validar código" }).click();
    await expect(page.locator("main").getByRole("alert")).toContainText("Este código de convite é inválido, já foi usado ou expirou.");
    await expect(page.getByText("Código validado")).toHaveCount(0);
  });
});

test("a sessão da equipa (OWNER) não abre a Área do Cliente", async ({ page }) => {
  await page.goto("/cliente");
  await expect(page).toHaveURL(/\/cliente\/entrar\?aviso=sem-acesso$/);
  await expect(page.getByText("Esta sessão não dá acesso à Área do Cliente.", { exact: false })).toBeVisible();
});
