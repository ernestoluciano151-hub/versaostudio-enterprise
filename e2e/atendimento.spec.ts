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
  // A mensagem e o pedido (que entra na conversa do projecto como mensagem, ADR-048 §3.1).
  await expect(row(manager).getByText("2 por ler", { exact: true })).toBeVisible();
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

/** Dentro do horário de atendimento (segunda a sexta, 8h às 18h, hora de Luanda, UTC+1), como em src/domain/conversations/hours.ts. */
function withinServiceHours(now: Date): boolean {
  const local = new Date(now.getTime() + 60 * 60_000);
  const day = local.getUTCDay();
  const hour = local.getUTCHours();
  return day >= 1 && day <= 5 && hour >= 8 && hour < 18;
}

test("um pedido sem projecto abre a conversa de atendimento; a gestora responde lá e o cliente vê a resposta (Etapa 2)", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  const company = await seedCompany("Atendimento Empresa");
  const { context: managerContext, member: manager, userId: managerId } = await joinTeamAs(page, browser, info, "FINANCE_MANAGER", "Gestora da Empresa");
  await sized(manager, info);
  await withDb(async (db) => {
    const ownerId = (await db.query<{ userId: string }>(`SELECT "userId" FROM "Membership" WHERE "organizationId" = $1 AND role = 'OWNER' LIMIT 1`, [env("E2E_ORG_ID")])).rows[0]!.userId;
    await db.query(
      `INSERT INTO "ClientAccountManager" (id, "organizationId", "clientId", "userId", "assignedById", "updatedAt") VALUES ($1, $2, $3, $4, $5, now())`,
      [uid("e2ecam"), env("E2E_ORG_ID"), company.clientId, managerId, ownerId],
    );
  });

  // O cliente pede um serviço novo, sem projecto: a confirmação diz onde vem a resposta.
  const description = `Imagens aéreas do armazém em Viana, para o catálogo. ${uid("d")}`;
  const { context: portal, page: client } = await clientSession(browser, info, company, 160);
  await client.goto("/cliente/pedidos");
  await client.getByLabel("Tipo de serviço").selectOption({ label: "Produção Audiovisual" });
  await client.getByLabel("O que precisa").fill(description);
  await client.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(client.getByText(/responder-lhe na conversa de atendimento, em Mensagens/)).toBeVisible();

  // Em Mensagens, a conversa de atendimento está no topo; o pedido é a primeira mensagem.
  await client.goto("/cliente/mensagens");
  await expect(client.locator("main h2").first()).toContainText("Atendimento");
  await client.getByRole("link", { name: /Conversa com o seu gestor de conta/ }).click();
  await expect(client).toHaveURL(/\/cliente\/mensagens\/atendimento$/);
  await expect(client.getByRole("heading", { level: 1, name: "Atendimento" })).toBeVisible();
  await expect(client.getByText("Pedido de serviço: Produção Audiovisual")).toBeVisible();
  await expect(client.getByText(description)).toBeVisible();
  // O WhatsApp fica sempre à vista; o horário, só fora de horas.
  await expect(client.getByRole("link", { name: /Prefere o WhatsApp\?/ })).toHaveAttribute("href", /^https:\/\/wa\.me\/244939183513/);
  await expect(client.getByTestId("horario")).toHaveCount(withinServiceHours(new Date()) ? 0 : 1);
  await noHorizontalScroll(client);

  // A gestora vê a conversa de atendimento da empresa por ler e abre-a.
  await manager.goto("/admin/atendimento");
  const row = (p: Page) => p.locator("tr, li").filter({ has: p.getByRole("link", { name: company.name }) });
  await expect(row(manager)).toHaveCount(1);
  await expect(row(manager).getByText("Atendimento", { exact: true })).toBeVisible();
  await expect(row(manager).getByText("1 por ler", { exact: true })).toBeVisible();
  await noHorizontalScroll(manager);
  await row(manager).getByRole("link", { name: company.name }).click();
  await expect(manager).toHaveURL(new RegExp(`/admin/atendimento/empresa/${company.clientId}$`));
  await expect(manager.getByRole("heading", { level: 1, name: "Conversa de atendimento" })).toBeVisible();
  await expect(manager.getByText(description)).toBeVisible();
  await expect(manager.getByRole("link", { name: "Ver o pedido" })).toBeVisible();
  await noHorizontalScroll(manager);

  const reply = `Bom dia. Ligamos hoje para combinar o voo. ${uid("r")}`;
  await manager.getByLabel("Responder ao cliente").fill(reply);
  await manager.getByRole("button", { name: "Enviar resposta" }).click();
  await expect(manager.getByText(reply)).toBeVisible();
  await manager.screenshot({ path: info.outputPath("atendimento-empresa-equipa.png"), fullPage: true });

  // A página do pedido leva à mesma conversa.
  await manager.getByRole("link", { name: "Ver o pedido" }).click();
  await expect(manager.getByRole("link", { name: "Abrir a conversa de atendimento" })).toBeVisible();

  // O cliente vê a resposta e o «Visto» no pedido (a gestora abriu a conversa).
  await client.goto("/cliente/mensagens/atendimento");
  await expect(client.getByText(reply)).toBeVisible();
  await expect(client.getByTestId("visto")).toContainText("Visto às");
  await noHorizontalScroll(client);
  await client.screenshot({ path: info.outputPath("atendimento-empresa-cliente.png"), fullPage: true });

  // Um produtor não encontra a conversa de atendimento (404).
  const { context: outsiderContext, member: outsider } = await joinTeamAs(page, browser, info, "PRODUCER", "Produtor sem Atendimento");
  expect((await outsider.goto(`/admin/atendimento/empresa/${company.clientId}`))?.status()).toBe(404);

  await Promise.all([portal.close(), managerContext.close(), outsiderContext.close()]);
});

