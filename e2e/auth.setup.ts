// Entrar com TOTP (fase 9, D1): o OWNER criado pelo bootstrap entra com a palavra-passe, é levado a
// configurar o 2FA, activa-o com a chave que a página mostra, sai, e volta a entrar com o código.
// A sessão fica em .playwright/ (fora do git) para os testes seguintes; a chave TOTP também, só
// durante a execução, numa base que o global-setup apaga no fim.
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test as setup } from "@playwright/test";
import { OWNER_STATE, TOTP_SECRET_FILE, env, totp } from "./support/helpers";

setup("entrar, activar o TOTP e voltar a entrar com o código", async ({ page }) => {
  const email = env("E2E_OWNER_EMAIL");
  const password = env("E2E_OWNER_PASSWORD");

  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/entrar$/);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Palavra-passe").fill(password);
  await page.getByRole("button", { name: "Continuar" }).click();

  // Sem 2FA, o painel não abre: a página de configuração pede a palavra-passe outra vez.
  await expect(page).not.toHaveURL(/\/admin\/entrar$/);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/configurar-mfa$/);
  await page.getByLabel("Palavra-passe").fill(password);
  await page.getByRole("button", { name: "Gerar chave" }).click();
  const secret = (await page.getByLabel("Chave manual").innerText()).replace(/\s+/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  await expect(page.getByText("Códigos de recuperação (uso único)")).toBeVisible();
  const activatedWindow = Math.floor(Date.now() / 30_000);
  await page.getByLabel("Código de 6 dígitos").fill(totp(secret));
  await page.getByRole("button", { name: "Activar" }).click();
  // «Início» leva cada membro ao painel do seu papel (ADR-034, Fase 3).
  await expect(page).toHaveURL(/\/admin\/painel\/titular$/);

  // Uma sessão nova pede o código.
  await page.context().clearCookies();
  await page.goto("/admin/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Palavra-passe").fill(password);
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page).toHaveURL(/\/admin\/entrar\/verificar$/);
  // Um código de outra janela de 30 s é recusado; o actual entra.
  await page.getByLabel("Código").fill(totp(secret, Date.now() - 10 * 60_000));
  await page.getByRole("button", { name: "Verificar" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  // O React limpa o formulário quando a action termina, às vezes depois de a mensagem aparecer. Escrever
  // antes disso perde o código e o clique cai na validação do browser (falhou assim a 23/11, com o Next
  // 16.4.6, uma vez em duas): esperar pelo campo vazio.
  await expect(page.getByLabel("Código")).toHaveValue("");
  // O código da activação não se repete: espera pela janela seguinte.
  while (Math.floor(Date.now() / 30_000) === activatedWindow) await page.waitForTimeout(1_000);
  await page.getByLabel("Código").fill(totp(secret));
  await page.getByRole("button", { name: "Verificar" }).click();
  // «Início» leva cada membro ao painel do seu papel (ADR-034, Fase 3).
  await expect(page).toHaveURL(/\/admin\/painel\/titular$/);

  mkdirSync(".playwright", { recursive: true });
  writeFileSync(TOTP_SECRET_FILE, secret, { mode: 0o600 });
  await page.context().storageState({ path: OWNER_STATE });
});
