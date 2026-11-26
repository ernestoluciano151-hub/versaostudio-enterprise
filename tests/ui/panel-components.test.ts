// Componentes base dos painéis (ADR-034, Fase 1): escalas dos gráficos, estados com texto, acessibilidade,
// estados vazios honestos e a pré-visualização só em desenvolvimento.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChartCard, visibleLabels } from "@/app/admin/_components/panel/ChartCard";
import { Icon, ICON_NAMES } from "@/app/admin/_components/panel/Icon";
import {
  DataTable, EmptyState, KpiCard, LinkTabs, PerformanceBadge, ProgressBar, StatusPill, performanceTier,
} from "@/app/admin/_components/panel/primitives";
import { compactNumber, niceStep, percentOf, ticks } from "@/app/admin/_lib/chart";

const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("escalas dos gráficos", () => {
  it("passos redondos", () => {
    expect(niceStep(2.25)).toBe(5);
    expect(niceStep(0.75)).toBe(1);
    expect(niceStep(321)).toBe(500);
    expect(niceStep(0)).toBe(1);
  });
  it("contagens em inteiros, a partir de zero, a cobrir o máximo", () => {
    expect(ticks(9)).toEqual([0, 5, 10]);
    expect(ticks(15)).toEqual([0, 5, 10, 15]);
    expect(ticks(3)).toEqual([0, 1, 2, 3]);
    expect(ticks(0)).toEqual([0, 1]);
    expect(ticks(1)).toEqual([0, 1]);
    expect(ticks(0.8)).toEqual([0, 0.2, 0.4, 0.6, 0.8]);
    expect(ticks(1284)).toEqual([0, 500, 1000, 1500]);
    for (const max of [1, 7, 42, 99, 1234, 98_765]) {
      const t = ticks(max);
      expect(t[0]).toBe(0);
      expect(t[t.length - 1]!).toBeGreaterThanOrEqual(max);
      expect(t.length).toBeLessThanOrEqual(6);
      expect(t.every(Number.isInteger)).toBe(true);
    }
  });
  it("percentagens limitadas a 0–100", () => {
    expect(percentOf(5, 10)).toBe(50);
    expect(percentOf(20, 10)).toBe(100);
    expect(percentOf(-1, 10)).toBe(0);
    expect(percentOf(1, 0)).toBe(0);
  });
  it("números à angolana: por extenso abaixo de 10 000", () => {
    expect(compactNumber(1284).replace(/\s/g, " ")).toBe("1 284");
    expect(compactNumber(12_900)).toMatch(/12,9/);
  });
  it("rótulos do eixo: no máximo seis, o primeiro e o último sempre", () => {
    expect([...visibleLabels(4)]).toEqual([0, 1, 2, 3]);
    const many = visibleLabels(30);
    expect(many.size).toBeLessThanOrEqual(7);
    expect(many.has(0) && many.has(29)).toBe(true);
  });
});

describe("estados nunca só por cor", () => {
  it("a pílula tem o texto do estado", () => {
    const html = render(StatusPill({ tone: "danger", children: "Urgente" }));
    expect(html).toContain("Urgente");
    expect(html).toContain("bg-error-container");
  });
  it("o desempenho tem nível em texto", () => {
    expect(performanceTier(95).label).toBe("Excelente");
    expect(performanceTier(75).label).toBe("Bom");
    expect(performanceTier(50).label).toBe("A melhorar");
    expect(performanceTier(10)).toEqual({ label: "Atenção", tone: "danger" });
    expect(render(createElement(PerformanceBadge, { score: 130 }))).toContain("Excelente · 100");
  });
  it("a variação do indicador: a cor diz se é bom, a seta diz a direcção", () => {
    const delays = render(createElement(KpiCard, { label: "Atrasos", value: "3", delta: { text: "+1", direction: "up", upIsGood: false, period: "face à anterior" } }));
    expect(delays).toContain("text-danger");
    expect(delays).toContain("face à anterior");
    const revenue = render(createElement(KpiCard, { label: "Entregas", value: "5", delta: { text: "+2", direction: "up", upIsGood: true, period: "x" } }));
    expect(revenue).toContain("text-success");
  });
});

