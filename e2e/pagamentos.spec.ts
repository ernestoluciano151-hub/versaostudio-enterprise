// Pedidos de pagamento no browser (ADR-046, gateway falso). O titular cria um pedido no backoffice e vê a entidade,
// a referência e o link (uma vez); quem recebe o link abre a página sem conta e vê a quem paga, quanto e os dados
// para pagar, e a página pergunta o estado sozinha; um código desconhecido dá 404; o titular cancela com motivo e a
// página passa a «Cancelado». Sem projecto, para não mexer na dívida dos projectos dos outros testes.
import { type Browser, type Page, type TestInfo, expect, test } from "@playwright/test";
import { env } from "./support/helpers";

async function noHorizontalScroll(page: Page) {
  const width = page.viewportSize()?.width ?? 0;
  expect(await page.evaluate((w) => document.documentElement.scrollWidth <= w, width)).toBe(true);
}

/** Quem recebe o link: sem sessão, noutro browser. */
async function payer(browser: Browser, info: TestInfo) {
  const context = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.setExtraHTTPHeaders({ "X-Real-IP": `203.0.113.${["desktop", "tablet", "telemovel"].indexOf(info.project.name) + 10}` });
  return { context, page };
}

test("o titular cria um pedido; o cliente abre o link e vê os dados; cancelado, a página diz «Cancelado»", async ({ page, browser }, info) => {
  const description = `Sessão no estúdio ${info.project.name} ${Date.now().toString(36)}`;

  await page.goto("/admin");
  await expect(page.locator('a[href="/admin/pagamentos"]').first()).toHaveCount(1);
  await page.goto("/admin/pagamentos/novo");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Novo pedido de pagamento");
  await page.getByLabel("Cliente").selectOption(env("E2E_CLIENT_ID"));
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page).toHaveURL(/\/admin\/pagamentos\/novo\?cliente=/);
  await page.getByLabel("Descrição").fill(description);
  await page.getByLabel("Montante em kwanzas").fill("6 500,50");
  await page.getByRole("button", { name: "Criar pedido e referência" }).click();

  const created = page.getByTestId("pedido-criado");
  await expect(created).toBeVisible();
  await expect(page.getByTestId("entidade")).toHaveText("00000");
  await expect(page.getByTestId("referencia")).toHaveText(/^9\d{8}$/);
  const link = await page.getByTestId("link-pagamento").inputValue();
  expect(link).toMatch(/\/pagar\/[A-Za-z0-9_-]{16,64}$/);
  const message = await page.getByLabel("Mensagem para o cliente").inputValue();
  expect(message).toContain("Olá Cliente, segue o pagamento");
  expect(message).toContain("Kz 6.500,50");
  expect(message).toContain(link);
  await noHorizontalScroll(page);
  await page.screenshot({ path: info.outputPath("backoffice-criado.png"), fullPage: true });
  await page.getByRole("link", { name: "Abrir o pedido" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(description);
  await expect(page.getByText("Por pagar").first()).toBeVisible();
  const detailUrl = page.url();

  // Quem recebe o link, sem conta.
  const { context, page: pay } = await payer(browser, info);
  const code = new URL(link).pathname.split("/").pop()!;
  const polled = pay.waitForResponse((r) => r.url().endsWith(`/api/pagar/${code}/estado`) && r.status() === 200, { timeout: 30_000 });
  await pay.goto(`/pagar/${code}`);
  await expect(pay.getByRole("heading", { level: 1 })).toHaveText("Olá, Cliente");
  await expect(pay.getByText("Versão Digital, uma marca da Versão de Negócios").first()).toBeVisible();
  await expect(pay.getByTestId("estado-pagamento")).toContainText("Por pagar");
  await expect(pay.getByTestId("montante")).toHaveText("Kz 6.500,50");
  await expect(pay.getByTestId("entidade")).toHaveText("00000");
  await expect(pay.getByTestId("referencia")).toHaveText(/^9\d{2} \d{3} \d{3}$/);
  expect(await pay.locator('meta[name="robots"]').getAttribute("content")).toContain("noindex");
  expect(await (await polled).json()).toEqual({ state: "open", referenceState: "active" });
  await noHorizontalScroll(pay);
  await pay.screenshot({ path: info.outputPath("pagar-por-pagar.png"), fullPage: true });

  // Um código que não existe: 404, sem dizer mais nada.
  const unknown = await pay.goto("/pagar/codigo-que-nao-existe-0000");
  expect(unknown?.status()).toBe(404);
  await expect(pay.getByRole("heading", { level: 1 })).toHaveText("Pagamento não encontrado");

  // O titular cancela com motivo; a página do cliente diz «Cancelado» e já não mostra dados para pagar.
  await page.goto(detailUrl);
  await page.getByLabel("Motivo").fill("O cliente pagou em numerário no balcão.");
  await page.getByRole("button", { name: "Cancelar o pedido" }).click();
  await expect(page).toHaveURL(/\?feito=cancelado$/);
  await expect(page.getByText(/^Pedido cancelado\./)).toBeVisible();
  await expect(page.getByText("Cancelado").first()).toBeVisible();

  await pay.goto(`/pagar/${code}`);
  await expect(pay.getByTestId("estado-pagamento")).toContainText("Cancelado");
  await expect(pay.getByText("Dados para pagar")).toHaveCount(0);
  await pay.screenshot({ path: info.outputPath("pagar-cancelado.png"), fullPage: true });
  await context.close();

  await page.goto("/admin/pagamentos?estado=CANCELLED");
  await expect(page.getByRole("link", { name: description }).first()).toBeVisible();
});
