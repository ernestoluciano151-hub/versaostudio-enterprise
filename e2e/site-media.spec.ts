// Média do site público (ADR-043 D6, pedido do responsável a 01/12), no browser: o vídeo arranca sem som quando
// entra no ecrã, pausa quando sai, só um toca de cada vez, o som só liga com um toque e tocar no vídeo pausa.
// Usa a página de desenvolvimento /dev/media, com ficheiros de teste servidos pela própria aplicação (em
// produção a página é 404 e a média vem do R2). Os ficheiros são WebM: o Chromium dos testes não lê H.264.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { SITE_MEDIA, SITE_MEDIA_ORIGIN } from "../src/domain/content/media";

const A = '[data-site-video="dev-video-a"]';
const B = '[data-site-video="dev-video-b"]';

/** Regista os pedidos de vídeo feitos pela página. */
function watchVideoRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (/\.(webm|mp4)$/.test(path)) seen.push(path);
  });
  return seen;
}

const center = (target: Locator) => target.evaluate((el) => el.scrollIntoView({ block: "center" }));
const video = (target: Locator) => target.locator("video");

test.describe("média do site (ADR-043)", () => {
  test("o vídeo não é pedido antes de aparecer; arranca sem som ao entrar no ecrã e pausa ao sair; só um toca", async ({ page }) => {
    const requests = watchVideoRequests(page);
    await page.goto("/dev/media");
    const a = page.locator(A);
    const b = page.locator(B);
    await expect(a).toHaveAttribute("data-playing", "false");
    await page.waitForTimeout(1500);
    expect(requests, "nenhum vídeo pedido com os dois fora do ecrã").toEqual([]);

    await center(a);
    await expect(a).toHaveAttribute("data-playing", "true");
    expect(await video(a).evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
    expect(await video(a).evaluate((v: HTMLVideoElement) => v.loop)).toBe(true);
    await expect(b).toHaveAttribute("data-playing", "false");
    expect(requests.some((p) => p.includes("/dev-video-a/"))).toBe(true);
    expect(requests.some((p) => p.includes("/dev-video-b/")), "o vídeo B ainda não foi pedido").toBe(false);
    // A versão certa para o ecrã: a leve até 767 px de largura, a grande acima disso.
    const narrow = (page.viewportSize()?.width ?? 0) <= 767;
    expect(await video(a).evaluate((v: HTMLVideoElement) => v.currentSrc)).toContain(narrow ? "/mobile-" : "/desktop-");

    await center(b);
    await expect(b).toHaveAttribute("data-playing", "true");
    await expect(a).toHaveAttribute("data-playing", "false");
    expect(await video(a).evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  });

  test("o som só liga com um toque; tocar no vídeo pausa e retoma", async ({ page }) => {
    await page.goto("/dev/media");
    const a = page.locator(A);
    await center(a);
    await expect(a).toHaveAttribute("data-playing", "true");

    const sound = a.getByRole("button", { name: "Ligar o som" });
    await expect(sound).toHaveAttribute("aria-pressed", "false");
    await sound.click();
    expect(await video(a).evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
    await expect(a.getByRole("button", { name: "Desligar o som" })).toHaveAttribute("aria-pressed", "true");
    await a.getByRole("button", { name: "Desligar o som" }).click();
    expect(await video(a).evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
    // O vídeo B não tem som: não mostra o botão.
    await expect(page.locator(B).getByRole("button", { name: /^(Ligar|Desligar) o som$/ })).toHaveCount(0);

    await a.getByRole("button", { name: /^Pausar o vídeo/ }).click();
    await expect(a).toHaveAttribute("data-playing", "false");
    // Pausado pela pessoa: não volta a tocar sozinho enquanto estiver no ecrã.
    await page.waitForTimeout(1500);
    await expect(a).toHaveAttribute("data-playing", "false");
    await a.getByRole("button", { name: /^Reproduzir o vídeo/ }).click();
    await expect(a).toHaveAttribute("data-playing", "true");
  });

  test("com «reduzir animações», nada toca sozinho: fica a capa com o botão de reproduzir", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const requests = watchVideoRequests(page);
    await page.goto("/dev/media");
    const a = page.locator(A);
    await center(a);
    await page.waitForTimeout(1500);
    await expect(a).toHaveAttribute("data-playing", "false");
    expect(requests, "nenhum vídeo pedido sem a pessoa tocar").toEqual([]);
    await expect(a.locator("img")).toBeVisible();

    await a.getByRole("button", { name: /^Reproduzir o vídeo/ }).click();
    await expect(a).toHaveAttribute("data-playing", "true");
    expect(await video(a).evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
  });

  test("o vídeo completo abre com um toque, com controlos e som, e os excertos esperam", async ({ page }) => {
    await page.goto("/dev/media");
    const a = page.locator(A);
    await center(a);
    await expect(a).toHaveAttribute("data-playing", "true");
    await a.getByRole("button", { name: "Ver o vídeo completo" }).click();
    await expect.poll(() => video(a).evaluate((v: HTMLVideoElement) => v.currentSrc)).toContain("/full-");
    await expect(a).toHaveAttribute("data-playing", "true");
    expect(await video(a).evaluate((v: HTMLVideoElement) => ({ controls: v.controls, muted: v.muted, loop: v.loop }))).toEqual({ controls: true, muted: false, loop: false });
    await expect(a.getByRole("button")).toHaveCount(0);

    const b = page.locator(B);
    await center(b);
    await page.waitForTimeout(1500);
    await expect(b, "o excerto não arranca por cima do vídeo completo").toHaveAttribute("data-playing", "false");
    await video(a).evaluate((v: HTMLVideoElement) => v.pause());
    await expect(b).toHaveAttribute("data-playing", "true");
  });

  test("a fotografia escolhe a largura pelo ecrã, com texto alternativo e dimensões", async ({ page }) => {
    await page.goto("/dev/media");
    const photo = page.getByRole("img", { name: "Fotografia de teste: um gradiente de cores" });
    await expect(photo).toBeVisible();
    await expect(photo).toHaveAttribute("width", "1600");
    await expect(photo).toHaveAttribute("height", "1066");
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    expect(await photo.evaluate((img: HTMLImageElement) => img.currentSrc)).toMatch(/\/dev-foto\/w(480|960|1600)-[0-9a-f]+\.webp$/);
  });

  test("a página inicial só pede ao subdomínio da média ficheiros que estão no catálogo", async ({ page }) => {
    const files = new Set(SITE_MEDIA.flatMap((i) => (i.kind === "photo" ? i.variants : [i.poster, i.mobile, i.desktop, ...(i.full ? [i.full] : [])]).map((f) => `${SITE_MEDIA_ORIGIN}/${f.file}`)));
    const asked: string[] = [];
    page.on("request", (r) => {
      if (r.url().startsWith(SITE_MEDIA_ORIGIN)) asked.push(r.url());
    });
    // Os pedidos à média real não saem daqui: os testes não dependem do R2.
    await page.route(`${SITE_MEDIA_ORIGIN}/**`, (route) => route.abort());
    await page.goto("/");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(1000);
    for (const url of asked) expect(files.has(url), url).toBe(true);
    if (SITE_MEDIA.length === 0) await expect(page.locator("[data-site-video]")).toHaveCount(0);
  });
});
