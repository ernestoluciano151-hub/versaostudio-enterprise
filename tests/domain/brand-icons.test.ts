// Símbolo da marca (3 cubos dourados em degrau) e favicon. Pedido do responsável a 24/11: manter o logótipo
// dos 3 cubos e configurar o favicon. Fonte única: src/app/icon.svg; o ICO e o PNG da Apple são gerados a
// partir dele (docs/QUALITY-ASSURANCE.md, SP-2).
import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrandMark, SiteHeader } from "@/app/(public)/_components/site-chrome";

const file = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url));
const PNG = "89504e470d0a1a0a";

function bars(svg: string): { height: number; opacity: number }[] {
  return [...svg.matchAll(/<rect ([^>]*?)\/?>/g)]
    .map((m) => m[1]!)
    .filter((a) => !/^width="48"/.test(a))
    .map((a) => ({ height: Number(/height="([\d.]+)"/.exec(a)![1]), opacity: Number(/fill-?[oO]pacity="([\d.]+)"/.exec(a)?.[1] ?? 1) }));
}

describe("símbolo dos 3 cubos", () => {
  it("favicon SVG: fundo espresso e três cubos dourados a subir, do mais claro ao opaco", () => {
    const svg = file("src/app/icon.svg").toString();
    expect(svg).toContain('fill="#1a1208"');
    expect(svg).toContain('fill="#f0c96a"');
    const b = bars(svg);
    expect(b).toHaveLength(3);
    expect(b[0]!.height).toBeLessThan(b[1]!.height);
    expect(b[1]!.height).toBeLessThan(b[2]!.height);
    expect(b.map((x) => x.opacity)).toEqual([0.6, 0.8, 1]);
  });

  it("cabeçalho: o mesmo símbolo, decorativo, ao lado do nome da marca", () => {
    const mark = renderToStaticMarkup(createElement(BrandMark));
    expect(mark).toContain('aria-hidden="true"');
    expect(bars(mark).map((x) => x.opacity)).toEqual([0.6, 0.8, 1]);
    const header = renderToStaticMarkup(createElement(SiteHeader));
    expect(header).toMatch(/<a [^>]*href="\/"[^>]*><svg [^>]*aria-hidden="true"/);
    expect(header.replace(/<[^>]+>/g, "")).toContain("Versão Digital");
  });
});

describe("favicon", () => {
  it("favicon.ico com 16, 32 e 48 px, cada um em PNG", () => {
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
    expect(sizes).toEqual([16, 32, 48]);
  });

  it("ícone da Apple: PNG 180×180", () => {
    const png = file("src/app/apple-icon.png");
    expect(png.subarray(0, 8).toString("hex")).toBe(PNG);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([180, 180]);
  });

  it("só no app/ (convenção do Next): nada em public/ que o sobreponha", () => {
    for (const f of ["public/favicon.ico", "public/icon.svg", "public/apple-icon.png"]) expect(existsSync(new URL(`../../${f}`, import.meta.url)), f).toBe(false);
  });
});
