// Preços no site (ADR-045): os valores são os que o responsável deu a 02/12/2026, guardados em cêntimos de
// kwanza, e todo o texto com preço sai deles. Só a fotografia tem preços.
import { describe, expect, it } from "vitest";
import { PRICES_INCLUDE_VAT, VAT_NOTE, kz, packageGroups, packageRequestName, priceText, schemaPrice } from "@/domain/content/prices";
import { LEAD_LIMITS, quoteHref } from "@/domain/content/quote";
import { serviceJsonLd, validateContent } from "@/domain/content/seo";
import { SERVICES, findService } from "@/domain/content/services";

const photo = findService("fotografia")!;
const [studio, events] = packageGroups(photo);

/** A tabela do responsável, em kwanzas: o que as imagens de 02/12 dizem. */
const STUDIO = [
  { name: "Mini", subtitle: "Ensaio normal · 1 foto", kz: 4_000, session: "15 minutos de sessão", delivery: "Entrega em 3 dias" },
  { name: "Essencial", subtitle: "Ensaio normal · 4 fotos", kz: 14_500, session: "35 minutos de sessão", delivery: "Entrega em 48 horas" },
  { name: "Premium", subtitle: "Ensaio corporativo · 4 fotos", kz: 25_000, session: "1 hora de sessão", delivery: "Entrega em 24 horas" },
];
const EVENTS = [
  { name: "Mini", kz: 120_000, features: ["100 fotografias editadas", "Entrega digital em link"] },
  { name: "Essencial", kz: 180_000, features: ["150 fotografias editadas", "Entrega digital em link", "Quadro A3"] },
  { name: "Premium", kz: 250_000, features: ["200 fotografias editadas", "Entrega digital em link", "Quadro A2"] },
];

describe("valores", () => {
  it("guardam-se em cêntimos de kwanza, em BigInt, com a moeda", () => {
    expect(kz(120_000)).toEqual({ amountMinor: 12_000_000n, currency: "AOA" });
    expect(kz(4_000).amountMinor).toBe(400_000n);
  });

  it("um valor que não é um número inteiro positivo é recusado", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => kz(bad), String(bad)).toThrow(/preço inválido/);
  });

  it("o texto sai do valor: «Kz 120.000», e «Desde» nos valores de partida", () => {
    expect(priceText(kz(120_000))).toBe("Kz 120.000");
    expect(priceText(kz(14_500))).toBe("Kz 14.500");
    expect(priceText(kz(90_000), true)).toBe("Desde Kz 90.000");
  });

  it("para o Schema.org, o valor vai em kwanzas com ponto decimal", () => {
    expect(schemaPrice(kz(120_000))).toBe("120000");
    expect(schemaPrice({ amountMinor: 400_050n, currency: "AOA" })).toBe("4000.50");
  });
});

describe("fotografia: a tabela do responsável (02/12)", () => {
  it("estúdio: Mini, Essencial e Premium, com o preço, a sessão e o prazo de cada um", () => {
    expect(studio!.heading).toBe("Fotografia de Estúdio");
    expect(studio!.items.map((p) => ({ name: p.name, subtitle: p.subtitle, kz: Number(p.price!.amountMinor / 100n), session: p.features[0], delivery: p.features.at(-1) }))).toEqual(STUDIO);
    for (const p of studio!.items) expect(p.features).toContain("Retoque de pele avançado");
    expect(studio!.items.map((p) => p.features[1])).toEqual(["Edição profissional", "Edição profissional", "Edição premium"]);
    expect(studio!.items[2]!.features).toContain("Entrega em 3 formatos, para redes sociais, LinkedIn e impressão");
  });

  it("eventos: 120, 180 e 250 mil (a tabela que o responsável escolheu), com o que cada um inclui", () => {
    expect(events!.heading).toBe("Fotografia de Eventos");
    expect(events!.items.map((p) => ({ name: p.name, kz: Number(p.price!.amountMinor / 100n), features: [...p.features] }))).toEqual(EVENTS);
    expect(packageGroups(photo)).toHaveLength(2);
  });

  it("extras dos eventos: vídeo desde 90 mil; álbum digital a 80 mil (20 páginas) e 110 mil (30 páginas)", () => {
    expect(events!.extras!.items.map((e) => `${e.label}: ${priceText(e.price, e.from)}`)).toEqual([
      "Vídeo: Desde Kz 90.000", "Álbum digital, 20 páginas: Kz 80.000", "Álbum digital, 30 páginas: Kz 110.000",
    ]);
    expect(studio!.extras).toBeUndefined();
  });

  it("a taxa de urgência do estúdio é de Kz 3.000, na nota do bloco e na resposta sobre prazos", () => {
    expect(studio!.notes).toContain("Entrega urgente: taxa de Kz 3.000.");
    expect(photo.faq[0]!.answer).toContain("taxa de Kz 3.000");
    expect(events!.notes?.join(" ")).not.toContain("3.000");
  });

  it("os valores não incluem IVA, e cada bloco com preços diz isso", () => {
    expect(PRICES_INCLUDE_VAT).toBe(false);
    expect(VAT_NOTE).toBe("Valores sem IVA.");
    for (const g of packageGroups(photo)) expect(g.notes, g.heading).toContain("Valores sem IVA.");
  });

  it("os pacotes antigos sem preço saíram da página", () => {
    const all = packageGroups(photo).flatMap((g) => g.items.map((p) => p.name)).join(" ");
    expect(all).not.toMatch(/Jornada|Casamento Premium/);
  });
});

