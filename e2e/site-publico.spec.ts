// Site público, SP-1 (ADR-029), no browser: endereços antigos num salto, páginas indexáveis com canónico,
// backoffice com `noindex`, robots, sitemap, imagem de partilha e navegação. Antes desta entrega, em
// produção (23/11): os 4 `.html` davam 404 e a página inicial tinha `noindex, nofollow`.
import { expect, test } from "@playwright/test";
import { DEPARTMENTS, FOOTER_MAILBOXES, SERVICE_CONTACTS, STUDIO_BOOKING, TEAM, mailboxAddress, mailtoHref } from "../src/domain/content/contacts";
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
    expect(robots).toContain("Disallow: /cliente");
    expect(robots).toContain("Disallow: /dev");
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

  test("contactos (ADR-044): o HTML do servidor só leva o geral@; as outras caixas são montadas no browser", async ({ page, request, browser }) => {
    const addresses = (html: string) => [...new Set(html.match(/[a-z]+@versaodigitallda\.com/g) ?? [])].sort();
    // O que um colhedor de endereços lê: só o geral@ (e, na Página Inicial, as 3 caixas do JSON-LD).
    const contact = await (await request.get("/contacto")).text();
    expect(addresses(contact)).toEqual([mailboxAddress("geral")]);
    expect(contact.match(/mailto:[a-z]+/g)?.every((m) => m === "mailto:geral")).toBe(true);
    expect(contact).toContain("suporte (arroba) versaodigitallda.com");
    const home = await (await request.get("/")).text();
    expect(addresses(home)).toEqual(["comercial", "financas", "geral", "suporte"].map((u) => `${u}@versaodigitallda.com`));
    for (const slug of Object.keys(SERVICE_CONTACTS)) {
      expect(addresses(await (await request.get(`/servicos/${slug}`)).text()), slug).toEqual([mailboxAddress("geral")]);
    }

    // No browser: os 8 cartões, cada um com o mailto e o assunto escrito.
    await page.goto("/contacto");
    const section = page.locator("#departamentos");
    await expect(section.getByRole("heading", { level: 2 })).toHaveText("Fale com a equipa certa");
    await expect(section.getByRole("link", { name: mailboxAddress("geral") })).toHaveAttribute("href", `mailto:${mailboxAddress("geral")}`);
    await expect(section.getByRole("link", { name: "Falar no WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/244939183513/);
    const cards = section.getByRole("list", { name: "Departamentos" }).getByRole("listitem");
    await expect(cards).toHaveCount(DEPARTMENTS.length);
    for (const [i, d] of DEPARTMENTS.entries()) {
      await expect(cards.nth(i).getByRole("heading", { level: 3 }), d.title).toHaveText(d.title);
      await expect(cards.nth(i).getByRole("link"), d.title).toHaveAttribute("href", mailtoHref(d.mailbox, { subject: d.subject }));
      await expect(cards.nth(i).getByRole("link"), d.title).toHaveText(mailboxAddress(d.mailbox));
    }
    await expect(cards.first().getByRole("link")).toHaveAttribute("href", "mailto:suporte@versaodigitallda.com?subject=Pedido%20de%20suporte%20-%20Site");

    // Rodapé: geral@, a morada completa e a linha discreta.
    const footer = page.getByRole("contentinfo");
    await expect(footer.getByRole("link", { name: mailboxAddress("geral") })).toBeVisible();
    await expect(footer).toContainText("Luanda-Maianga, Bairro Cassenda, Rua N2, Casa N55, Luanda, Angola");
    const others = footer.getByRole("list", { name: "Outros contactos por e-mail" }).getByRole("link");
    await expect(others).toHaveText(FOOTER_MAILBOXES.map(mailboxAddress));

    // Páginas de serviço, estúdio e equipa.
    for (const [slug, link] of Object.entries(SERVICE_CONTACTS)) {
      await page.goto(`/servicos/${slug}`);
      await expect(page.getByRole("link", { name: new RegExp(`^${link.label}`) }), slug).toHaveAttribute("href", mailtoHref(link.mailbox, { subject: link.subject }));
    }
    await page.goto("/");
    await expect(page.locator("#podcast").getByRole("link", { name: /^Reservar estúdio/ })).toHaveAttribute("href", mailtoHref(STUDIO_BOOKING.mailbox, { subject: STUDIO_BOOKING.subject }));
    const about = page.locator("#sobre");
    for (const person of TEAM) {
      const card = about.getByRole("listitem").filter({ hasText: person.name });
      await expect(card, person.name).toContainText(person.title);
      await expect(card.getByRole("link"), person.name).toHaveText(mailboxAddress(person.mailbox));
    }
    const org = JSON.parse((await page.locator('script[type="application/ld+json"]').first().textContent()) ?? "{}") as { contactPoint: { contactType: string; email: string; areaServed: string; availableLanguage: string }[] };
    expect(org.contactPoint.map((c) => [c.contactType, c.email, c.areaServed, c.availableLanguage])).toEqual([
      ["customer support", mailboxAddress("suporte"), "AO", "pt"], ["sales", mailboxAddress("comercial"), "AO", "pt"], ["billing support", mailboxAddress("financas"), "AO", "pt"],
    ]);

    // Sem JavaScript: o texto lê-se e não há ligação para as outras caixas.
    const plain = await browser.newContext({ javaScriptEnabled: false, baseURL: new URL(page.url()).origin });
    const noJs = await plain.newPage();
    await noJs.goto("/contacto");
    await expect(noJs.locator("#departamentos")).toContainText("suporte (arroba) versaodigitallda.com");
    await expect(noJs.locator('#departamentos a[href^="mailto:"]')).toHaveCount(1);
    await plain.close();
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
    await expect(page.getByText(/a entrega padrão é em 5 dias úteis/)).toBeVisible();
  });

  // ADR-045: a fotografia mostra os preços que o responsável deu a 02/12, em dois blocos, com os extras, a taxa
  // de urgência e a nota do IVA. Os outros serviços continuam «A Negociar».
  test("preços da fotografia (ADR-045): estúdio e eventos, extras, nota do IVA e ofertas no JSON-LD", async ({ page }) => {
    await page.goto("/servicos/fotografia");
    const studio = page.getByRole("region", { name: "Fotografia de Estúdio" });
    for (const [pkg, price] of [["Estúdio Mini", "Kz 4.000"], ["Estúdio Essencial", "Kz 14.500"], ["Estúdio Premium", "Kz 25.000"]] as const) {
      await expect(studio.locator(`[data-package="${pkg}"]`)).toContainText(price);
    }
    await expect(studio.getByText("Entrega urgente: taxa de Kz 3.000.")).toBeVisible();
    await expect(studio.getByText("Valores sem IVA.")).toBeVisible();

    const events = page.getByRole("region", { name: "Fotografia de Eventos" });
    for (const [pkg, price] of [["Eventos Mini", "Kz 120.000"], ["Eventos Essencial", "Kz 180.000"], ["Eventos Premium", "Kz 250.000"]] as const) {
      await expect(events.locator(`[data-package="${pkg}"]`)).toContainText(price);
    }
    await expect(events.getByText("Vídeo: Desde Kz 90.000")).toBeVisible();
    await expect(events.getByText("Álbum digital, 20 páginas: Kz 80.000")).toBeVisible();
    await expect(events.getByText("Álbum digital, 30 páginas: Kz 110.000")).toBeVisible();
    await expect(events.getByText("Valores sem IVA.")).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText("A Negociar");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

    const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
    const service = blocks.map((b) => JSON.parse(b) as { "@type": string; offers?: { name: string; price: string; priceCurrency: string }[] }).find((b) => b["@type"] === "Service");
    expect(service?.offers?.map((o) => `${o.name} ${o.price} ${o.priceCurrency}`)).toEqual([
      "Fotografia de Estúdio: Mini 4000 AOA", "Fotografia de Estúdio: Essencial 14500 AOA", "Fotografia de Estúdio: Premium 25000 AOA",
      "Fotografia de Eventos: Mini 120000 AOA", "Fotografia de Eventos: Essencial 180000 AOA", "Fotografia de Eventos: Premium 250000 AOA",
    ]);

    await page.goto("/servicos/videoclipes");
    await expect(page.getByRole("main").getByText("A Negociar")).toHaveCount(3);
    await expect(page.getByRole("main")).not.toContainText("Kz");
  });

  // SP-3 (pedido do responsável, 24/11): «Pedir orçamento» leva ao formulário; ao lado, «Orçamento urgente»
  // abre o WhatsApp com a mensagem escrita. O pedido chega à lista do backoffice.
  test("pedido de orçamento: do pacote ao formulário, com o urgente ao lado, até ao backoffice", async ({ page }, info) => {
    const name = `Cliente E2E ${info.project.name} ${Date.now().toString(36)}`;
    // Um endereço por dispositivo, como o Nginx escreveria: o limite é por IP (5 por hora).
    await page.setExtraHTTPHeaders({ "X-Real-IP": `198.51.100.${["desktop", "tablet", "telemovel"].indexOf(info.project.name) + 10}` });
    await page.goto("/servicos/fotografia");
    await page.getByRole("link", { name: "Pedir orçamento do pacote Eventos Essencial" }).click();
    await expect(page).toHaveURL(/\/contacto\?servico=fotografia&pacote=Eventos\+Essencial#pedido$/);
    await expect(page.getByLabel("Serviço")).toHaveValue("fotografia");
    await expect(page.getByLabel("Pacote (opcional)")).toHaveValue("Eventos Essencial");
    await expect(page.getByRole("link", { name: "Orçamento urgente no WhatsApp" })).toHaveAttribute(
      "href", "https://wa.me/244939183513?text=" + encodeURIComponent("Olá Versão Digital! Preciso de um orçamento urgente para fotografia profissional, pacote Eventos Essencial."),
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
    await expect(card).toContainText("Fotografia Profissional · Eventos Essencial");
    await expect(card).toContainText("Sessão de família em Dezembro");
    await expect(card).toContainText("Novo");
  });

  // ADR-042 (Fase 2): a Página Inicial com as secções do Stitch, o menu para as secções e o formulário
  // #orcamento com o NIF e a faixa de orçamento, até ao backoffice. Em `next dev` os exemplos aparecem (D4);
  // que não aparecem em produção prova-o o build (tests/ui/site-nav.test.ts e o relatório da fase).
  test("página inicial: secções, menu e pedido com NIF e orçamento até ao backoffice", async ({ page }, info) => {
    const name = `Empresa E2E ${info.project.name} ${Date.now().toString(36)}`;
    await page.setExtraHTTPHeaders({ "X-Real-IP": `198.51.100.${["desktop", "tablet", "telemovel"].indexOf(info.project.name) + 20}` });
    await page.goto("/");
    for (const id of ["inicio", "sobre", "servicos", "metodo", "portal", "podcast", "orcamento", "contactos"]) {
      await expect(page.locator(`#${id}`), id).toHaveCount(1);
    }
    // No telemóvel as duas ligações estão escondidas (botão só a partir de 768 px, a outra dentro do menu fechado).
    await expect(page.locator('header a[href="/cliente/entrar"]')).toHaveCount(2);
    await expect(page.getByRole("contentinfo")).toContainText("NIF 5002174308");

    // Do cartão do drone ao formulário, já com o serviço escolhido.
    await page.getByRole("link", { name: "Pedir orçamento de Imagens Aéreas com Drone" }).click();
    await expect(page).toHaveURL(/\/\?servico=drone#orcamento$/);
    await expect(page.getByLabel("Serviço")).toHaveValue("drone");

    await page.getByLabel("Nome").fill(name);
    await page.getByLabel("Telefone ou WhatsApp").fill("+244 923 456 780");
    await page.getByLabel("Orçamento estimado (opcional)").selectOption("5m-15m");
    await page.getByLabel("NIF (opcional)").fill("123");
    await page.getByLabel("O que precisa?").fill("Imagens aéreas de uma obra em Talatona.");
    await page.getByRole("checkbox", { name: /Autorizo a Versão Digital/ }).check();
    await page.waitForTimeout(3_200);
    await page.getByRole("button", { name: "Enviar pedido" }).click();
    await expect(page.getByText(/O NIF tem 10 dígitos/)).toBeVisible();
    await page.getByLabel("NIF (opcional)").fill("541 700 0000");
    await page.getByRole("button", { name: "Enviar pedido" }).click();
    await expect(page.getByRole("status").getByText("Pedido enviado")).toBeVisible();

    await page.goto("/admin/leads");
    const card = page.getByRole("listitem").filter({ hasText: name });
    await expect(card).toContainText("Imagens Aéreas com Drone");
    await expect(card).toContainText("NIF: 5417000000");
    await expect(card).toContainText("Orçamento: Kz 5.000.000 a Kz 15.000.000");
  });

  test("página inicial no telemóvel: o menu leva à secção e fecha", async ({ page }, info) => {
    test.skip(info.project.name !== "telemovel", "só no telemóvel");
    await page.goto("/");
    await page.getByText("Menu", { exact: true }).click();
    await page.getByRole("navigation", { name: "Principal (telemóvel)" }).getByRole("link", { name: "Podcast" }).click();
    await expect(page).toHaveURL(/#podcast$/);
    await expect(page.getByRole("navigation", { name: "Principal (telemóvel)" })).toBeHidden();
    await expect(page.getByRole("heading", { name: "Versão de Negócios Podcast" })).toBeInViewport();
  });

  test("pedido de orçamento: um robô que preenche a armadilha não chega ao backoffice", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "uma vez chega");
    const name = `Robô E2E ${Date.now().toString(36)}`;
    await page.setExtraHTTPHeaders({ "X-Real-IP": "198.51.100.99" });
    await page.goto("/contacto?servico=fotografia#pedido");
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