describe("acessibilidade", () => {
  it("ícones decorativos escondidos; com nome, passam a imagem", () => {
    expect(render(createElement(Icon, { name: "home" }))).toContain('aria-hidden="true"');
    const named = render(createElement(Icon, { name: "alert", label: "Aviso" }));
    expect(named).toContain('role="img"');
    expect(named).toContain('aria-label="Aviso"');
    expect(ICON_NAMES.length).toBeGreaterThanOrEqual(20);
  });
  it("a barra de progresso tem nome e valor", () => {
    const html = render(createElement(ProgressBar, { label: "Projecto", value: 3, max: 4 }));
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-label="Projecto"');
    expect(html).toContain('aria-valuenow="75"');
    expect(html).toContain("75 %");
  });
  it("os separadores são ligações com a página actual marcada", () => {
    const html = render(createElement(LinkTabs, { label: "Vistas", current: "/b", items: [{ href: "/a", label: "A" }, { href: "/b", label: "B", count: 2 }] }));
    expect(html).toContain('aria-label="Vistas"');
    expect(html).toMatch(/<a aria-current="page"[^>]*href="\/b"/);
    expect(html.match(/aria-current/g)?.length).toBe(1);
    expect(html).not.toContain('role="tab"');
  });
});

describe("tabela que passa a cartões", () => {
  type Row = { id: string; name: string; n: number };
  const columns = [
    { key: "name", header: "Nome", primary: true, cell: (r: Row) => r.name },
    { key: "n", header: "Total", align: "right" as const, cell: (r: Row) => String(r.n) },
  ];
  it("tem a tabela (desktop) e os cartões (telemóvel), com cabeçalhos", () => {
    const html = render(createElement(DataTable<Row>, { caption: "Lista", columns, rows: [{ id: "1", name: "Alfa", n: 3 }], rowKey: (r) => r.id, empty: "vazio" }));
    expect(html).toContain("<caption");
    expect(html).toContain('scope="col"');
    expect(html).toContain("md:hidden");
    expect(html).toContain("<dt");
    expect(html.match(/Alfa/g)?.length).toBe(2);
  });
  it("sem linhas, o estado vazio", () => {
    const empty = createElement(EmptyState, { title: "Ainda não há tarefas" });
    const html = render(createElement(DataTable<Row>, { caption: "Lista", columns, rows: [], rowKey: (r) => r.id, empty }));
    expect(html).toContain("Ainda não há tarefas");
    expect(html).not.toContain("<table");
  });
});

describe("gráficos", () => {
  it("sem dados, estado vazio honesto e nenhum gráfico", () => {
    const html = render(createElement(ChartCard, { title: "Pedidos", kind: "line", data: [], labelHeader: "Dia", valueHeader: "Pedidos" }));
    expect(html).toContain("Ainda não há dados");
    expect(html).not.toContain("<svg viewBox=\"0 0 100 100\"");
  });
  it.each(["line", "bar"] as const)("%s: tem a tabela dos valores e o valor de cada marca ao passar o rato", (kind) => {
    const data = [{ label: "Seg", value: 3 }, { label: "Ter", value: 8 }];
    const html = render(createElement(ChartCard, { title: "Pedidos", kind, data, labelHeader: "Dia", valueHeader: "Pedidos" }));
    expect(html).toContain("Ver os valores em tabela");
    expect(html).toContain('title="Ter: 8"');
    expect(html).toMatch(/<th scope="col"[^>]*>Dia<\/th>/);
  });
});

describe("pré-visualização só em desenvolvimento", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("em produção é 404", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { default: Page } = await import("@/app/dev/paineis/page");
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    // A importação a frio da página traz todos os painéis e as suas server actions (Fase 7): com a bateria toda em
    // paralelo passa dos 5 s por omissão.
  }, 30_000);
});
