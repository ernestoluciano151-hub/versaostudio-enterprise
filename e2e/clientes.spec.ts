// Clientes e convites para a Área do Cliente no browser (ADR-041). O titular cria um cliente, convida uma pessoa,
// copia a mensagem; a pessoa activa com o código e entra no portal; o convite passa a «Activado». Um membro real do
// «Financeiro e comercial» convida e revoga, e o código revogado deixa de servir. Um membro real de «Fotografia e
// conteúdo» não vê «Clientes» e recebe 403 (papéis unificados, ADR-040). Com «Enviar já o convite» (ADR-047), o
// convite sai ao criar e o link com o código no fragmento abre a activação já validada, sem o código chegar ao servidor.
import { type Browser, type Page, type TestInfo, expect, test } from "@playwright/test";
import { env, joinTeamAs, uid, withDb } from "./support/helpers";

const PASSWORD = "palmeiras da ilha ao fim da tarde";
const deviceIp = (project: string, offset: number) => `198.51.100.${["desktop", "tablet", "telemovel"].indexOf(project) + offset}`;
const INVALID_CODE = "Este código de convite é inválido, já foi usado ou expirou.";

async function noHorizontalScroll(page: Page) {
  const width = page.viewportSize()?.width ?? 0;
  expect(await page.evaluate((w) => document.documentElement.scrollWidth <= w, width)).toBe(true);
}

