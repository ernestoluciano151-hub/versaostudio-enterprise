// Site público, SP-1 (ADR-029): conteúdo válido, endereços antigos num salto (Next = Nginx), sitemap igual
// às rotas, robots e JSON-LD sem invenções.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE_SERVICES } from "@/domain/content/core-services";
import { HOME } from "@/domain/content/home";
import { LEGACY_REDIRECTS } from "@/domain/content/legacy-redirects";
import { PRIVACY_VERSION } from "@/domain/content/quote";
import {
  absoluteUrl, faqJsonLd, organizationJsonLd, publicPages, robotsRules, serializeJsonLd, serviceJsonLd, sitemapEntries, validateContent,
  DESCRIPTION_MAX, TITLE_MAX,
} from "@/domain/content/seo";
import { SERVICES, findService } from "@/domain/content/services";
import { SITE, SITE_URL, whatsappUrl } from "@/domain/content/site";

const NGINX_TEMPLATE = "deploy/nginx/templates/default.conf.template";

/** O conteúdo em texto, para procurar palavras. Os preços são BigInt (ADR-045), que o JSON não sabe escrever. */
const text = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? `${v}n` : v));

/** Lê o `map $uri $legacy_redirect { … }` do template do Nginx. */
function nginxLegacyMap(): { from: string; to: string }[] {
  const text = readFileSync(NGINX_TEMPLATE, "utf8");
  const block = /map \$uri \$legacy_redirect \{([^}]*)\}/.exec(text);
  if (!block?.[1]) throw new Error("map $legacy_redirect não encontrado no template do Nginx");
  return block[1]
    .split("\n")
    .map((l) => l.trim().replace(/;$/, ""))
    .filter((l) => l && !l.startsWith("default") && !l.startsWith("#"))
    .map((l) => {
      const [from, to] = l.split(/\s+/);
      return { from: from ?? "", to: to ?? "" };
    });
}

describe("conteúdo do site público", () => {
  it("é válido: títulos, descrições, caminhos, ligações e redireccionamentos", () => {
    expect(validateContent()).toEqual([]);
  });

  it("os 4 serviços do site antigo existem, com os slugs da estratégia SEO", () => {
    expect(SERVICES.map((s) => s.slug)).toEqual(["fotografia", "videoclipes", "design-branding", "edicao-video"]);
    for (const s of SERVICES) expect(findService(s.slug)).toBe(s);
    expect(findService("nao-existe")).toBeUndefined();
  });

  it("cada página tem pelo menos 9 ofertas e 3 pacotes, como no site antigo", () => {
    for (const s of SERVICES) {
      expect(s.offerings.items.length, s.slug).toBeGreaterThanOrEqual(9);
      expect(s.packages.items.length, s.slug).toBe(3);
    }
    expect(findService("fotografia")?.faq).toHaveLength(5);
  });

  it("nenhum preço inventado: só a fotografia tem preços (ADR-045); o resto diz «A Negociar»", () => {
    for (const p of SERVICES.map((s) => s.packages)) expect(p.priceLabel).toBe("A Negociar");
    const others = SERVICES.filter((s) => s.slug !== "fotografia");
    for (const s of others) {
      expect(s.morePackages, s.slug).toBeUndefined();
      expect(s.packages.items.some((p) => p.price), s.slug).toBe(false);
    }
    expect(text({ HOME, others })).not.toMatch(/\bKz\b|AOA|\bUSD\b/);
  });

  it("sem travessões no texto público (pedido do responsável, 24/11: «logo na cara que é IA»)", () => {
    const all = text({ HOME, SERVICES, SITE });
    expect(all.match(/.{0,30}[—–].{0,30}/g) ?? []).toEqual([]);
    for (const f of [
      "src/app/(public)/opengraph-image.tsx", "src/app/(public)/servicos/[slug]/opengraph-image.tsx", "src/app/(public)/page.tsx", "src/app/(public)/_components/site-chrome.tsx",
      "src/app/(public)/_components/sections.tsx", "src/app/(public)/_components/SiteMobileMenu.tsx", "src/app/(public)/_components/home/PortfolioGrid.tsx",
      "src/domain/content/core-services.ts", "src/domain/content/home-showcase.ts",
    ]) {
      const code = readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
      expect(code.match(/.{0,30}[—–].{0,30}/g) ?? [], f).toEqual([]);
    }
  });

  it("os 6 serviços de ADR-042 D3 (26/11), com ligação às páginas que existem", () => {
    expect(CORE_SERVICES.map((s) => s.name)).toEqual([
      "Marketing Digital & Ads", "Produção Audiovisual", "Fotografia Profissional", "Imagens Aéreas com Drone", "Podcast & Estúdio", "Gestão de Redes Sociais",
    ]);
    expect(CORE_SERVICES.filter((s) => s.href).map((s) => s.href)).toEqual(["/servicos/videoclipes", "/servicos/fotografia"]);
    expect(JSON.stringify({ HOME, CORE_SERVICES })).not.toMatch(/desenvolvimento web|edição de vídeo|design e branding/i);
    const video = findService("videoclipes")!;
    expect(video.offerings.items.map((i) => i.title)).toContain("Filmagem com drone em 4K");
    expect(video.faq.map((f) => f.answer).join(" ")).toMatch(/Essencial ou Premium.*à medida/);
    expect(text({ HOME, SERVICES, CORE_SERVICES })).not.toMatch(/INAV|homologad/i);
  });

  it("a validação apanha um título longo, uma descrição fora dos limites e um caminho repetido", () => {
    const first = SERVICES[0]!;
    const broken = { ...first, seo: { ...first.seo, title: "x".repeat(TITLE_MAX + 1), description: "y".repeat(DESCRIPTION_MAX + 1) } };
    const mutable = SERVICES as ServiceArray;
    const original = mutable[0]!;
    mutable[0] = broken;
    try {
      const errors = validateContent();
      expect(errors.some((e) => e.includes("título com 61"))).toBe(true);
      expect(errors.some((e) => e.includes("descrição com 161"))).toBe(true);
    } finally {
      mutable[0] = original;
    }
    mutable.push(original);
    try {
      expect(validateContent().some((e) => e.includes("caminho repetido"))).toBe(true);
    } finally {
      mutable.pop();
    }
  });
});

