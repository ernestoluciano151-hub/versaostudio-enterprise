// Menu da Área do Cliente (ADR-042): entradas do Stitch, «Relatórios» só com gestão de redes, contadores com
// texto para leitores de ecrã, e a página actual marcada sem confundir «Início» com as outras.
import { describe, expect, it } from "vitest";
import { buildPortalNav, isActive } from "@/app/cliente/_lib/nav";

describe("buildPortalNav", () => {
  it("tem as entradas do Stitch, por ordem, com Relatórios quando o cliente tem gestão de redes", () => {
    const nav = buildPortalNav({ hasReports: true, pendingApprovals: 0, unreadMessages: 0 });
    expect(nav.map((i) => i.label)).toEqual([
      "Início", "Os meus projectos", "Aprovações", "Entregáveis", "Pedidos", "Facturas", "Mensagens", "Relatórios", "Definições",
    ]);
    expect(nav.every((i) => i.href.startsWith("/cliente"))).toBe(true);
  });

  it("sem gestão de redes, não há Relatórios", () => {
    const nav = buildPortalNav({ hasReports: false, pendingApprovals: 0, unreadMessages: 0 });
    expect(nav.find((i) => i.label === "Relatórios")).toBeUndefined();
  });

  it("contadores só quando há alguma coisa, sempre com texto", () => {
    const nav = buildPortalNav({ hasReports: false, pendingApprovals: 2, unreadMessages: 1 });
    expect(nav.find((i) => i.label === "Aprovações")).toMatchObject({ badge: 2, badgeLabel: "2 aprovações pendentes" });
    expect(nav.find((i) => i.label === "Mensagens")).toMatchObject({ badge: 1, badgeLabel: "1 mensagem nova" });
    const empty = buildPortalNav({ hasReports: false, pendingApprovals: 0, unreadMessages: 0 });
    expect(empty.some((i) => i.badge !== undefined)).toBe(false);
  });
});

describe("isActive", () => {
  it("Início só na própria página", () => {
    expect(isActive("/cliente", "/cliente")).toBe(true);
    expect(isActive("/cliente/facturas", "/cliente")).toBe(false);
  });

  it("as outras entradas também nas subpáginas, sem apanhar prefixos parecidos", () => {
    expect(isActive("/cliente/projectos/abc", "/cliente/projectos")).toBe(true);
    expect(isActive("/cliente/projectos-antigos", "/cliente/projectos")).toBe(false);
  });
});