/** Uma pessoa de fora, sem sessão, num browser só dela (ainda sem página aberta). */
async function anonymousPage(browser: Browser, info: TestInfo, offset: number) {
  const context = await browser.newContext({ baseURL: info.project.use.baseURL, locale: "pt-AO", timezoneId: "Africa/Luanda", storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.setExtraHTTPHeaders({ "X-Real-IP": deviceIp(info.project.name, offset) });
  return { context, page };
}

/** A mesma pessoa, na página de activação, para escrever o código. */
async function anonymousActivation(browser: Browser, info: TestInfo, offset: number) {
  const anon = await anonymousPage(browser, info, offset);
  await anon.page.goto("/cliente/entrar?separador=convite");
  return anon;
}

test("o titular cria um cliente e convida; a pessoa activa com o código e o convite fica «Activado»", async ({ page, browser, context }, info) => {
  const tag = `${info.project.name} ${Date.now().toString(36)}`;
  const company = `Mukumbi Eventos ${tag}`;
  const legal = `Mukumbi Eventos, Lda. ${tag}`;
  const email = `${uid("geral")}@exemplo.ao`;

  // «Clientes» no menu do titular.
  await page.goto("/admin");
  await expect(page.locator('a[href="/admin/clientes"]').first()).toHaveCount(1);

  await page.goto("/admin/clientes");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Clientes");
  await page.getByText("Novo cliente", { exact: true }).click();
  // A dica do campo faz parte do rótulo (nome acessível mais longo): pelo nome do campo.
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Criar cliente" }) });
  await form.locator('input[name="name"]').fill(company);
  await page.getByLabel("Nome legal (opcional)").fill(legal);
  await form.locator('input[name="email"]').fill(email);
  await page.getByLabel("Telefone (opcional)").fill("+244 923 000 000");
  // Sem o convite ao criar (a caixa vem marcada): convida-se depois, na ficha, como antes do ADR-047.
  await form.getByRole("checkbox", { name: /Enviar já o convite por e-mail/ }).uncheck();
  await expect(form.getByTestId("destino-convite")).toContainText("Sem convite agora");
  await page.getByRole("button", { name: "Criar cliente" }).click();
  await expect(page).toHaveURL(/\/admin\/clientes\/[^/?]+\?feito=criado$/);
  await expect(page.getByText(/^Cliente criado\./)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(legal);
  await noHorizontalScroll(page);
  const clientUrl = new URL(page.url()).pathname;

  // O e-mail do cliente vem preenchido no primeiro convite.
  await expect(page.getByLabel("E-mail da pessoa")).toHaveValue(email);
  await page.getByRole("button", { name: "Criar convite" }).click();
  const created = page.getByTestId("convite-criado");
  await expect(created).toBeVisible();
  const code = (await page.getByTestId("codigo-convite").innerText()).trim();
  expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const message = await page.getByLabel("Mensagem do convite").inputValue();
  expect(message).toContain(`em nome de ${legal}.`);
  expect(message).toContain("/cliente/entrar?separador=convite");
  expect(message).toContain(code);
  await noHorizontalScroll(page);

  // «Copiar mensagem» põe a mensagem inteira na área de transferência.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copiar mensagem" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Copiada." })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(message);

  // O código não fica na base em claro.
  const leaked = await withDb(async (db) => (await db.query(
    `SELECT 1 FROM "ClientInvitation" i WHERE i::text LIKE $1 UNION ALL SELECT 1 FROM "AuditLog" a WHERE a::text LIKE $1`, [`%${code.replaceAll("-", "")}%`])).rowCount);
  expect(leaked).toBe(0);

  // Na ficha: o convite em aberto.
  await page.reload();
  const row = page.getByTestId("convite").filter({ hasText: email });
  await expect(row).toContainText("À espera de activação");
  await expect(row.getByRole("button", { name: "Revogar" })).toBeVisible();

  // A pessoa activa com o código da mensagem e entra no portal.
  const client = await anonymousActivation(browser, info, 60);
  await client.page.getByLabel("Código de convite").fill(code);
  await client.page.getByRole("button", { name: "Validar código" }).click();
  await expect(client.page.getByText("Código validado")).toBeVisible();
  await expect(client.page.getByText(legal)).toBeVisible();
  await client.page.getByLabel("O seu nome").fill("Teresa Exemplo");
  await client.page.getByLabel("Crie a sua palavra-passe", { exact: true }).fill(PASSWORD);
  await client.page.getByLabel(/Li e aceito os/).check();
  await client.page.getByRole("button", { name: "Activar e entrar" }).click();
  await expect(client.page).toHaveURL(/\/cliente$/);
  await expect(client.page.getByRole("heading", { level: 1 })).toContainText("Teresa");
  await client.context.close();

  // A equipa vê o convite «Activado» e a pessoa com acesso; a lista também.
  await page.goto(clientUrl);
  await expect(page.getByTestId("convite").filter({ hasText: email })).toContainText("Activado");
  await expect(page.getByTestId("convite").filter({ hasText: email }).getByRole("button", { name: "Revogar" })).toHaveCount(0);
  await expect(page.getByText("Teresa Exemplo")).toBeVisible();
  await page.goto(`/admin/clientes?q=${encodeURIComponent(company)}`);
  // A lista mostra o nome legal quando existe; a pesquisa encontra também pelo nome da equipa.
  await expect(page.getByRole("link").filter({ hasText: legal })).toContainText("1 pessoa com acesso");
  await noHorizontalScroll(page);
});

test("criar com «Enviar já o convite»: o link com o código no fragmento abre a activação já validada (ADR-047)", async ({ page, browser }, info) => {
  const tag = `${info.project.name} ${Date.now().toString(36)}`;
  const company = `Kianda Produções ${tag}`;
  const email = `${uid("kianda")}@exemplo.ao`;

  await page.goto("/admin/clientes");
  await page.getByText("Novo cliente", { exact: true }).click();
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Criar cliente" }) });
  const box = form.getByRole("checkbox", { name: /Enviar já o convite por e-mail/ });
  await expect(box).toBeChecked();
  await form.locator('input[name="name"]').fill(company);
  await form.locator('input[name="email"]').fill(email);
  // A frase por baixo da caixa diz para onde vai o convite.
  await expect(form.getByTestId("destino-convite")).toContainText(`O convite vai para ${email}`);
  await noHorizontalScroll(page);
  await page.getByRole("button", { name: "Criar cliente" }).click();

  // No e2e o envio de e-mails não está configurado: o cliente e o convite ficam e o código aparece uma vez.
  const created = page.getByTestId("convite-criado");
  await expect(created).toContainText(`Cliente ${company} criado e convite feito.`);
  await expect(created).toContainText("O envio de e-mails ainda não está configurado");
  const code = (await page.getByTestId("codigo-convite").innerText()).trim();
  expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  // Nada pessoal no endereço da equipa.
  expect(page.url()).not.toContain(email);
  await noHorizontalScroll(page);
  await page.getByRole("link", { name: "Abrir a ficha do cliente" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(company);
  await expect(page.getByTestId("convite").filter({ hasText: email })).toContainText("À espera de activação");
  const clientUrl = new URL(page.url()).pathname;

  // A pessoa abre o link do botão do e-mail. Tudo o que o browser pede fica registado: o código não pode ir em nenhum.
  const anon = await anonymousPage(browser, info, 80);
  const sent: string[] = [];
  // O que vai pela rede é o endereço sem o fragmento (o Playwright mostra-o, mas o browser não o envia) e o Referer.
  anon.context.on("request", (r) => {
    const url = new URL(r.url());
    url.hash = "";
    sent.push(`${url.href} ${r.headers()["referer"] ?? ""}`);
  });

  // Um código errado no link: a página diz que é inválido e apaga-o da barra.
  await anon.page.goto("/cliente/entrar?separador=convite#codigo=AAAA-BBBB-CCCC");
  await expect(anon.page.locator("main").getByRole("alert")).toContainText(INVALID_CODE);
  await expect.poll(() => anon.page.evaluate(() => window.location.hash)).toBe("");

  await anon.page.goto(`/cliente/entrar?separador=convite#codigo=${code}`);
  await expect(anon.page.getByText("Código validado")).toBeVisible();
  await expect(anon.page.getByText(company)).toBeVisible();
  // O código sai da barra de endereço logo que é lido.
  expect(await anon.page.evaluate(() => window.location.hash)).toBe("");
  expect(anon.page.url()).toMatch(/\/cliente\/entrar\?separador=convite$/);
  await noHorizontalScroll(anon.page);
  await anon.page.getByLabel("O seu nome").fill("Nzinga Exemplo");
  await anon.page.getByLabel("Crie a sua palavra-passe", { exact: true }).fill(PASSWORD);
  await anon.page.getByLabel(/Li e aceito os/).check();
  await anon.page.getByRole("button", { name: "Activar e entrar" }).click();
  await expect(anon.page).toHaveURL(/\/cliente$/);
  await expect(anon.page.getByRole("heading", { level: 1 })).toContainText("Nzinga");
  await anon.context.close();

  // O browser nunca enviou o código no endereço nem no Referer (vai só no corpo da validação, como quando se escreve).
  const plain = code.replaceAll("-", "");
  const inAddress = sent.filter((line) => line.includes(code) || line.includes(plain));
  expect(inAddress).toEqual([]);

  await page.goto(clientUrl);
  await expect(page.getByTestId("convite").filter({ hasText: email })).toContainText("Activado");
});

test("o financeiro e comercial convida e revoga, e o código revogado deixa de servir; a fotografia e conteúdo não vê clientes (403)", async ({ page, browser }, info) => {
  test.setTimeout(300_000);
  const tag = info.project.name;
  const org = env("E2E_ORG_ID");
  const clientId = uid("e2ecli");
  const company = `Construtora Horizonte ${tag} ${Date.now().toString(36)}`;
  await withDb((db) => db.query(`INSERT INTO "Client" (id, "organizationId", name, email, "updatedAt") VALUES ($1, $2, $3, $4, now())`, [clientId, org, company, `${uid("geral")}@exemplo.ao`]));

  const sales = await joinTeamAs(page, browser, info, "FINANCE_MANAGER", `Comercial clientes ${tag}`);
  const photographer = await joinTeamAs(page, browser, info, "CONTENT_MANAGER", `Fotógrafo clientes ${tag}`);

  // O financeiro e comercial: «Clientes» no menu, convida uma pessoa e revoga o convite.
  const s = sales.member;
  await s.goto("/admin");
  await expect(s.locator('a[href="/admin/clientes"]').first()).toHaveCount(1);
  await s.goto(`/admin/clientes/${clientId}`);
  await expect(s.getByRole("heading", { level: 1 })).toHaveText(company);
  const person = `${uid("pessoa")}@exemplo.ao`;
  await s.getByLabel("E-mail da pessoa").fill(person);
  await s.getByRole("button", { name: "Criar convite" }).click();
  await expect(s.getByTestId("convite-criado")).toBeVisible();
  const code = (await s.getByTestId("codigo-convite").innerText()).trim();
  await s.reload();
  const row = s.getByTestId("convite").filter({ hasText: person });
  await expect(row).toContainText(`por Comercial clientes ${tag}`);
  await row.getByRole("button", { name: "Revogar" }).click();
  await expect(s).toHaveURL(new RegExp(`/admin/clientes/${clientId}\\?feito=revogado$`));
  await expect(s.getByText("Convite revogado. O código deixou de funcionar.")).toBeVisible();
  await expect(s.getByTestId("convite").filter({ hasText: person })).toContainText("Revogado");

  // O código revogado já não serve.
  const outsider = await anonymousActivation(browser, info, 70);
  await outsider.page.getByLabel("Código de convite").fill(code);
  await outsider.page.getByRole("button", { name: "Validar código" }).click();
  await expect(outsider.page.locator("main").getByRole("alert")).toContainText(INVALID_CODE);
  await outsider.context.close();

  // A fotografia e conteúdo: sem a entrada no menu e 403 na lista e na ficha.
  const p = photographer.member;
  await p.goto("/admin");
  await expect(p.locator('a[href="/admin/clientes"]')).toHaveCount(0);
  for (const path of ["/admin/clientes", `/admin/clientes/${clientId}`]) {
    const res = await p.request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(403);
    expect(await res.text()).not.toContain(company);
  }
  await sales.context.close();
  await photographer.context.close();
});
