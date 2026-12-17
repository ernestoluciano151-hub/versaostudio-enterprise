// Pedidos de pagamento no browser (ADR-046, gateway falso). O titular cria um pedido no backoffice e vê a entidade,
// a referência e o link (uma vez); quem recebe o link abre a página sem conta e vê a quem paga, quanto e os dados
// para pagar, e a página pergunta o estado sozinha; um código desconhecido dá 404; o titular cancela com motivo e a
// página passa a «Cancelado». Sem projecto, para não mexer na dívida dos projectos dos outros testes.
//
// Segundo teste (etapa 9): uma empresa própria, com conta na Área do Cliente e um projecto. O cliente vê o que deve;
// o «banco» paga pela rota de controlo do gateway falso; a página passa a «Pago» sozinha, a Área do Cliente também,
// e a base fica com a comissão fora do saldo do projecto, o aviso ao titular e o comprovativo na fila.
//
// Terceiro teste (ADR-046 D10): um entregável protegido no projecto. Sem cobrança nenhuma e com o pedido por pagar,
// o download dá 402 e o cartão diz «A aguardar pagamento», sem «Descarregar»; depois de pago, abre sozinho (302),
// sem a equipa libertar nada, o cartão volta a «Disponível», e tudo fica no registo de acessos.
//
// Quarto teste (ADR-049): ao balcão. Um pedido novo em cash nasce pago, sem referência; um pedido por referência pago
// no TPA, com o talão, fica pago e a página do cliente diz «Pago».
import { type Browser, type Page, type TestInfo, expect, test } from "@playwright/test";
import { type Company, clientSession, seedCompany } from "./support/company";
import { env, uid, withDb } from "./support/helpers";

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

/** O titular cria um pedido no projecto da empresa e abre a ficha. Devolve a referência, o link e o pedido. */
async function createProjectRequest(page: Page, company: Company, description: string) {
  await page.goto("/admin/pagamentos/novo");
  await page.getByLabel("Cliente").selectOption(company.clientId);
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByLabel("Projecto (opcional)").selectOption(company.projectId);
  await page.getByLabel("Descrição").fill(description);
  await page.getByLabel("Montante em kwanzas").fill("6 500");
  await page.getByRole("button", { name: "Criar pedido e referência" }).click();
  await expect(page.getByTestId("pedido-criado")).toBeVisible();
  const reference = (await page.getByTestId("referencia").textContent())?.trim() ?? "";
  expect(reference).toMatch(/^9\d{8}$/);
  const link = await page.getByTestId("link-pagamento").inputValue();
  await page.getByRole("link", { name: "Abrir o pedido" }).click();
  // Espera pela ficha antes de ler o endereço: ainda em /novo, o identificador seria «novo».
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(description);
  const detailUrl = page.url();
  const requestId = new URL(detailUrl).pathname.split("/").pop()!;
  expect(requestId).not.toBe("novo");
  return { reference, link, detailUrl, requestId };
}

/**
 * Cada POST ao gateway falso abre uma ligação nova («Connection: close»). O `next dev` fecha uma ligação parada aos
 * 6 s (keep-alive de 5 s mais 1 s de folga do Node) e o contexto de pedidos do Playwright volta a usá-la sem olhar
 * para isso. A 07/12 (telemóvel) o segundo POST saiu 5 999 ms depois do primeiro, enquanto a página esperava «Pago»,
 * e apanhou o fecho: «socket hang up (ECONNRESET)». O `next dev` não aceita `--keepAliveTimeout`.
 */
const FRESH_CONNECTION = { connection: "close" } as const;

/**
 * O «banco» paga a referência pela rota de controlo do gateway falso, e quem paga tem a página aberta: é ela que
 * pede a verificação (um dos três gatilhos), e passa a «Pago» sozinha.
 */
async function payAndWait(browser: Browser, info: TestInfo, link: string, reference: string, feeMinor?: string): Promise<Page> {
  const { page: pay } = await payer(browser, info);
  await pay.goto(new URL(link).pathname);
  await expect(pay.getByTestId("estado-pagamento")).toContainText("Por pagar");
  const paid = await pay.request.post("/api/dev/gateway-falso/pagar", {
    data: feeMinor === undefined ? { reference } : { reference, feeMinor },
    headers: FRESH_CONNECTION,
  });
  expect(paid.status()).toBe(204);
  await expect(pay.getByTestId("estado-pagamento")).toContainText("Pago", { timeout: 45_000 });
  return pay;
}

