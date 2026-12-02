// Menu do site público e secções da Página Inicial (ADR-042): as entradas do Stitch, «Portfólio» só com
// trabalhos para mostrar, cada âncora com a sua secção, e os exemplos fora de produção (D4).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CLIENT_AREA_HREF, siteNav } from "@/app/(public)/_lib/site-nav";
import { PORTFOLIO, visibleItems } from "@/domain/content/home-showcase";
import { HOME_QUOTE_ANCHOR } from "@/domain/content/quote";

const HOME_PAGE = readFileSync("src/app/(public)/page.tsx", "utf8");
const CHROME = readFileSync("src/app/(public)/_components/site-chrome.tsx", "utf8");

describe("menu do site", () => {
  it("tem as entradas do Stitch, por ordem, com o Portfólio quando há trabalhos", () => {
    expect(siteNav({ hasPortfolio: true }).map((i) => i.label)).toEqual(["Início", "Serviços", "Portfólio", "Podcast", "Sobre", "Contactos"]);
  });

  it("sem trabalhos para mostrar, não há Portfólio no menu", () => {
    expect(siteNav({ hasPortfolio: false }).map((i) => i.label)).not.toContain("Portfólio");
  });

  it("cada âncora tem a sua secção (na Página Inicial ou no rodapé)", () => {
    for (const item of siteNav({ hasPortfolio: true })) {
      const id = item.href.replace("/#", "");
      const source = id === "contactos" ? CHROME : HOME_PAGE;
      expect(source, item.href).toMatch(new RegExp(`id="${id}"`));
    }
    expect(HOME_PAGE).toContain("id={HOME_QUOTE_ANCHOR}");
    expect(HOME_QUOTE_ANCHOR).toBe("orcamento");
  });

  it("a Área do Cliente tem a entrada no cabeçalho e no rodapé", () => {
    expect(CLIENT_AREA_HREF).toBe("/cliente/entrar");
    expect(CHROME.match(/href=\{CLIENT_AREA_HREF\}/g)).toHaveLength(3);
  });

  it("o rodapé mostra o NIF e a política de privacidade", () => {
    expect(CHROME).toContain("NIF {SITE.taxId}");
    expect(CHROME).toContain("href={PRIVACY_PATH}");
  });

  it("o rodapé só liga aos Termos com o texto aprovado", () => {
    expect(CHROME).toMatch(/\{TERMS_APPROVED \? \([\s\S]{0,200}href=\{TERMS_PATH\}[\s\S]{0,120}\) : null\}/);
    expect(CHROME.match(/href=\{TERMS_PATH\}/g)).toHaveLength(1);
  });
});

describe("exemplos da Página Inicial (D4)", () => {
  it("em produção não há portfólio de exemplo, por isso a secção e o link desaparecem", () => {
    expect(visibleItems(PORTFOLIO, false)).toEqual([]);
    expect(HOME_PAGE).toMatch(/\{portfolio\.length > 0 \? \(/);
    expect(HOME_PAGE).toMatch(/\{testimonials\.length > 0 \? \(/);
  });

  it("a página decide pelo ambiente do build, não por um parâmetro do pedido", () => {
    const flag = readFileSync("src/app/(public)/_lib/show-examples.ts", "utf8");
    expect(flag).toContain('process.env.NODE_ENV !== "production"');
  });
});
