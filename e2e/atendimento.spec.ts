// Caixa de atendimento (ADR-048, Etapa 1, critérios do §13), nos três tamanhos, com o telemóvel a 375 px. Uma empresa
// própria, com conta na Área do Cliente e um projecto; uma Financeiro e comercial que é a gestora de conta dela. O
// cliente escreve e faz um pedido no projecto; a gestora vê a conversa por ler no menu e na caixa, responde e passa o
// pedido a «Em análise»; o cliente vê a resposta, o estado novo e o «Visto» na sua mensagem, e a gestora vê o «Visto»
// na resposta. O administrador lê a mesma conversa, mas só leitura (sem caixa de resposta); um produtor de fora não a
// encontra (404), nem pelo pedido.
import { type Page, type TestInfo, expect, test } from "@playwright/test";
import { clientSession, seedCompany } from "./support/company";
import { env, joinTeamAs, uid, withDb } from "./support/helpers";

async function noHorizontalScroll(page: Page) {
  const width = page.viewportSize()?.width ?? 0;
  expect(await page.evaluate((w) => document.documentElement.scrollWidth <= w, width)).toBe(true);
}

/** Os membros entram num contexto à parte (sem o tamanho do projecto): no telemóvel, 375 px como pede o ADR-048 §13. */
async function sized(page: Page, info: TestInfo) {
  if (info.project.name === "telemovel") await page.setViewportSize({ width: 375, height: 812 });
}

