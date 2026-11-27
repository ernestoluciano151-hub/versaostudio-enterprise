// Logótipo oficial (os 3 cubos dourados assimétricos) e favicon. Pedido do responsável a 24/11, com o prompt
// «logótipo adaptativo»: a geometria nunca muda — quadrado grande em baixo à esquerda, lateral em baixo à
// direita alinhado pela base, superior por cima da junção. Fonte do favicon: src/app/icon.svg; o ICO e o PNG
// da Apple são gerados a partir dele.
import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrandLogo, type LogoVariant } from "@/components/brand/BrandLogo";
import { SiteFooter, SiteHeader } from "@/app/(public)/_components/site-chrome";
import { AuthShell } from "@/app/admin/_components/ui";

const file = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url));
const PNG = "89504e470d0a1a0a";

type Box = { x: number; y: number; w: number; h: number };
function cubes(svg: string): Record<string, Box> {
  const out: Record<string, Box> = {};
  for (const m of svg.matchAll(/<rect ([^>]*?)\/?>/g)) {
    const a = m[1]!;
    const cube = /data-cube="(\w+)"/.exec(a)?.[1];
    if (!cube) continue;
    const n = (k: string) => Number(new RegExp(`\\b${k}="([\\d.]+)"`).exec(a)![1]);
    out[cube] = { x: n("x"), y: n("y"), w: n("width"), h: n("height") };
  }
  return out;
}

/** A regra de ouro: as posições relativas dos três cubos. */
function expectOfficialGeometry(svg: string) {
  const { base, lateral, superior } = cubes(svg);
  expect(base && lateral && superior, "três cubos").toBeTruthy();
  // tamanhos: grande > lateral > superior (no favicon simplificado, lateral e superior quase iguais)
  expect(base!.w).toBeGreaterThan(lateral!.w);
  expect(base!.w).toBeGreaterThan(superior!.w);
  // lateral à direita da base, alinhado pela base (±2)
  expect(lateral!.x).toBeGreaterThan(base!.x + base!.w - 1);
  expect(Math.abs(lateral!.y + lateral!.h - (base!.y + base!.h))).toBeLessThanOrEqual(2);
  // superior acima dos dois e por cima da junção: começa antes do fim da base e acaba depois do início do lateral
  expect(superior!.y + superior!.h).toBeLessThanOrEqual(base!.y);
  expect(superior!.x).toBeLessThan(base!.x + base!.w);
  expect(superior!.x + superior!.w).toBeGreaterThan(lateral!.x);
  // ligeiramente à direita: o centro do superior fica à direita do centro da base
  expect(superior!.x + superior!.w / 2).toBeGreaterThan(base!.x + base!.w / 2);
}

const render = (variant: LogoVariant) => renderToStaticMarkup(createElement(BrandLogo, { variant }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("logótipo oficial (BrandLogo)", () => {
  it("as quatro variantes têm a geometria oficial dos 3 cubos", () => {
    for (const v of ["full", "header", "icon", "watermark"] as const) expectOfficialGeometry(render(v));
  });

  it("materiais: gradiente dourado oficial e borda reflexiva", () => {
    const svg = render("icon");
    for (const c of ["#fcedc2", "#e8be63", "#b8862a", "#805615", "#f0c96a"]) expect(svg, c).toContain(c);
  });

  it("o símbolo é decorativo; o nome fica em texto (maiúsculas por CSS)", () => {
    const html = render("header");
    expect(html).toMatch(/<svg [^>]*aria-hidden="true"/);
    expect(html).toContain("uppercase");
  });

  it("só o nome, sem assinatura nem enfeites por baixo (pedido do responsável, 24/11)", () => {
    for (const v of ["full", "header"] as const) expect(text(render(v)), v).toBe("Versão Digital");
    expect(render("full"), "sem o traço dourado por baixo do nome").not.toContain("h-px");
    const pages = [renderToStaticMarkup(createElement(SiteHeader)), renderToStaticMarkup(createElement(SiteFooter)), renderToStaticMarkup(AuthShell({ title: "Entrar", children: null }))];
    for (const html of pages) expect(html).not.toMatch(/Agência de marketing/i);
  });

  it("dois logótipos na mesma página não partilham ids de gradiente", () => {
    const html = renderToStaticMarkup(createElement("div", null, createElement(BrandLogo, { variant: "header" }), createElement(BrandLogo, { variant: "watermark" })));
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBe(6);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("a variante completa não traz um h1 (cada página tem o seu)", () => {
    expect(render("full")).not.toMatch(/<h[1-6]/);
  });

  it("onde aparece: cabeçalho e rodapé do site, entrada do backoffice", () => {
    expect(renderToStaticMarkup(createElement(SiteHeader))).toMatch(/<a [^>]*href="\/"[^>]*><span[^>]*><svg [^>]*aria-hidden="true"/);
    const footer = renderToStaticMarkup(createElement(SiteFooter));
    expect(footer).toContain("opacity-15");
    expectOfficialGeometry(footer);
    const shell = renderToStaticMarkup(AuthShell({ title: "Entrar", children: null }));
    expectOfficialGeometry(shell);
    expect(shell.match(/<h1/g)).toHaveLength(1);
    // Desde a ADR-034 (Fase 1) a moldura do painel está no AdminShell: no menu lateral e na barra do telemóvel.
    expect(readFileSync(new URL("../../src/app/admin/_components/shell/AdminShell.tsx", import.meta.url), "utf8").match(/<BrandLogo variant="header" \/>/g)).toHaveLength(2);
    expect(readFileSync(new URL("../../src/app/admin/(painel)/layout.tsx", import.meta.url), "utf8")).toContain("<AdminShell");
  });
});

describe("favicon", () => {
  it("SVG: só o símbolo (sem texto) sobre o squircle espresso, com a geometria oficial", () => {
    const svg = file("src/app/icon.svg").toString();
    expect(svg).toMatch(/<rect width="64" height="64" rx="14" fill="#1a1208"\/>/);
    expectOfficialGeometry(svg);
    expect(svg.replace(/<title>.*?<\/title>/, "")).not.toMatch(/<text/);
  });

  it("favicon.ico com 16, 32, 48 e 64 px, cada um em PNG", () => {
    const ico = file("src/app/favicon.ico");
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    const n = ico.readUInt16LE(4);
    const sizes: number[] = [];
    for (let i = 0; i < n; i++) {
      const e = 6 + 16 * i;
      sizes.push(ico.readUInt8(e));
      const offset = ico.readUInt32LE(e + 12);
      expect(ico.subarray(offset, offset + 8).toString("hex")).toBe(PNG);
      expect(offset + ico.readUInt32LE(e + 8)).toBeLessThanOrEqual(ico.length);
    }
    expect(sizes).toEqual([16, 32, 48, 64]);
  });

  it("ícone da Apple: PNG 180×180", () => {
    const png = file("src/app/apple-icon.png");
    expect(png.subarray(0, 8).toString("hex")).toBe(PNG);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([180, 180]);
  });

  it("só no app/ (convenção do Next): nada em public/ que o sobreponha", () => {
    for (const f of ["public/favicon.ico", "public/favicon.svg", "public/icon.svg", "public/apple-icon.png"]) expect(existsSync(new URL(`../../${f}`, import.meta.url)), f).toBe(false);
  });
});
