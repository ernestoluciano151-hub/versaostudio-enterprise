// Cartão dos entregáveis na Área do Cliente (ADR-046 D10): um protegido por pagar não mostra «Descarregar» (daria
// 402), mas o caminho para o que falta pagar; pago ou sem protecção, o link do download.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PortalDeliverable } from "@/application/portal/dto";
import { DeliverableList } from "@/app/cliente/(area)/_components/blocks";

const deliverable = (awaitingPayment: boolean): PortalDeliverable => ({
  id: "d1", title: "Filme final", description: null, projectId: "p1", projectName: "Vídeo institucional",
  statusLabel: awaitingPayment ? "A aguardar pagamento" : "Disponível", publishedAt: new Date("2026-12-04T10:00:00Z"), awaitingPayment,
  files: [{ id: "f1", name: "Filme final.mp4", kindLabel: "Vídeo", sizeBytes: 2048n, date: new Date("2026-12-04T10:00:00Z") }],
});
const html = (awaitingPayment: boolean) => renderToStaticMarkup(createElement(DeliverableList, { deliverables: [deliverable(awaitingPayment)] }));

describe("cartão do entregável", () => {
  it("por pagar: sem link para o ficheiro; «Depois de pago» leva a Facturas", () => {
    const page = html(true);
    expect(page).not.toContain("/cliente/ficheiros/f1");
    expect(page).not.toContain("Descarregar");
    expect(page).toContain("Depois de pago");
    expect(page).toContain('href="/cliente/facturas"');
  });

  it("pago ou sem protecção: «Descarregar» com o link do ficheiro", () => {
    const page = html(false);
    expect(page).toContain('href="/cliente/ficheiros/f1"');
    expect(page).toContain("Descarregar");
    expect(page).not.toContain("Depois de pago");
  });
});
