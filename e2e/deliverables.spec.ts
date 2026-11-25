// Entregáveis no browser, com sessão (fase 9, D1; ADR-027 e ADR-028). Ainda não há interface para
// criar e publicar entregáveis (fase do portal): o teste cria-os na base descartável, como o test:db,
// e faz o resto pela página.
import { expect, test } from "@playwright/test";
import { env, openFile, png, uid, upload, waitForScan, withDb } from "./support/helpers";

const luandaDay = (at: Date) => new Date(at.getTime() + 3_600_000).toISOString().slice(0, 10);

async function deliverable(o: { title: string; isProtected: boolean; fileId?: string }): Promise<string> {
  const id = uid("e2edlv");
  await withDb(async (db) => {
    await db.query(
      `INSERT INTO "Deliverable" (id, "organizationId", "projectId", title, status, "isProtected", "publishedAt", "updatedAt")
       VALUES ($1, $2, $3, $4, 'PUBLISHED', $5, now(), now())`,
      [id, env("E2E_ORG_ID"), env("E2E_PROJECT_ID"), o.title, o.isProtected],
    );
    if (o.fileId) await db.query(`UPDATE "FileObject" SET "deliverableId" = $1 WHERE id = $2`, [id, o.fileId]);
  });
  return id;
}

test("retirar do cliente, data de retenção, retenção vencida e eliminar", async ({ page }, info) => {
  const fileName = `master-${info.project.name}-${Date.now()}.png`;
  await page.goto("/admin/ficheiros/enviar");
  await page.getByLabel("Projecto").selectOption(env("E2E_PROJECT_ID"));
  await upload(page, { name: fileName, mimeType: "image/png", buffer: png() });
  await openFile(page, fileName);
  await waitForScan(page, "Verificado");
  const fileId = decodeURIComponent(new URL(page.url()).pathname.split("/").pop() ?? "");
  const title = `[TESTE] Masters ${info.project.name} ${Date.now()}`;
  await deliverable({ title, isProtected: false, fileId });

  // A página do ficheiro liga ao entregável.
  await page.reload();
  await page.getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText("Disponível ao cliente.")).toBeVisible();
  // Com o cliente: não se tiram ficheiros.
  await expect(page.getByRole("button", { name: "Tirar do entregável" })).toHaveCount(0);

  // Retirar do cliente: pede a caixa marcada.
  const withdraw = page.locator("section", { has: page.getByRole("heading", { name: "Retirar do cliente" }) });
  await withdraw.getByRole("checkbox").check();
  await withdraw.getByRole("button", { name: "Retirar do cliente" }).click();
  await expect(page.getByText(/^Retirado do cliente\. Deixa de o ver/)).toBeVisible();
  await page.reload();
  await expect(page.getByText("O cliente não o vê. Foi retirado do cliente.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tirar do entregável" })).toBeVisible();

  // Data de retenção: hoje é recusado; daqui a 30 dias fica.
  const retention = page.locator("section", { has: page.getByRole("heading", { name: "Retenção" }) });
  // Hoje: o calendário do browser recusa (min = amanhã) e nada chega ao servidor…
  const day = retention.getByLabel("Data de retenção");
  await day.fill(luandaDay(new Date()));
  await retention.getByRole("button", { name: "Guardar a data" }).click();
  expect(await day.evaluate((el) => (el as HTMLInputElement).validity.rangeUnderflow)).toBe(true);
  // …e um browser que ignore o min recebe a recusa do caso de uso.
  await day.evaluate((el) => el.removeAttribute("min"));
  await retention.getByRole("button", { name: "Guardar a data" }).click();
  await expect(retention.getByText("A data de retenção tem de ser depois de hoje.")).toBeVisible();
  await retention.getByLabel("Data de retenção").fill(luandaDay(new Date(Date.now() + 30 * 86_400_000)));
  await retention.getByRole("button", { name: "Guardar a data" }).click();
  await expect(retention.getByText(/^Data de retenção: /)).toBeVisible();

  // Chegada a data (simulada na base): aviso na página e no filtro da lista; nada se elimina.
  const id = decodeURIComponent(new URL(page.url()).pathname.split("/").pop() ?? "");
  await withDb((db) => db.query(`UPDATE "Deliverable" SET "purgeAt" = now() - interval '1 day' WHERE id = $1`, [id]));
  await page.reload();
  await expect(page.getByText(/^A data de retenção passou/)).toBeVisible();
  await page.goto("/admin/entregaveis?retencao=vencida");
  await expect(page.getByRole("link", { name: new RegExp(title.replace(/[[\]]/g, "\\$&")) })).toBeVisible();
  await expect(page.getByText(/^Retenção vencida a /).first()).toBeVisible();

  // Eliminar: o título escrito tem de ser igual.
  await page.goto(`/admin/entregaveis/${encodeURIComponent(id)}`);
  const remove = page.locator("section", { has: page.getByRole("heading", { name: "Eliminar" }) });
  await remove.getByLabel(/^Para confirmar, escreva o título/).fill("outro título");
  await remove.getByLabel("Porque se elimina").selectOption("TEST");
  await remove.getByRole("button", { name: "Eliminar o entregável" }).click();
  await expect(remove.getByText("O título escrito não é igual ao do entregável. Nada foi eliminado.")).toBeVisible();
  await remove.getByLabel(/^Para confirmar, escreva o título/).fill(title);
  await remove.getByLabel("Porque se elimina").selectOption("TEST");
  await remove.getByRole("button", { name: "Eliminar o entregável" }).click();
  await expect(page).toHaveURL(/\/admin\/entregaveis\?eliminado=purgado/);
  await expect(page.getByText(/^Entregável eliminado\./)).toBeVisible();

  // O ficheiro saiu do entregável e ficou eliminado na biblioteca, restaurável.
  await page.goto(`/admin/ficheiros/${encodeURIComponent(fileId)}`);
  await expect(page.getByRole("button", { name: "Restaurar" })).toBeVisible();
});

test("libertar ao cliente sem o pagamento e revogar", async ({ page }, info) => {
  const title = `[TESTE] Protegido ${info.project.name} ${Date.now()}`;
  const id = await deliverable({ title, isProtected: true });
  await page.goto(`/admin/entregaveis/${encodeURIComponent(id)}`);
  await expect(page.getByText("Bloqueado: pagamento pendente.")).toBeVisible();

  const release = page.locator("section", { has: page.getByRole("heading", { name: "Libertar ao cliente" }) });
  await release.getByLabel(/^Justificação/).fill("Projecto [TESTE] sem custo para o cliente");
  await release.getByRole("button", { name: "Libertar ao cliente" }).click();
  await expect(page.getByText(/^Libertado ao cliente\./)).toBeVisible();
  await page.reload();
  await expect(page.getByText("Disponível ao cliente (libertado pela administração).")).toBeVisible();

  const revoke = page.locator("section", { has: page.getByRole("heading", { name: "Revogar a libertação" }) });
  await revoke.getByRole("checkbox").check();
  await revoke.getByRole("button", { name: "Revogar a libertação" }).click();
  await expect(page.getByText(/^Libertação revogada\./)).toBeVisible();
  await page.reload();
  await expect(page.getByText("Bloqueado: pagamento pendente.")).toBeVisible();
});