test("tempo real nos dois lados: a mensagem chega em menos de 10 s sem recarregar; sem rede, «A reconectar…» e volta sozinha (Etapa 3)", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  const company = await seedCompany("Tempo Real");
  const { context: managerContext, member: manager, userId: managerId } = await joinTeamAs(page, browser, info, "FINANCE_MANAGER", "Gestora em Tempo Real");
  await sized(manager, info);
  await withDb(async (db) => {
    const ownerId = (await db.query<{ userId: string }>(`SELECT "userId" FROM "Membership" WHERE "organizationId" = $1 AND role = 'OWNER' LIMIT 1`, [env("E2E_ORG_ID")])).rows[0]!.userId;
    await db.query(
      `INSERT INTO "ClientAccountManager" (id, "organizationId", "clientId", "userId", "assignedById", "updatedAt") VALUES ($1, $2, $3, $4, $5, now())`,
      [uid("e2ecam"), env("E2E_ORG_ID"), company.clientId, managerId, ownerId],
    );
  });
  // ADR-048 §13: «menos de 10 s». A espera de cada expect abaixo é esse prazo, contado depois de a outra parte enviar.
  const WITHIN = { timeout: 10_000 };
  /** Marca a página: um recarregamento completo apagava-a. O router.refresh do tempo real mantém-na. */
  const mark = (p: Page) => p.evaluate(() => { (window as unknown as { __semRecarregar?: boolean }).__semRecarregar = true; });
  const notReloaded = async (p: Page) => expect(await p.evaluate(() => (window as unknown as { __semRecarregar?: boolean }).__semRecarregar)).toBe(true);
  const armed = (p: Page) => expect(p.locator("[data-live-status]")).toHaveAttribute("data-live-armed", "true");

  // Os dois lados abrem a conversa de atendimento da empresa e ficam a olhar.
  const { context: portal, page: client } = await clientSession(browser, info, company, 170);
  await client.goto("/cliente/mensagens/atendimento");
  await expect(client.getByRole("heading", { level: 1, name: "Atendimento" })).toBeVisible();
  await manager.goto(`/admin/atendimento/empresa/${company.clientId}`);
  await expect(manager.getByRole("heading", { level: 1, name: "Conversa de atendimento" })).toBeVisible();
  await Promise.all([armed(client), armed(manager)]);
  await Promise.all([mark(client), mark(manager)]);
  await expect(client.locator("[data-live-status]")).toContainText("Actualizado");

  // O cliente escreve: a gestora vê a mensagem sem recarregar, com o texto a meio da resposta dela intacto.
  const draft = "Bom dia, estou a ver o vosso";
  await manager.getByLabel("Responder ao cliente").fill(draft);
  const question = `Podem filmar no sábado de manhã? ${uid("q")}`;
  await client.getByLabel("Nova mensagem").fill(question);
  await client.getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(client.getByText(question)).toBeVisible();
  await expect(manager.getByText(question)).toBeVisible(WITHIN);
  await expect(manager.getByLabel("Responder ao cliente")).toHaveValue(draft);
  await notReloaded(manager);
  // A gestora tinha a conversa aberta: o cliente vê o «Visto» na pergunta, também sem recarregar.
  await expect(client.getByTestId("visto")).toContainText("Visto às", WITHIN);
  await notReloaded(client);

  // A gestora responde: o cliente vê a resposta sem recarregar, e a gestora o «Visto» dela.
  const reply = `${draft} pedido. Sábado às 9h está bem. ${uid("r")}`;
  await manager.getByLabel("Responder ao cliente").fill(reply);
  await manager.getByRole("button", { name: "Enviar resposta" }).click();
  await expect(manager.getByText(reply)).toBeVisible();
  await expect(client.getByText(reply)).toBeVisible(WITHIN);
  await expect(manager.getByTestId("visto").last()).toContainText("Visto às", WITHIN);
  await Promise.all([notReloaded(client), notReloaded(manager)]);
  await noHorizontalScroll(client);
  await client.screenshot({ path: info.outputPath("tempo-real-cliente.png"), fullPage: true });

  // A rede do cliente cai: «A reconectar…». A gestora escreve entretanto; com a rede de volta, a conversa volta sozinha.
  await portal.setOffline(true);
  await expect(client.locator("[data-live-status]")).toContainText("A reconectar…", WITHIN);
  await client.screenshot({ path: info.outputPath("tempo-real-reconectar.png"), fullPage: true });
  const whileOffline = `Confirmamos a equipa de dois operadores. ${uid("o")}`;
  await manager.getByLabel("Responder ao cliente").fill(whileOffline);
  await manager.getByRole("button", { name: "Enviar resposta" }).click();
  await expect(manager.getByText(whileOffline)).toBeVisible();
  await portal.setOffline(false);
  await expect(client.getByText(whileOffline)).toBeVisible(WITHIN);
  await expect(client.locator("[data-live-status]")).toContainText("Actualizado", WITHIN);
  await notReloaded(client);

  // O sinal do cliente não aceita outra empresa e não responde sem sessão.
  const anonymous = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: info.project.use.baseURL });
  expect((await anonymous.request.get("/api/cliente/sinal")).status()).toBe(401);
  // A sessão da equipa não é do portal.
  expect((await manager.request.get("/api/cliente/sinal")).status()).toBe(401);
  const own = await client.request.get("/api/cliente/sinal?clientId=outra");
  expect(own.status()).toBe(200);
  expect(Object.keys(await own.json()).sort()).toEqual(["live", "v"]);

  await Promise.all([portal.close(), managerContext.close(), anonymous.close()]);
});
