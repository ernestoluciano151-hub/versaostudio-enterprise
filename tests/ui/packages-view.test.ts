// Pacotes com preço nas páginas de serviço (ADR-045): o HTML mostra o valor do conteúdo, os extras e as notas,
// e cada botão leva o pacote certo para o pedido de orçamento.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PackagesView } from "@/app/(public)/_components/sections";
import { packageGroups } from "@/domain/content/prices";
import { SERVICE_BY_SLUG } from "@/domain/content/quote";
import { findService } from "@/domain/content/services";

const photo = findService("fotografia")!;
const [studio, events] = packageGroups(photo);
const html = (packages: Parameters<typeof PackagesView>[0]["packages"], service: Parameters<typeof PackagesView>[0]["service"]) =>
  renderToStaticMarkup(createElement(PackagesView, { packages, service, id: "t" }));

describe("pacotes com preço", () => {
  it("estúdio: o preço de cada pacote, a taxa de urgência e a nota do IVA", () => {
    const out = html(studio!, "fotografia");
    for (const price of ["Kz 4.000", "Kz 14.500", "Kz 25.000"]) expect(out).toContain(price);
    expect(out).not.toContain("A Negociar");
    expect(out).toContain("Entrega urgente: taxa de Kz 3.000.");
    expect(out).toContain("Valores sem IVA.");
  });

  it("eventos: os três preços e os extras, com «Desde» só no vídeo", () => {
    const out = html(events!, "fotografia");
    for (const price of ["Kz 120.000", "Kz 180.000", "Kz 250.000"]) expect(out).toContain(price);
    expect(out).toContain("Desde Kz 90.000");
    expect(out.match(/Desde/g)).toHaveLength(1);
    expect(out).toContain("Kz 80.000");
    expect(out).toContain("Kz 110.000");
    expect(out).toContain("Valores sem IVA.");
  });

  it("cada botão leva o pacote com o nome do bloco, sem o valor", () => {
    const out = html(events!, "fotografia");
    expect(out).toContain('href="/contacto?servico=fotografia&amp;pacote=Eventos+Essencial#pedido"');
    expect(out).toContain("Pedir orçamento<span class=\"sr-only\"> do pacote Eventos Essencial</span>");
    expect(html(studio!, "fotografia")).toContain('data-package="Estúdio Mini"');
    expect(out).not.toMatch(/pacote=[^"#]*Kz/);
  });

  it("um serviço sem preços fica como estava: «A Negociar», sem extras nem notas", () => {
    const video = findService("videoclipes")!;
    const out = html(video.packages, SERVICE_BY_SLUG[video.slug]);
    expect(out.match(/A Negociar/g)).toHaveLength(3);
    expect(out).not.toMatch(/Kz|IVA|Extras/);
  });
});