test("pago com o gateway falso: a página e a Área do Cliente passam a «Pago»; comissão, aviso e comprovativo na base", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const company = await seedCompany(info.project.name);
  const description = `Vídeo institucional ${info.project.name} ${Date.now().toString(36)}`;

  // O titular cria o pedido no projecto da empresa.
  const { reference, link, detailUrl, requestId } = await createProjectRequest(page, company, description);

  // O cliente entra na Área do Cliente e vê o que deve, com os dados para pagar.
  const { context: portal, page: client } = await clientSession(browser, info, company, 120);
  await client.goto("/cliente/facturas");
  const item = client.getByTestId("pedido-pagamento").filter({ hasText: description });
  await expect(item).toContainText("Por pagar");
  await expect(item).toContainText("Kz 6.500");
  await expect(item).toContainText(reference.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3"));
  await noHorizontalScroll(client);
  await client.screenshot({ path: info.outputPath("cliente-facturas-por-pagar.png"), fullPage: true });
  await client.goto(`/cliente/projectos/${company.projectId}`);
  await expect(client.getByTestId("por-pagar-projecto")).toContainText("Kz 6.500");
  await noHorizontalScroll(client);

  // Quem paga abre o link; o «banco» paga com comissão; a página passa a «Pago» sozinha.
  const pay = await payAndWait(browser, info, link, reference, "2500");
  await expect(pay.getByText("Dados para pagar")).toHaveCount(0);
  await noHorizontalScroll(pay);
  await pay.screenshot({ path: info.outputPath("pagar-pago.png"), fullPage: true });
  // Uma referência que o gateway falso não conhece: 404.
  expect((await pay.request.post("/api/dev/gateway-falso/pagar", { data: { reference: "900000001" }, headers: FRESH_CONNECTION })).status()).toBe(404);
  await pay.context().close();

  // O backoffice e a Área do Cliente dizem «Pago»; o projecto já não tem nada por pagar.
  await page.goto(detailUrl);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(description);
  await expect(page.getByRole("main").getByText("Pago", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("main").getByText("Por pagar", { exact: true })).toHaveCount(0);
  await client.goto("/cliente/facturas");
  await expect(client.getByTestId("pedido-pagamento").filter({ hasText: description })).toContainText("Pago");
  await client.screenshot({ path: info.outputPath("cliente-facturas-pago.png"), fullPage: true });
  await client.goto(`/cliente/projectos/${company.projectId}`);
  await expect(client.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(client.getByTestId("por-pagar-projecto")).toHaveCount(0);
  await portal.close();

  // Na base: a comissão fora do saldo do projecto, o aviso ao titular e o comprovativo na fila, para o e-mail da empresa.
  await withDb(async (db) => {
    const ledger = (await db.query<{ entryType: string; amountMinor: string; projectId: string | null }>(
      `SELECT "entryType"::text, "amountMinor"::text, "projectId" FROM "LedgerEntry" WHERE "paymentRequestId" = $1 ORDER BY "recordedAt", id`, [requestId])).rows;
    expect(ledger).toEqual([
      { entryType: "PAYMENT_REQUESTED", amountMinor: "650000", projectId: company.projectId },
      { entryType: "PAYMENT_RECEIVED", amountMinor: "650000", projectId: company.projectId },
      { entryType: "FEE_CHARGED", amountMinor: "2500", projectId: null },
    ]);
    const notices = (await db.query<{ title: string; recipientId: string }>(`SELECT title, "recipientId" FROM "TeamNotification" WHERE "entityId" = $1`, [requestId])).rows;
    expect(notices.map((n) => n.title)).toContain(`Pago, por facturar: ${company.name} · Kz 6.500`);
    const receipts = (await db.query<{ recipient: string; status: string }>(
      `SELECT n.recipient, n.status::text FROM "NotificationEvent" n JOIN "Payment" p ON p.id = n."entityId" WHERE p."paymentRequestId" = $1 AND n."eventType" = 'payment.receipt'`, [requestId])).rows;
    expect(receipts).toEqual([{ recipient: company.clientEmail, status: "QUEUED" }]);
  });
});

test("download protegido (D10): 402 sem cobrança e por pagar; depois de pago abre sozinho, sem libertação", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const company = await seedCompany(`D ${info.project.name}`);
  const org = env("E2E_ORG_ID");
  const deliverableId = uid("e2edlv");
  const fileId = uid("e2efil");
  await withDb(async (db) => {
    // Entregável protegido e publicado, com um ficheiro concluído e verificado (como o verificador o deixa).
    await db.query(`INSERT INTO "Deliverable" (id, "organizationId", "projectId", title, status, "isProtected", "publishedAt", "updatedAt") VALUES ($1, $2, $3, 'Filme final', 'PUBLISHED', true, now(), now())`,
      [deliverableId, org, company.projectId]);
    await db.query(
      `INSERT INTO "FileObject" (id, "organizationId", "projectId", "clientId", "deliverableId", bucket, "storageKey", "fileName", "mimeType", kind, "sizeBytes", "uploadedById")
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Filme final.mp4', 'video/mp4', 'VIDEO', 2048, $8)`,
      [fileId, org, company.projectId, company.clientId, deliverableId, env("E2E_BUCKET"), `org/${org}/files/${fileId}`, env("E2E_OWNER_ID")],
    );
    await db.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $3, "checksumSha256" = $2, "completedAt" = now() WHERE id = $1`, [fileId, "0".repeat(64), "0".repeat(32)]);
    await db.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN', "scannedAt" = now(), "sha256VerifiedAt" = now() WHERE id = $1`, [fileId]);
  });
  const download = (client: Page) => client.request.get(`/cliente/ficheiros/${fileId}`, { maxRedirects: 0 });

  // Sem cobrança nenhuma, o saldo é 0 e mesmo assim não abre: a página diz porquê.
  const { context: portal, page: client } = await clientSession(browser, info, company, 140);
  const blocked = await client.goto(`/cliente/ficheiros/${fileId}`);
  expect(blocked?.status()).toBe(402);
  await expect(client.getByText("Pagamento em falta")).toBeVisible();
  await expect(client.getByText("Este ficheiro fica disponível quando o pagamento do projecto estiver confirmado.")).toBeVisible();

  // Com o pedido por pagar, continua fechado; o entregável mostra o que falta pagar e os dados para pagar.
  const description = `Filme final ${info.project.name} ${Date.now().toString(36)}`;
  const { reference, link } = await createProjectRequest(page, company, description);
  expect((await download(client)).status()).toBe(402);
  await client.goto("/cliente/entregaveis");
  await expect(client.getByRole("heading", { name: "Filme final", exact: true })).toBeVisible();
  await expect(client.getByTestId("por-pagar-projecto")).toContainText("Kz 6.500");
  await expect(client.getByTestId("por-pagar-projecto")).toContainText(reference.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3"));
  // O cartão diz o mesmo que o download: «A aguardar pagamento» e, no lugar de «Descarregar», o caminho para pagar.
  await expect(client.getByRole("main").getByText("A aguardar pagamento", { exact: true })).toBeVisible();
  await expect(client.getByRole("main").getByText("Disponível", { exact: true })).toHaveCount(0);
  await expect(client.getByRole("link", { name: /^Descarregar/ })).toHaveCount(0);
  await expect(client.getByTestId("download-por-pagar")).toHaveAttribute("href", "/cliente/facturas");
  await noHorizontalScroll(client);
  await client.screenshot({ path: info.outputPath("cliente-entregaveis-por-pagar.png"), fullPage: true });

  // Pago: o download abre sozinho (302 para o link temporário), sem a equipa libertar o entregável.
  const pay = await payAndWait(browser, info, link, reference);
  await pay.context().close();
  const opened = await download(client);
  expect(opened.status()).toBe(302);
  expect(opened.headers()["cache-control"]).toBe("no-store");
  await client.goto("/cliente/entregaveis");
  await expect(client.getByRole("heading", { name: "Filme final", exact: true })).toBeVisible();
  await expect(client.getByTestId("por-pagar-projecto")).toHaveCount(0);
  await expect(client.getByRole("main").getByText("Disponível", { exact: true })).toBeVisible();
  await expect(client.getByTestId("download-por-pagar")).toHaveCount(0);
  await expect(client.getByRole("link", { name: /^Descarregar Filme final\.mp4/ })).toHaveAttribute("href", `/cliente/ficheiros/${fileId}`);
  await noHorizontalScroll(client);
  await client.screenshot({ path: info.outputPath("cliente-entregaveis-pago.png"), fullPage: true });
  await portal.close();

  await withDb(async (db) => {
    const deliverable = (await db.query<{ releasedAt: Date | null }>(`SELECT "releasedAt" FROM "Deliverable" WHERE id = $1`, [deliverableId])).rows;
    expect(deliverable).toEqual([{ releasedAt: null }]);
    // As duas recusas (sem cobrança; por pagar) e o download, por esta ordem.
    const access = (await db.query<{ action: string; reason: string | null }>(`SELECT action::text, reason FROM "FileAccessLog" WHERE "fileId" = $1 ORDER BY at, id`, [fileId])).rows;
    expect(access.map((a) => a.action)).toEqual(["ACCESS_DENIED", "ACCESS_DENIED", "DOWNLOAD"]);
  });
});

test("ao balcão: um pedido novo em cash nasce pago; um pedido por referência pago no TPA fica pago (ADR-049)", async ({ page, browser }, info) => {
  const stamp = `${info.project.name} ${Date.now().toString(36)}`;

  // Cash no «Novo pedido»: sem referência nem link, o pedido fica logo pago.
  await page.goto(`/admin/pagamentos/novo?cliente=${encodeURIComponent(env("E2E_CLIENT_ID"))}`);
  await page.getByLabel("Descrição").fill(`Fotos pagas em cash ${stamp}`);
  await page.getByLabel("Montante em kwanzas").fill("4 000");
  await page.getByRole("radio", { name: /^Cash/ }).check();
  await expect(page.getByLabel("N.º do talão do TPA")).toHaveCount(0);
  await page.getByRole("button", { name: "Criar pedido pago em cash" }).click();
  await expect(page.getByTestId("pedido-pago")).toContainText("Pago em cash.");
  await expect(page.getByTestId("link-pagamento")).toHaveCount(0);
  await noHorizontalScroll(page);
  await page.screenshot({ path: info.outputPath("balcao-cash.png"), fullPage: true });
  await page.getByRole("link", { name: "Abrir o pedido" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Fotos pagas em cash ${stamp}`);
  await expect(page.getByText("Pago").first()).toBeVisible();
  await expect(page.getByText("Cash", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("Pago em cash ou TPA")).toHaveCount(0);

  // Pedido por referência; o cliente acaba por pagar no TPA.
  await page.goto(`/admin/pagamentos/novo?cliente=${encodeURIComponent(env("E2E_CLIENT_ID"))}`);
  const description = `Fotos pagas no TPA ${stamp}`;
  await page.getByLabel("Descrição").fill(description);
  await page.getByLabel("Montante em kwanzas").fill("4 000");
  await page.getByRole("button", { name: "Criar pedido e referência" }).click();
  const link = await page.getByTestId("link-pagamento").inputValue();
  await page.getByRole("link", { name: "Abrir o pedido" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(description);

  const slip = uid("T").slice(0, 12).toUpperCase();
  const card = page.getByTestId("pago-balcao");
  await card.getByRole("radio", { name: /^TPA/ }).check();
  await card.getByRole("button", { name: "Confirmar pagamento por TPA" }).click();
  await expect(card.getByText(/n\.º do talão do TPA/)).toBeVisible(); // sem talão, o servidor recusa e diz porquê
  await card.getByRole("radio", { name: /^TPA/ }).check();
  await card.getByLabel("N.º do talão do TPA").fill(slip.toLowerCase());
  await card.getByRole("button", { name: "Confirmar pagamento por TPA" }).click();
  await expect(page).toHaveURL(/\?feito=balcao$/);
  await expect(page.getByText(/^Pagamento ao balcão registado\./)).toBeVisible();
  await expect(page.getByText(`TPA · talão ${slip}`).filter({ visible: true }).first()).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: info.outputPath("balcao-tpa.png"), fullPage: true });

  const { context, page: pay } = await payer(browser, info);
  await pay.goto(new URL(link).pathname);
  await expect(pay.getByTestId("estado-pagamento")).toContainText("Pago");
  await expect(pay.getByText("Dados para pagar")).toHaveCount(0);
  await context.close();
});