type ServiceArray = (typeof SERVICES)[number][];

describe("endereços do site antigo (ADR-029 §2.1)", () => {
  it("os 4 .html e o index.html vão para as páginas novas", () => {
    expect(LEGACY_REDIRECTS).toEqual([
      { from: "/index.html", to: "/" },
      { from: "/fotografia.html", to: "/servicos/fotografia" },
      { from: "/videoclips.html", to: "/servicos/videoclipes" },
      { from: "/design.html", to: "/servicos/design-branding" },
      { from: "/edicao-video.html", to: "/servicos/edicao-video" },
    ]);
  });

  it("o map do Nginx é igual à lista do Next (um só salto em produção)", () => {
    expect(nginxLegacyMap()).toEqual(LEGACY_REDIRECTS.map((r) => ({ from: r.from, to: r.to })));
  });

  it("o Nginx usa o map nos três blocos que respondem ao domínio (HTTP, www e principal)", () => {
    const text = readFileSync(NGINX_TEMPLATE, "utf8");
    expect(text.match(/if \(\$legacy_redirect\) \{\s*return 301 https:\/\/\$\{APP_DOMAIN\}\$legacy_redirect\$is_args\$args;/g)).toHaveLength(3);
  });

  it("o verify.sh prova em produção a mesma lista", () => {
    const line = readFileSync("deploy/checks/verify.sh", "utf8").match(/^for pair in (.+); do$/m)?.[1] ?? "";
    expect(line.split(" ").map((p) => ({ from: p.split("=")[0], to: p.split("=")[1] }))).toEqual(LEGACY_REDIRECTS.map((r) => ({ from: r.from, to: r.to })));
  });

  it("o verify.sh corre a secção do site em todas as execuções, não só com --com-reinicio", () => {
    // No deploy de 23/11 (b3bb7a2) a secção estava dentro do bloco opcional e o verify.sh deu 135, não 150.
    const text = readFileSync("deploy/checks/verify.sh", "utf8");
    const section = text.indexOf('echo "== Site público (SP-1, ADR-029)"');
    const optional = text.indexOf('if [ "${1:-}" = "--com-reinicio" ]; then');
    expect(section).toBeGreaterThan(0);
    expect(optional).toBeGreaterThan(0);
    expect(section).toBeLessThan(optional);
  });

  it("o verify.sh lê a versão da política do código, sem uma revisão escrita à mão", () => {
    // No deploy de 01/12 a política já ia na versão 2026-11-27.1 e o verify.sh ainda pedia «revisão 2»: 1 FAIL.
    const text = readFileSync("deploy/checks/verify.sh", "utf8");
    expect(text).toContain("src/domain/content/quote.ts");
    expect(text).toMatch(/revisão \$\{PRIVACY_REV\}/);
    expect(text).not.toMatch(/grep -q 'revisão \d+'/);
    // O que o verify.sh extrai é a constante que a página usa.
    const source = readFileSync("src/domain/content/quote.ts", "utf8");
    expect(source.match(/^export const PRIVACY_VERSION = "(\d{4}-\d{2}-\d{2}(\.\d+)?)";/m)?.[1]).toBe(PRIVACY_VERSION);
  });

  it("cada destino é uma página com rota e nenhum é outro redireccionamento", () => {
    const paths = publicPages().map((p) => p.path);
    for (const r of LEGACY_REDIRECTS) {
      expect(paths).toContain(r.to);
      expect(LEGACY_REDIRECTS.map((o) => o.from)).not.toContain(r.to);
    }
  });
});

describe("sitemap e robots (ADR-029 §2.2)", () => {
  it("o sitemap tem exactamente as páginas com rota, no domínio sem www", () => {
    expect(sitemapEntries().map((e) => e.url)).toEqual([
      `${SITE_URL}/`,
      `${SITE_URL}/servicos/fotografia`,
      `${SITE_URL}/servicos/videoclipes`,
      `${SITE_URL}/servicos/design-branding`,
      `${SITE_URL}/servicos/edicao-video`,
      `${SITE_URL}/contacto`,
      `${SITE_URL}/politica-privacidade`,
    ]);
    expect(SITE_URL).toBe("https://versaodigitallda.com");
    for (const e of sitemapEntries()) expect(e.url).not.toContain("www.");
  });

  it("o robots bloqueia o backoffice, a API, a Área do Cliente e /dev, e aponta para o sitemap", () => {
    expect(robotsRules()).toEqual({ allow: "/", disallow: ["/admin", "/api", "/cliente", "/dev", "/pagar"], sitemap: "https://versaodigitallda.com/sitemap.xml" });
  });

  it("URLs absolutos", () => {
    expect(absoluteUrl("/")).toBe("https://versaodigitallda.com/");
    expect(absoluteUrl("/servicos/fotografia")).toBe("https://versaodigitallda.com/servicos/fotografia");
  });
});

describe("dados estruturados (ADR-029 §2.6)", () => {
  it("Organization/LocalBusiness com os contactos do site antigo", () => {
    const org = organizationJsonLd();
    expect(org["@type"]).toEqual(["Organization", "LocalBusiness"]);
    expect(org.telephone).toBe("+244939183513");
    expect(org.email).toBe(SITE.email);
    expect(org.address).toMatchObject({ addressLocality: "Luanda", addressCountry: "AO" });
    expect(org.sameAs).toHaveLength(3);
    expect(org).toMatchObject({ legalName: "Versão Digital, Lda.", taxID: "5002174308" });
    const catalog = org.hasOfferCatalog as { itemListElement: { name: string; url?: string }[] };
    expect(catalog.itemListElement.map((s) => s.name)).toEqual(CORE_SERVICES.map((s) => s.name));
    expect(catalog.itemListElement.find((s) => s.name === "Fotografia Profissional")?.url).toBe("https://versaodigitallda.com/servicos/fotografia");
  });

  it("sem avaliações nem números inventados; preços só nas ofertas da fotografia (ADR-045)", () => {
    const all = JSON.stringify([organizationJsonLd(), ...SERVICES.map(serviceJsonLd), ...SERVICES.map((s) => faqJsonLd(s.faq))]);
    for (const banned of ["aggregateRating", "review", "priceRange"]) expect(all).not.toContain(`"${banned}"`);
    const noPrices = JSON.stringify([organizationJsonLd(), ...SERVICES.filter((s) => s.slug !== "fotografia").map(serviceJsonLd), ...SERVICES.map((s) => faqJsonLd(s.faq))]);
    for (const banned of ["offers", "price"]) expect(noPrices).not.toContain(`"${banned}"`);
  });

  it("FAQPage só onde há perguntas", () => {
    expect(faqJsonLd([])).toBeNull();
    const faq = faqJsonLd(findService("fotografia")!.faq)!;
    expect(faq["@type"]).toBe("FAQPage");
    expect((faq.mainEntity as unknown[]).length).toBe(5);
  });

  it("o JSON-LD não consegue fechar a tag <script>", () => {
    expect(serializeJsonLd({ name: "</script><script>alert(1)</script>" })).not.toContain("<");
  });
});

describe("WhatsApp", () => {
  it("ligação com o número e a mensagem codificada", () => {
    expect(whatsappUrl("Olá! Quero agendar uma sessão fotográfica.")).toBe(
      "https://wa.me/244939183513?text=Ol%C3%A1!%20Quero%20agendar%20uma%20sess%C3%A3o%20fotogr%C3%A1fica.",
    );
  });
});
