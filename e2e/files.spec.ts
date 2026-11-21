// Ficheiros no browser, com sessão (fase 9, D1): enviar e esperar pela verificação (clamd real), nova
// versão, mover, eliminar e restaurar; e um ZIP64 que o antivírus não abre → «Não analisado» e
// confirmar a partilha. Corre em desktop, tablet e telemóvel; cada um com os seus ficheiros.
import { expect, test } from "@playwright/test";
import { env, openFile, png, upload, waitForScan } from "./support/helpers";
import { zip64 } from "../tests/zip-builders";

test("enviar, verificar, nova versão, mover, eliminar e restaurar", async ({ page }, info) => {
  const name = `foto-${info.project.name}-${Date.now()}.png`;
  await page.goto("/admin/ficheiros/enviar");
  await page.getByLabel("Projecto").selectOption(env("E2E_PROJECT_ID"));
  await upload(page, { name, mimeType: "image/png", buffer: png() });

  await openFile(page, name);
  await waitForScan(page, "Verificado");

  // Nova versão: a mesma página de envio, com ?versao=…; a anterior fica no histórico.
  await page.getByRole("link", { name: "Enviar nova versão" }).click();
  await expect(page.getByRole("heading", { name: "Nova versão" })).toBeVisible();
  await upload(page, { name, mimeType: "image/png", buffer: png(8192) });
  await openFile(page, name);
  await expect(page.getByRole("heading", { name: "Versões" })).toBeVisible();
  await expect(page.locator("section", { has: page.getByRole("heading", { name: "Versões" }) }).locator("li")).toHaveCount(2);
  await waitForScan(page, "Verificado");

  // Mover para o outro projecto do mesmo cliente.
  await page.getByLabel(/Mover para outro projecto/).selectOption(env("E2E_OTHER_PROJECT_ID"));
  await page.getByRole("button", { name: "Mover" }).click();
  await expect(page.getByText("Ficheiro movido, com todas as versões.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("E2E-2", { exact: false }).first()).toBeVisible();

  // Eliminar e restaurar.
  await page.getByRole("button", { name: "Eliminar esta versão" }).click();
  await expect(page.getByText("Ficheiro eliminado. Pode restaurá-lo durante 30 dias.")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Restaurar" }).click();
  await expect(page.getByText("Ficheiro restaurado.")).toBeVisible();
});

test("um ZIP64 fica «Não analisado» e a partilha com o cliente pede confirmação", async ({ page }, info) => {
  const name = `arquivo-${info.project.name}-${Date.now()}.zip`;
  await page.goto("/admin/ficheiros/enviar");
  await page.getByLabel("Projecto").selectOption(env("E2E_PROJECT_ID"));
  await upload(page, { name, mimeType: "application/zip", buffer: zip64([{ name: "leia-me.txt", data: Buffer.from("conteúdo de teste") }]) });

  await openFile(page, name);
  await waitForScan(page, "Não analisado: arquivo que o antivírus não abre por inteiro");
  const share = page.locator("section", { has: page.getByRole("heading", { name: "Disponibilizar ao cliente" }) });
  // Sem a caixa marcada, o browser não envia (required); o caso de uso também recusa.
  await share.getByRole("button", { name: "Confirmar a partilha" }).click();
  await expect(page.getByText("Partilha com o cliente confirmada.")).toHaveCount(0);
  await share.getByRole("checkbox").check();
  await share.getByRole("button", { name: "Confirmar a partilha" }).click();
  await expect(page.getByText("Partilha com o cliente confirmada. Fica registada no livro de auditoria.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("A partilha com o cliente foi confirmada.", { exact: false })).toBeVisible();
});