test("o cliente escreve e pede; a gestora de conta responde e muda o estado; o cliente vê a resposta e o «Visto»", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  const company = await seedCompany("Atendimento");
  const { context: managerContext, member: manager, userId: managerId } = await joinTeamAs(page, browser, info, "FINANCE_MANAGER", "Gestora Atendimento");
  await sized(manager, info);
  await withDb(async (db) => {
    const ownerId = (await db.query<{ userId: string }>(`SELECT "userId" FROM "Membership" WHERE "organizationId" = $1 AND role = 'OWNER' LIMIT 1`, [env("E2E_ORG_ID")])).rows[0]!.userId;
    await db.query(
      `INSERT INTO "ClientAccountManager" (id, "organizationId", "clientId", "userId", "assignedById", "updatedAt") VALUES ($1, $2, $3, $4, $5, now())`,
      [uid("e2ecam"), env("E2E_ORG_ID"), company.clientId, managerId, ownerId],
    );
  });

  // O cliente escreve na conversa do projecto e faz um pedido nesse projecto.
  const question = `Quando fica pronta a primeira versão? ${uid("q")}`;
  const description = `Um vídeo de 30 segundos para as redes, com as imagens da sessão. ${uid("d")}`;
  const { context: portal, page: client } = await clientSession(browser, info, company, 160);
  await client.goto(`/cliente/mensagens/${company.projectId}`);
  await client.getByLabel("Nova mensagem").fill(question);
  await client.getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(client.getByText(question)).toBeVisible();
  await client.goto("/cliente/pedidos");
  await client.getByLabel("Tipo de serviço").selectOption({ label: "Produção Audiovisual" });
  await client.getByLabel("Projecto (opcional)").selectOption(company.projectId);
  await client.getByLabel("O que precisa").fill(description);
  await client.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(client.getByText(description)).toBeVisible();

  // A gestora vê a conversa por ler no menu e na caixa.
  await manager.goto("/admin/atendimento");
  await expect(manager.getByRole("heading", { level: 1, name: "Atendimento" })).toBeVisible();
  // A organização do e2e tem conversas de outros testes (empresas sem gestor, que o Financeiro e comercial também vê):
  // olhar só para a linha desta empresa (tabela no computador, cartão no telemóvel).
  const row = (p: Page) => p.locator("tr, li").filter({ has: p.getByRole("link", { name: company.name }) });
  await expect(row(manager)).toHaveCount(1);
  await expect(row(manager).getByText("1 por ler", { exact: true })).toBeVisible();
  await noHorizontalScroll(manager);
  await row(manager).getByRole("link", { name: company.name }).click();
  await expect(manager.getByRole("heading", { level: 1, name: "Vídeo institucional" })).toBeVisible();
  await expect(manager.getByText(question)).toBeVisible();
  await noHorizontalScroll(manager);

  // Responde e passa o pedido a «Em análise».
  const reply = `A primeira versão fica pronta na sexta-feira. ${uid("r")}`;
  await manager.getByLabel("Responder ao cliente").fill(reply);
  await manager.getByRole("button", { name: "Enviar resposta" }).click();
  await expect(manager.getByText(reply)).toBeVisible();
  await expect(manager.getByLabel("Responder ao cliente")).toHaveValue("");
  await manager.getByRole("link", { name: "Produção Audiovisual" }).first().click();
  await expect(manager.getByText(description)).toBeVisible();
  await noHorizontalScroll(manager);
  await manager.getByLabel(/Mudar o estado/).selectOption({ label: "Em análise" });
  await manager.getByRole("button", { name: "Mudar o estado" }).click();
  await expect(manager.getByLabel(/Mudar o estado \(agora: Em análise\)/)).toBeVisible();
  const requestUrl = manager.url();
  await manager.screenshot({ path: info.outputPath("atendimento-pedido.png"), fullPage: true });

  // O cliente vê a resposta, o «Visto» na sua mensagem (a gestora abriu a conversa) e o estado novo.
  await client.goto(`/cliente/mensagens/${company.projectId}`);
  await expect(client.getByText(reply)).toBeVisible();
  await expect(client.getByTestId("visto")).toContainText(/^ · Visto às \d{2}:\d{2}$/);
  await client.screenshot({ path: info.outputPath("atendimento-cliente.png"), fullPage: true });
  await client.goto("/cliente/pedidos");
  await expect(client.getByText("Em análise").first()).toBeVisible();

  // O cliente abriu a conversa: a gestora vê o «Visto» na resposta, e a conversa já não está por ler.
  await manager.goto(`/admin/atendimento/projecto/${company.projectId}`);
  await expect(manager.getByTestId("visto")).toContainText("Visto às");
  await manager.goto("/admin/atendimento");
  await expect(row(manager).getByText("Lida", { exact: true })).toBeVisible();
  await manager.screenshot({ path: info.outputPath("atendimento-caixa.png"), fullPage: true });

  // O administrador lê a conversa, mas só leitura.
  const { context: adminContext, member: admin } = await joinTeamAs(page, browser, info, "ADMIN", "Administrador Atendimento");
  await sized(admin, info);
  await admin.goto("/admin/atendimento");
  await expect(row(admin).getByText("Só leitura", { exact: true })).toBeVisible();
  await admin.goto(`/admin/atendimento/projecto/${company.projectId}`);
  await expect(admin.getByText(reply)).toBeVisible();
  await expect(admin.getByLabel("Responder ao cliente")).toHaveCount(0);
  await noHorizontalScroll(admin);

  // Um produtor que não é da equipa do projecto não encontra a conversa nem o pedido.
  const { context: outsiderContext, member: outsider } = await joinTeamAs(page, browser, info, "PRODUCER", "Produtor de Fora");
  await outsider.goto("/admin/atendimento");
  await expect(outsider.getByRole("link", { name: company.name })).toHaveCount(0);
  expect((await outsider.goto(`/admin/atendimento/projecto/${company.projectId}`))?.status()).toBe(404);
  expect((await outsider.goto(new URL(requestUrl).pathname))?.status()).toBe(404);

  // O titular (sessão do projecto) responde em qualquer conversa.
  await page.goto(`/admin/atendimento/projecto/${company.projectId}`);
  await expect(page.getByLabel("Responder ao cliente")).toBeVisible();

  await Promise.all([portal.close(), managerContext.close(), adminContext.close(), outsiderContext.close()]);
});
