// Pedidos de orçamento no browser, com a sessão do OWNER (ADR-033): registar um pedido de quem veio ao estúdio,
// eliminá-lo com o motivo, e aprovar um pedido de eliminação feito por um ADMIN. O ADMIN ainda não entra pelo
// browser nos testes (só o OWNER tem sessão): o pedido dele nasce na base descartável, com a sessão dele, pelo
// mesmo trigger que a aplicação usa. A recusa ao ADMIN de eliminar directamente está em tests/db/deletions.test.ts.
import { type Page, expect, test } from "@playwright/test";
import { env, uid, withDb } from "./support/helpers";

const card = (page: Page, name: string) => page.locator("li", { has: page.getByRole("heading", { name, exact: true }) });

test("registar um pedido presencial e eliminá-lo com o motivo", async ({ page }, info) => {
  const name = `Pessoa Teste ${info.project.name} ${Date.now()}`;
  await page.goto("/admin/leads");
  await page.getByText("Novo pedido", { exact: true }).click();
  await page.getByLabel("Nome", { exact: true }).fill(name);
  await page.getByLabel(/^Telefone/).fill("+244 923 000 000");
  await page.getByRole("combobox", { name: "Serviço", exact: true }).selectOption("fotografia");
  await page.getByLabel("Como chegou").selectOption("presencial");
  // Sem a caixa da política, o browser não envia (campo obrigatório).
  await page.getByRole("button", { name: "Registar o pedido" }).click();
  await expect(page.getByText(/^Pedido registado\./)).toHaveCount(0);
  await page.getByLabel(/A pessoa foi informada/).check();
  await page.getByRole("button", { name: "Registar o pedido" }).click();
  await expect(page.getByText(/^Pedido registado\./)).toBeVisible();

  await page.reload();
  const lead = card(page, name);
  await expect(lead.getByText("Registado no backoffice · Presencial")).toBeVisible();
  await expect(lead.getByText(/^Responsável:/)).toBeVisible();

  // Eliminar: o nome escrito e o motivo. O OWNER elimina directamente.
  await lead.getByText("Eliminar", { exact: true }).click();
  await lead.getByLabel(/^Para confirmar, escreva o nome/).fill("outro nome");
  await lead.getByLabel("Porque se elimina").selectOption("TEST");
  await lead.getByRole("button", { name: "Eliminar o pedido" }).click();
  await expect(lead.getByText("O nome escrito não é igual ao do pedido. Nada foi eliminado.")).toBeVisible();
  await lead.getByLabel(/^Para confirmar, escreva o nome/).fill(name);
  await lead.getByLabel("Porque se elimina").selectOption("TEST");
  await lead.getByRole("button", { name: "Eliminar o pedido" }).click();
  await expect(page).toHaveURL(/\/admin\/leads\?feito=eliminado/);
  await expect(page.getByText(/^Pedido eliminado\./)).toBeVisible();
  await expect(card(page, name)).toHaveCount(0);

  // Fica a autorização directa, sem o nome (o registo já não existe).
  await page.goto("/admin/autorizacoes");
  await expect(page.getByText("Eliminado directamente").first()).toBeVisible();
});

test("o OWNER aprova a eliminação pedida por um ADMIN", async ({ page }, info) => {
  const org = env("E2E_ORG_ID");
  const name = `Pedido ADMIN ${info.project.name} ${Date.now()}`;
  const leadId = uid("e2elead");
  const adminId = uid("e2eadm");
  await withDb(async (db) => {
    await db.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Admin E2E', $2, now())`, [adminId, `${adminId}@exemplo.ao`]);
    await db.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'ADMIN', now())`, [uid("e2emem"), org, adminId]);
    await db.query(`INSERT INTO "Lead" (id, "organizationId", name, phone, "updatedAt") VALUES ($1, $2, $3, '+244 923 000 001', now())`, [leadId, org, name]);
    // O pedido do ADMIN, com a sessão dele: o trigger exige que quem pede seja o utilizador da transacção.
    await db.query("BEGIN");
    await db.query("SELECT app_set_tenant($1, $2)", [org, adminId]);
    await db.query(
      `INSERT INTO "DeletionRequest" (id, "organizationId", "entityType", "entityId", reason, "requestedById", "expiresAt")
       VALUES ($1, $2, 'LEAD', $3, 'DUPLICATE', $4, now() + interval '14 days')`,
      [uid("e2edel"), org, leadId, adminId],
    );
    await db.query("COMMIT");
  });

  // Na lista, o pedido mostra que está à espera e não tem o botão de eliminar.
  await page.goto("/admin/leads");
  await expect(card(page, name).getByText(/^Eliminação pedida por Admin E2E/)).toBeVisible();
  await expect(card(page, name).getByText("Eliminar", { exact: true })).toHaveCount(0);

  await page.goto("/admin/autorizacoes");
  const pending = page.locator("li", { hasText: name });
  await expect(pending.getByText("Duplicado")).toBeVisible();
  await pending.getByRole("button", { name: "Aprovar e eliminar" }).click();
  await expect(page).toHaveURL(/\/admin\/autorizacoes\?feito=aprovado/);
  await expect(page.getByText(/^Aprovado\./)).toBeVisible();
  const left = await withDb((db) => db.query(`SELECT count(*)::int AS n FROM "Lead" WHERE id = $1`, [leadId]));
  expect(left.rows[0].n).toBe(0);
});
