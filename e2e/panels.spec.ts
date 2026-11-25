// Painéis da equipa, Fase 3 (ADR-034) no browser: «Início» leva cada membro ao seu painel; um colaborador real
// (convidado pelo titular, com palavra-passe e 2FA activados pelas páginas) só abre o seu e recebe 403 nos outros;
// o titular abre o dele em supervisão, com a faixa «A ver como», e fica no AuditLog. A palavra-passe do colaborador
// é aleatória, gerada aqui, e só existe nesta base descartável.
import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { totp, uid, withDb } from "./support/helpers";

test("cada membro abre o seu painel; o titular supervisiona só de leitura", async ({ page, browser }, info) => {
  // O titular: /admin leva ao Centro de Comando.
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/painel\/titular$/);
  await expect(page.getByText("Centro de Comando").first()).toBeVisible();
  expect((await page.goto("/admin/painel/nao-existe"))?.status()).toBe(404);

  // Convite de um colaborador.
  const email = `${uid("e2epainel")}@exemplo.ao`;
  const name = `Colaborador ${info.project.name}`;
  await page.goto("/admin/equipa");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Criar convite" }).click();
  const invite = new URL(await page.getByLabel("Link de uso único").inputValue());

  // O colaborador, noutro contexto. O estado vazio é explícito: o browser.newContext herda o storageState do
  // projecto, que é a sessão do titular.
  const context = await browser.newContext({ baseURL: info.project.use.baseURL, locale: "pt-AO", timezoneId: "Africa/Luanda", storageState: { cookies: [], origins: [] } });
  const staff = await context.newPage();
  const password = randomBytes(18).toString("base64url");
  await staff.goto(invite.pathname + invite.search);
  await staff.getByLabel("Nome", { exact: true }).fill(name);
  // A dica da palavra-passe está dentro do rótulo (nome acessível mais longo): pelo nome do campo.
  await staff.locator('input[name="password"]').fill(password);
  await staff.locator('input[name="confirm"]').fill(password);
  await staff.getByRole("button", { name: "Aceitar convite" }).click();
  await expect(staff.getByText(/^Convite aceite\./)).toBeVisible();

  await staff.goto("/admin/entrar");
  await staff.getByLabel("E-mail").fill(email);
  await staff.getByLabel("Palavra-passe").fill(password);
  await staff.getByRole("button", { name: "Continuar" }).click();
  await expect(staff).not.toHaveURL(/\/admin\/entrar$/);
  await staff.goto("/admin");
  await expect(staff).toHaveURL(/\/admin\/configurar-mfa$/);
  await staff.getByLabel("Palavra-passe").fill(password);
  await staff.getByRole("button", { name: "Gerar chave" }).click();
  const secret = (await staff.getByLabel("Chave manual").innerText()).replace(/\s+/g, "");
  await staff.getByLabel("Código de 6 dígitos").fill(totp(secret));
  await staff.getByRole("button", { name: "Activar" }).click();

  // O colaborador cai no seu painel; o «Início» do menu aponta para lá.
  await expect(staff).toHaveURL(/\/admin\/painel\/colaborador$/);
  await expect(staff.getByRole("heading", { level: 1 })).toHaveText(`Olá, ${name.split(" ")[0]}`);
  // No tablet e no telemóvel o menu está na gaveta fechada (oculto): o atributo verifica-se pelo seletor.
  await expect(staff.locator("a", { hasText: "Início" }).first()).toHaveAttribute("href", "/admin/painel/colaborador");

  // Qualquer outro painel: 403, com ou sem membro no endereço.
  for (const path of ["/admin/painel/titular", "/admin/painel/admin", "/admin/painel/colaborador?membro=abcdefgh12345678"]) {
    const response = await staff.goto(path);
    expect(response?.status(), path).toBe(403);
    await expect(staff.getByRole("heading", { name: "Não tem acesso a esta página" })).toBeVisible();
  }
  await context.close();

  // O titular abre o painel do colaborador a partir da Equipa: só leitura, com a faixa, e registado.
  const staffId = await withDb(async (db) => (await db.query<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [email])).rows[0]!.id);
  await page.goto("/admin/equipa");
  await page.getByRole("link", { name: `Ver o painel de ${name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/painel/colaborador\\?membro=${staffId}$`));
  await expect(page.getByRole("status").filter({ hasText: `A ver como: ${name}` })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.getByRole("link", { name: "Voltar ao meu painel" })).toHaveAttribute("href", "/admin/painel/titular");
  const audit = await withDb((db) => db.query(`SELECT 1 FROM "AuditLog" WHERE action = 'panel.supervise' AND "entityId" = $1`, [staffId]));
  expect(audit.rowCount).toBe(1);

  // Sem membro, um painel de outro papel mostra a escolha.
  await page.goto("/admin/painel/colaborador");
  await expect(page.getByRole("link", { name: new RegExp(name) })).toHaveAttribute("href", `/admin/painel/colaborador?membro=${staffId}`);
});
