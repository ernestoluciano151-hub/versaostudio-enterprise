// Site público, SP-1 (ADR-029), no browser: endereços antigos num salto, páginas indexáveis com canónico,
// backoffice com `noindex`, robots, sitemap, imagem de partilha e navegação. Antes desta entrega, em
// produção (23/11): os 4 `.html` davam 404 e a página inicial tinha `noindex, nofollow`.
import { expect, test } from "@playwright/test";
import { LEGACY_REDIRECTS } from "../src/domain/content/legacy-redirects";
import { publicPages } from "../src/domain/content/seo";
import { SITE_URL } from "../src/domain/content/site";

test.describe("site público", () => {
  test("endereços do site antigo: um 301 directo para a página nova", async ({ request }) => {
    for (const r of LEGACY_REDIRECTS) {
      const res = await request.get(r.from, { maxRedirects: 0 });
      expect(res.status(), r.from).toBe(301);
      expect(new URL(res.headers()["location"] ?? "", "http://x").pathname, r.from).toBe(r.to);
      const target = await request.get(r.to, { maxRedirects: 0 });
      expect(target.status(), r.to).toBe(200);
    }
  });

  test("cada página pública: 200, título, canónico absoluto, indexável, Open Graph com imagem", async ({ page, request }) => {
    for (const p of publicPages()) {
      const res = await page.goto(p.path);
      expect(res?.status(), p.path).toBe(200);
      await expect(page).toHaveTitle(p.title);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", p.path === "/" ? SITE_URL : `${SITE_URL}${p.path}`);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
      await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", p.description);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.locator('meta[property="og:image"]').first(), p.path).toHaveAttribute("content", /\/opengraph-image/);
      const og = await page.locator('meta[property="og:image"]').first().getAttribute("content");
      const img = await request.get(new URL(og ?? "").pathname + new URL(og ?? "").search);
      expect(img.status(), og ?? "").toBe(200);
      expect(img.headers()["content-type"]).toContain("image/png");
      const jsonLd = await page.locator('script[type="application/ld+json"]').allTextContents();
      expect(jsonLd.length, p.path).toBeGreaterThan(0);
      for (const block of jsonLd) expect(() => JSON.parse(block)).not.toThrow();
    }
  });

  test("o backoffice continua fora do índice", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("/admin/entrar");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await context.close();
  });

  test("robots.txt e sitemap.xml", async ({ request }) => {
    const robots = await (await request.get("/robots.txt")).text();
    expect(robots).toContain("Disallow: /admin");
    expect(robots).toContain("Disallow: /api");
    expect(robots).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
    const sitemap = await (await request.get("/sitemap.xml")).text();
    for (const p of publicPages()) expect(sitemap).toContain(`<loc>${p.path === "/" ? `${SITE_URL}/` : `${SITE_URL}${p.path}`}</loc>`);
    expect(sitemap.match(/<loc>/g)).toHaveLength(publicPages().length);
  });

  test("IndexNow: o ficheiro da chave só com a chave; outra chave dá 404; robots e sitemap iguais", async ({ request }) => {
    const key = process.env.E2E_INDEXNOW_KEY ?? "";
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    const file = await request.get(`/${key}.txt`, { maxRedirects: 0 });
    expect(file.status()).toBe(200);
    expect(file.headers()["content-type"]).toBe("text/plain; charset=utf-8");
    expect(await file.text()).toBe(key);
    expect((await request.get(`/${"0".repeat(32)}.txt`, { maxRedirects: 0 })).status()).toBe(404);
    expect((await request.get(`/${key.toUpperCase()}.txt`, { maxRedirects: 0 })).status()).toBe(404);
    expect(await (await request.get("/robots.txt")).text()).not.toContain(key);
    expect((await (await request.get("/sitemap.xml")).text()).match(/<loc>/g)).toHaveLength(publicPages().length);
  });

  test("favicon e símbolo da marca: ICO, SVG e ícone da Apple servidos e declarados", async ({ page, request }) => {
    await page.goto("/");
    await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute("href", /^\/icon\.svg/);
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", /^\/apple-icon\.png/);
    for (const [path, type] of [["/favicon.ico", "image/x-icon"], ["/icon.svg", "image/svg+xml"], ["/apple-icon.png", "image/png"]] as const) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      expect(res.headers()["content-type"], path).toContain(type);
    }
    await expect(page.getByRole("banner").getByRole("link", { name: /^Versão Digital/ }).locator("svg")).toHaveAttribute("aria-hidden", "true");
  });

  // Regressão de 24/11: o logótipo oficial (mais largo) com a navegação completa a partir de 768 px fazia a
  // página inicial medir 876 px num ecrã de 768. Nenhuma largura pode ter scroll horizontal.
  test("sem scroll horizontal a 320, 375, 768, 1024 e 1280 px", async ({ page }) => {
    for (const width of [320, 375, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const p of publicPages()) {
        await page.goto(p.path);
        const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scroll, `${p.path} a ${width} px`).toBeLessThanOrEqual(width);
      }
    }
  });

  test("um serviço que não existe dá 404", async ({ request }) => {
    expect((await request.get("/servicos/nao-existe")).status()).toBe(404);
  });

  test("da página inicial a um serviço e ao WhatsApp", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: /Ver detalhes de Fotografia Profissional/ }).click();
    await expect(page).toHaveURL(/\/servicos\/fotografia$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Fotografia Profissional");
    await expect(page.getByRole("main").getByRole("link", { name: "Orçamento urgente no WhatsApp", exact: true }).first()).toHaveAttribute("href", /^https:\/\/wa\.me\/244939183513\?text=.*urgente%20para%20fotografia/);
    await page.getByText("Em quanto tempo recebo as fotos editadas?").click();
    await expect(page.getByText(/A entrega padrão é em 5 dias úteis/)).toBeVisible();
  });

  // SP-3 (pedido do responsável, 24/11): «Pedir orçamento» leva ao formulário; ao lado, «Orçamento urgente»
  // abre o WhatsApp com a mensagem escrita. O pedido chega à lista do backoffice.
  test("pedido de orçamento: do pacote ao formulário, com o urgente ao lado, até ao backoffice", async ({ page }, info) => {
    const name = `Cliente E2E ${info.project.name} ${Date.now().toString(36)}`;
    // Um endereço por dispositivo, como o Nginx escreveria: o limite é por IP (5 por hora).
    await page.setExtraHTTPHeaders({ "X-Real-IP": `198.51.100.${["desktop", "tablet", "telemovel"].indexOf(info.project.name) + 10}` });
    await page.goto("/servicos/fotografia");
    await page.getByRole("link", { name: "Pedir orçamento do pacote Meia Jornada" }).click();
    await expect(page).toHaveURL(/\/contacto\?servico=fotografia&pacote=Meia\+Jornada#pedido$/);
    await expect(page.getByLabel("Serviço")).toHaveValue("fotografia");
    await expect(page.getByLabel("Pacote (opcional)")).toHaveValue("Meia Jornada");
    await expect(page.getByRole("link", { name: "Orçamento urgente no WhatsApp" })).toHaveAttribute(
      "href", "https://wa.me/244939183513?text=" + encodeURIComponent("Olá Versão Digital! Preciso de um orçamento urgente para fotografia, pacote Meia Jornada."),
    );

    // Telefone curto: o servidor recusa e o que foi escrito fica no formulário (sem o reset do React 19).
    await page.getByLabel("Nome").fill(name);
    await page.getByLabel("Telefone ou WhatsApp").fill("12345");
    await page.getByLabel("O que precisa?").fill("Sessão de família em Dezembro, em Luanda.");
    await page.getByRole("checkbox", { name: /Autorizo a Versão Digital/ }).check();
    await page.waitForTimeout(3_200);
    await page.getByRole("button", { name: "Enviar pedido" }).click();
    await expect(page.getByText(/Escreva um telefone com indicativo/)).toBeVisible();
    await expect(page.getByLabel("Nome")).toHaveValue(name);
    await expect(page.getByLabel("Telefone ou WhatsApp")).toHaveAttribute("aria-invalid", "true");

    await page.getByLabel("Telefone ou WhatsApp").fill("+244 923 456 789");
    await page.getByRole("button", { name: "Enviar pedido" }).click();
    await expect(page.getByRole("status").getByText("Pedido enviado")).toBeVisible();

    await page.goto("/admin/leads");
    const card = page.getByRole("listitem").filter({ hasText: name });
    await expect(card).toContainText("Fotografia · Meia Jornada");
    await expect(card).toContainText("Sessão de família em Dezembro");
    await expect(card).toContainText("Novo");
  });

  test("pedido de orçamento: um robô que preenche a armadilha não chega ao backoffice", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "uma vez chega");
    const name = `Robô E2E ${Date.now().toString(36)}`;
    await page.setExtraHTTPHeaders({ "X-Real-IP": "198.51.100.99" });
    await page.goto("/contacto?servico=outro#pedido");
    await page.getByLabel("Nome").fill(name);
    await page.getByLabel("Telefone ou WhatsApp").fill("923456789");
    await page.getByLabel("O que precisa?").fill("Mensagem automática de teste.");
    await page.getByRole("checkbox", { name: /Autorizo/ }).check();
    await page.locator("#website").fill("https://spam.example", { force: true });
    await page.waitForTimeout(3_200);
    await page.getByRole("button", { name: "Enviar pedido" }).click();
    await expect(page.getByRole("status").getByText("Pedido enviado")).toBeVisible();
    await page.goto("/admin/leads");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pedidos de orçamento");
    await expect(page.getByText(name)).toHaveCount(0);
  });
});