describe("pedido de orçamento", () => {
  it("o pacote vai com o nome do bloco: «Estúdio Mini» não se confunde com «Eventos Mini»", () => {
    expect(studio!.items.map((p) => packageRequestName(studio!, p))).toEqual(["Estúdio Mini", "Estúdio Essencial", "Estúdio Premium"]);
    expect(events!.items.map((p) => packageRequestName(events!, p))).toEqual(["Eventos Mini", "Eventos Essencial", "Eventos Premium"]);
    expect(quoteHref("fotografia", packageRequestName(events!, events!.items[2]!))).toBe("/contacto?servico=fotografia&pacote=Eventos+Premium#pedido");
  });

  it("sem nome de bloco, vai só o nome do pacote, como nos outros serviços", () => {
    const video = findService("videoclipes")!;
    expect(packageRequestName(video.packages, video.packages.items[0]!)).toBe(video.packages.items[0]!.name);
  });

  it("o valor não vai no pedido: só o nome, e cabe no campo", () => {
    for (const s of SERVICES) {
      for (const g of packageGroups(s)) {
        for (const p of g.items) {
          const name = packageRequestName(g, p);
          expect(name, s.slug).not.toMatch(/Kz|\d{3}/);
          expect(name.length, name).toBeLessThanOrEqual(LEAD_LIMITS.package);
        }
      }
    }
  });

  it("o conteúdo continua válido", () => {
    expect(validateContent()).toEqual([]);
  });
});

describe("dados estruturados", () => {
  const offers = serviceJsonLd(photo).offers as { name: string; price: string; priceCurrency: string; priceSpecification: { price: string; priceCurrency: string; valueAddedTaxIncluded: boolean }; url: string }[];

  it("uma oferta por pacote da fotografia, com o valor do conteúdo em AOA", () => {
    expect(offers.map((o) => `${o.name} ${o.price} ${o.priceCurrency}`)).toEqual([
      "Fotografia de Estúdio: Mini 4000 AOA", "Fotografia de Estúdio: Essencial 14500 AOA", "Fotografia de Estúdio: Premium 25000 AOA",
      "Fotografia de Eventos: Mini 120000 AOA", "Fotografia de Eventos: Essencial 180000 AOA", "Fotografia de Eventos: Premium 250000 AOA",
    ]);
    for (const o of offers) {
      expect(o.priceSpecification).toEqual({ "@type": "PriceSpecification", price: o.price, priceCurrency: "AOA", valueAddedTaxIncluded: false });
      expect(o.url).toBe("https://versaodigitallda.com/servicos/fotografia");
    }
  });

  it("os serviços sem preço não têm ofertas", () => {
    for (const s of SERVICES.filter((x) => x.slug !== "fotografia")) expect(serviceJsonLd(s), s.slug).not.toHaveProperty("offers");
  });
});
