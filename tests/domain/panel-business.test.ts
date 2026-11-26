// Fase 7 (ADR-036): as regras puras dos painéis de negócio (etapas, comissão, conversão, fluxo de caixa, hashtags,
// métricas) e os casos de uso do financeiro, do comercial e do conteúdo com uma base falsa: quem pode o quê, quem
// nunca vê valores (administrador, gestor de conteúdo; o comercial só os seus), e a validação antes de tocar na base.
import { describe, expect, it, vi } from "vitest";
import {
  type FinanceDeps, type FinanceStore, createPayable, loadFinanceOverview, loadInvoices, loadPayables, loadProfitability, parseFinanceView,
  sendFinanceReport, settlePayable,
} from "@/application/panels/finance";
import {
  type SalesDeps, type SalesStore, addFollowUp, claimLead, completeFollowUp, loadFollowUps, loadSalesKpis, loadSalesPipeline, loadSalesTargets,
  moveLeadStage, setLeadValue, setSalesTarget,
} from "@/application/panels/sales";
import {
  type ContentDeps, type ContentStore, type PostFacts, type PostRow, advancePost, createIdea, loadContentPipeline, loadEditorialCalendar,
  loadMonthlyReport, parseCalendarFilter, requestPiece, schedulePiece, setPostMetrics, updatePostText,
} from "@/application/panels/content";
import type { WorkDeps, WorkStore } from "@/application/panels/work";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import {
  cashflowNet, cashflowWeeks, commissionMinor, conversionPct, engagementPct, financeReportText, invoiceIsOverdue, leadStageTargets, monthDateOf,
  parseCount, parseHashtags, parseMonth, parsePercentBps, postTransitionPermission, postTransitions, profit, sumMetrics, targetPct, topHashtags,
} from "@/domain/panels/business";

const NOW = new Date("2026-11-26T10:00:00Z"); // quinta-feira, 11:00 em Luanda
const TODAY = new Date("2026-11-25T23:00:00Z"); // 00:00 de 26/11 em Luanda
const DAY = 86_400_000;
const REQ = { ip: "127.0.0.1", userAgent: "vitest" };
const actorOf = (role: StaffRole, userId = `user-${role}`): Actor => ({ userId, organizationId: "org-1", role, grants: [] });
const limiter = (allowed = true) => ({ hit: vi.fn(async () => ({ allowed, retryAfterSeconds: allowed ? 0 : 60 })) });

// ── Regras puras ──────────────────────────────────────────────────────────────────────────────

describe("negócios: etapas, conversão, comissão e metas", () => {
  it("um negócio aberto vai a qualquer etapa; fechado só reabre numa aberta", () => {
    expect(leadStageTargets("QUALIFIED")).toEqual(["NEW", "CONTACTED", "PROPOSAL_SENT", "NEGOTIATION", "WON", "LOST"]);
    expect(leadStageTargets("WON")).toEqual(["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION"]);
    expect(leadStageTargets("LOST")).not.toContain("WON");
  });

  it("conversão = ganhos ÷ fechados com uma casa; sem fechados, nada", () => {
    expect(conversionPct(2, 3)).toBe(40);
    expect(conversionPct(1, 2)).toBe(33.3);
    expect(conversionPct(0, 0)).toBeNull();
  });

  it("comissão arredonda para baixo; base ou taxa a zero dão zero", () => {
    expect(commissionMinor(90_000_000n, 500)).toBe(4_500_000n);
    expect(commissionMinor(333n, 250)).toBe(8n); // 8,325 → 8
    expect(commissionMinor(0n, 500)).toBe(0n);
    // Mês com mais reembolsos do que pagamentos: nunca comissão negativa (−5 × 500 ÷ 10 000 já dava 0 por si).
    expect(commissionMinor(-100_000n, 500)).toBe(0n);
    expect(commissionMinor(100_000n, -100)).toBe(0n);
    expect(commissionMinor(100n, 0)).toBe(0n);
  });

  it("percentagem da meta pode passar de 100; sem meta, nada", () => {
    expect(targetPct(400n, 120n)).toBe(30);
    expect(targetPct(100n, 250n)).toBe(250);
    expect(targetPct(null, 5n)).toBeNull();
    expect(targetPct(0n, 5n)).toBeNull();
  });

  it("comissão em %: «5», «2,5», «7.25 %»; acima de 100 ou mal escrita, não", () => {
    expect(parsePercentBps("5")).toBe(500);
    expect(parsePercentBps("2,5")).toBe(250);
    expect(parsePercentBps("7.25 %")).toBe(725);
    expect(parsePercentBps("100")).toBe(10_000);
    expect(parsePercentBps("100,01")).toBeNull();
    expect(parsePercentBps("-1")).toBeNull();
    expect(parsePercentBps("cinco")).toBeNull();
  });

  it("o mês é o de Luanda (23:30 UTC de 30/11 já é Dezembro) e guarda-se como dia 1", () => {
    expect(monthDateOf(new Date("2026-11-30T23:30:00Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(monthDateOf(NOW).toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(parseMonth("2026-02")?.toISOString()).toBe("2026-02-01T00:00:00.000Z");
    expect(parseMonth("2026-13")).toBeNull();
    expect(parseMonth("1999-01")).toBeNull();
  });
});

describe("publicações: etapas e permissões", () => {
  it("avança um passo; volta atrás só antes de aprovada; agendada pode desagendar; arquivar sempre", () => {
    expect(postTransitions("IDEA")).toEqual(["COPY", "ARCHIVED"]);
    expect(postTransitions("PENDING_APPROVAL")).toEqual(["APPROVED", "DESIGN", "COPY", "IDEA", "ARCHIVED"]);
    expect(postTransitions("APPROVED")).toEqual(["SCHEDULED", "ARCHIVED"]);
    expect(postTransitions("SCHEDULED")).toEqual(["PUBLISHED", "APPROVED", "ARCHIVED"]);
    expect(postTransitions("PUBLISHED")).toEqual(["ARCHIVED"]);
    expect(postTransitions("ARCHIVED")).toEqual([]);
  });

  it("aprovar pede post:approve; agendar e publicar, post:publish; o resto, post:create", () => {
    expect(postTransitionPermission("APPROVED")).toBe("post:approve");
    expect(postTransitionPermission("SCHEDULED")).toBe("post:publish");
    expect(postTransitionPermission("PUBLISHED")).toBe("post:publish");
    expect(postTransitionPermission("COPY")).toBe("post:create");
    expect(postTransitionPermission("ARCHIVED")).toBe("post:create");
  });

  it("hashtags: minúsculas, sem repetidas, com ou sem #; símbolos e excesso recusam-se", () => {
    expect(parseHashtags("#Luanda moda, #Verão #luanda")).toEqual({ ok: true, tags: ["#luanda", "#moda", "#verão"] });
    expect(parseHashtags("")).toEqual({ ok: true, tags: [] });
    expect(parseHashtags("#bom #mau-tag")).toMatchObject({ ok: false });
    expect(parseHashtags(Array.from({ length: 31 }, (_, i) => `t${i}`).join(" "))).toMatchObject({ ok: false });
  });

  it("as hashtags mais usadas contam uma vez por publicação; empate por ordem alfabética", () => {
    expect(topHashtags([{ hashtags: ["#b", "#a", "#a"] }, { hashtags: ["#b"] }, { hashtags: ["#c"] }], 2)).toEqual([{ tag: "#b", count: 2 }, { tag: "#a", count: 1 }]);
  });

  it("métricas: números à mão (espaços e pontos de milhar), taxa de interacção e somas", () => {
    expect(parseCount("12 500")).toBe(12_500);
    expect(parseCount("1.200")).toBe(1200);
    expect(parseCount("")).toBe(0);
    expect(parseCount("-3")).toBeNull();
    expect(parseCount("1,5")).toBeNull();
    expect(engagementPct(310, 4200)).toBe(7.4);
    expect(engagementPct(5, 0)).toBeNull();
    const m = { impressions: 1, reach: 2, engagements: 3, clicks: 4, saves: 5, shares: 6 };
    expect(sumMetrics([m, m])).toEqual({ impressions: 2, reach: 4, engagements: 6, clicks: 8, saves: 10, shares: 12 });
  });
});

describe("finanças: fluxo de caixa, vencidas e rentabilidade", () => {
  it("13 semanas desde hoje; o vencido conta na primeira; o que passa da janela fica de fora", () => {
    const weeks = cashflowWeeks(
      [{ at: new Date(TODAY.getTime() - 10 * DAY), amountMinor: 100n }, { at: new Date(TODAY.getTime() + 8 * DAY), amountMinor: 50n }, { at: new Date(TODAY.getTime() + 200 * DAY), amountMinor: 999n }],
      [{ at: new Date(TODAY.getTime() + 6 * DAY), amountMinor: 30n }],
      TODAY,
    );
    expect(weeks).toHaveLength(13);
    expect(weeks[0]).toMatchObject({ inflowMinor: 100n, outflowMinor: 30n });
    expect(weeks[1]).toMatchObject({ inflowMinor: 50n, outflowMinor: 0n });
    expect(cashflowNet(weeks)).toBe(120n);
    expect(weeks[12]!.end.getTime() - TODAY.getTime()).toBe(91 * DAY);
  });

  it("vencida: com valor em dívida e prazo passado (ou marcada); paga, anulada e rascunho nunca", () => {
    const base = { status: "ISSUED", dueAt: new Date(NOW.getTime() - DAY), dueMinor: 10n };
    expect(invoiceIsOverdue(base, NOW)).toBe(true);
    expect(invoiceIsOverdue({ ...base, dueAt: new Date(NOW.getTime() + DAY) }, NOW)).toBe(false);
    expect(invoiceIsOverdue({ ...base, dueMinor: 0n }, NOW)).toBe(false);
    expect(invoiceIsOverdue({ ...base, status: "VOID" }, NOW)).toBe(false);
    expect(invoiceIsOverdue({ ...base, status: "OVERDUE", dueAt: null }, NOW)).toBe(true);
  });

  it("resultado = facturado − despesas − contas pagas; margem só com facturado", () => {
    expect(profit({ key: "p", label: "P", currency: "AOA", invoicedMinor: 1000n, expensesMinor: 100n, payablesMinor: 150n })).toEqual({ resultMinor: 750n, marginPct: 75 });
    expect(profit({ key: "p", label: "P", currency: "AOA", invoicedMinor: 0n, expensesMinor: 100n, payablesMinor: 0n })).toEqual({ resultMinor: -100n, marginPct: null });
  });

  it("o texto do relatório diz que não é o saldo bancário e leva a nota no fim", () => {
    const t = financeReportText({ monthLabel: "Nov", lines: [{ label: "Recebido", value: "1 Kz" }], cashflow: { inflow: "a", outflow: "b", net: "c" }, note: "Ver a factura 3." });
    expect(t).toMatch(/não é o saldo bancário/);
    expect(t.endsWith("Ver a factura 3.")).toBe(true);
  });
});

// ── Financeiro ────────────────────────────────────────────────────────────────────────────────

function financeStore(over: Partial<FinanceStore> = {}) {
  const base = {
    kpis: vi.fn<FinanceStore["kpis"]>(async () => ({
      received: [{ currency: "AOA", amountMinor: 500n }], receivable: [{ currency: "AOA", amountMinor: 300n }, { currency: "USD", amountMinor: 7n }],
      overdue: [], teamExpenses: [{ currency: "AOA", amountMinor: 40n }], payablesPaid: [{ currency: "AOA", amountMinor: 60n }],
    })),
    cashflow: vi.fn<FinanceStore["cashflow"]>(async () => ({
      inflows: [{ at: new Date(NOW.getTime() + DAY), currency: "AOA", amountMinor: 300n }, { at: NOW, currency: "USD", amountMinor: 7n }],
      outflows: [{ at: new Date(NOW.getTime() + 2 * DAY), currency: "AOA", amountMinor: 120n }],
    })),
    invoices: vi.fn<FinanceStore["invoices"]>(async () => []),
    payables: vi.fn<FinanceStore["payables"]>(async () => []),
    profitability: vi.fn<FinanceStore["profitability"]>(async () => ({ projects: [], clients: [] })),
    projectOptions: vi.fn<FinanceStore["projectOptions"]>(async () => []),
    projectExists: vi.fn<FinanceStore["projectExists"]>(async () => true),
    payableFacts: vi.fn<FinanceStore["payableFacts"]>(async () => ({ id: "pay_1234567", status: "OPEN", payee: "Gráfica", currency: "AOA", amountMinor: 100n })),
    createPayable: vi.fn<FinanceStore["createPayable"]>(async () => ({ id: "pay_new1234" })),
    settlePayable: vi.fn<FinanceStore["settlePayable"]>(async () => "ok"),
  };
  return Object.assign(base, over);
}
const financeDeps = (store = financeStore(), allowed = true): FinanceDeps & { store: ReturnType<typeof financeStore> } => ({ store, limiter: limiter(allowed), clock: { now: () => NOW } });

function workDeps() {
  const store = { sendReport: vi.fn(async () => ({ notified: 1 })), listOwnFiles: vi.fn(async () => []) };
  return { deps: { store: store as unknown as WorkStore, limiter: limiter(), clock: { now: () => NOW } } satisfies WorkDeps, store };
}

const payable = { kind: "SUPPLIER", payee: "Gráfica Luanda", description: "", amount: "150 000", dueOn: "2026-12-05", projectId: "" };

describe("painel financeiro (ADR-036 N2 e N3)", () => {
  it("vistas: desconhecida volta à visão geral", () => {
    expect(parseFinanceView("pagar")).toBe("pagar");
    expect(parseFinanceView("x")).toBe("geral");
    expect(parseFinanceView(["pagar"])).toBe("geral");
  });

  it("o financeiro e o titular vêem os KPIs e o fluxo em AOA (as outras moedas ficam indicadas, nunca somadas)", async () => {
    for (const role of ["FINANCE_MANAGER", "OWNER"] as const) {
      const data = await loadFinanceOverview(financeDeps(), actorOf(role));
      expect(data?.kpis.expenses).toEqual([{ currency: "AOA", amountMinor: 100n }]);
      expect(data?.kpis.receivable.map((r) => r.currency)).toEqual(["AOA", "USD"]);
      expect(data?.cashflow[0]).toMatchObject({ inflowMinor: 300n, outflowMinor: 120n });
      expect(data?.kpis.projectedBalanceMinor).toBe(180n);
      expect(data?.otherCurrencies).toEqual(["USD"]);
    }
  });

  it("nenhum valor financeiro para o administrador, o comercial, o conteúdo e a produção: nem chegam à base", async () => {
    for (const role of ["ADMIN", "SALES", "CONTENT_MANAGER", "PRODUCER", "EDITOR", "STAFF"] as const) {
      const deps = financeDeps();
      expect(await loadFinanceOverview(deps, actorOf(role))).toBeNull();
      expect(await loadInvoices(deps, actorOf(role))).toBeNull();
      expect(await loadPayables(deps, actorOf(role))).toBeNull();
      expect(await loadProfitability(deps, actorOf(role))).toBeNull();
      expect(deps.store.kpis).not.toHaveBeenCalled();
      expect(deps.store.invoices).not.toHaveBeenCalled();
      expect(deps.store.payables).not.toHaveBeenCalled();
      expect(deps.store.profitability).not.toHaveBeenCalled();
    }
  });

  it("contas a pagar: regista quem tem payable:manage; o valor em Kz vira cêntimos; o vencimento é de Luanda", async () => {
    const deps = financeDeps();
    expect(await createPayable(deps, actorOf("FINANCE_MANAGER"), payable, REQ)).toEqual({ ok: true, id: "pay_new1234" });
    const sent = deps.store.createPayable.mock.calls[0]![1];
    expect(sent).toMatchObject({ kind: "SUPPLIER", payee: "Gráfica Luanda", amountMinor: 15_000_000n, currency: "AOA", description: null, projectId: null });
    expect(sent.dueOn.toISOString()).toBe("2026-12-05T00:00:00.000Z");
    for (const role of ["ADMIN", "SALES", "PRODUCER"] as const) {
      expect(await createPayable(deps, actorOf(role), payable, REQ)).toEqual({ ok: false, code: "forbidden" });
    }
    expect(deps.store.createPayable).toHaveBeenCalledTimes(1);
  });

  it("recusa antes da base: tipo, valor, data, mais de 2 anos, sinais < >, projecto de fora; e o limite de ritmo", async () => {
    const deps = financeDeps();
    const fin = actorOf("FINANCE_MANAGER");
    for (const bad of [{ kind: "LOAN" }, { amount: "0" }, { amount: "abc" }, { dueOn: "2026-02-30" }, { dueOn: "2029-01-01" }, { dueOn: "2025-01-01" }, { payee: "<b>x</b>" }, { projectId: "../x" }]) {
      expect((await createPayable(deps, fin, { ...payable, ...bad }, REQ)).ok).toBe(false);
    }
    expect(deps.store.createPayable).not.toHaveBeenCalled();
    const unknown = financeDeps(financeStore({ projectExists: vi.fn(async () => false) }));
    expect(await createPayable(unknown, fin, { ...payable, projectId: "proj_1234567" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    const blocked = financeDeps(financeStore(), false);
    expect(await createPayable(blocked, fin, payable, REQ)).toMatchObject({ ok: false, code: "rate_limited" });
  });

  it("pagar ou cancelar uma vez; já paga é conflito; outro estado inválido", async () => {
    const deps = financeDeps();
    const fin = actorOf("FINANCE_MANAGER");
    expect(await settlePayable(deps, fin, "pay_1234567", "PAID", REQ)).toEqual({ ok: true, status: "PAID" });
    expect(await settlePayable(deps, fin, "pay_1234567", "OPEN", REQ)).toMatchObject({ ok: false, code: "invalid" });
    const paid = financeDeps(financeStore({ payableFacts: vi.fn(async () => ({ id: "pay_1234567", status: "PAID" as const, payee: "x", currency: "AOA", amountMinor: 1n })) }));
    expect(await settlePayable(paid, fin, "pay_1234567", "CANCELLED", REQ)).toEqual({ ok: false, code: "conflict" });
    const raced = financeDeps(financeStore({ settlePayable: vi.fn(async () => "conflict" as const) }));
    expect(await settlePayable(raced, fin, "pay_1234567", "PAID", REQ)).toEqual({ ok: false, code: "conflict" });
    expect(await settlePayable(deps, actorOf("ADMIN"), "pay_1234567", "PAID", REQ)).toEqual({ ok: false, code: "forbidden" });
  });

  it("o relatório vai como reporte (que só o titular lê), com os valores e a nota", async () => {
    const work = workDeps();
    expect(await sendFinanceReport(financeDeps(), work.deps, actorOf("FINANCE_MANAGER"), "Atenção à factura 12.")).toEqual({ ok: true, notified: 1 });
    const sent = (work.store.sendReport.mock.calls[0] as unknown as [Actor, { kind: string; message: string }])[1];
    expect(sent.kind).toBe("UPDATE");
    expect(sent.message).toMatch(/Recebido no mês: 5,00/);
    expect(sent.message).toMatch(/Atenção à factura 12\.$/);
    expect(await sendFinanceReport(financeDeps(), work.deps, actorOf("ADMIN"), "")).toEqual({ ok: false, code: "forbidden" });
    expect(await sendFinanceReport(financeDeps(), work.deps, actorOf("FINANCE_MANAGER"), "<script>")).toMatchObject({ ok: false, code: "invalid" });
  });
});

// ── Comercial ─────────────────────────────────────────────────────────────────────────────────

const LEAD = "lead_1234567";
function salesStore(over: Partial<SalesStore> = {}) {
  const base = {
    kpis: vi.fn<SalesStore["kpis"]>(async () => ({
      negotiated: [{ currency: "AOA", amountMinor: 900n }], wonThisMonth: [{ currency: "AOA", amountMinor: 120n }], won90: 2, lost90: 3,
      commissionBase: [{ currency: "AOA", amountMinor: 90_000n }], target: { targetMinor: 400n, currency: "AOA", commissionBps: 500 },
    })),
    pipeline: vi.fn<SalesStore["pipeline"]>(async () => []),
    unassigned: vi.fn<SalesStore["unassigned"]>(async () => []),
    followUps: vi.fn<SalesStore["followUps"]>(async () => []),
    pendingProposals: vi.fn<SalesStore["pendingProposals"]>(async () => []),
    leadFacts: vi.fn<SalesStore["leadFacts"]>(async () => ({ id: LEAD, name: "Hotel", status: "QUALIFIED" as const, ownerId: "user-SALES" })),
    moveLead: vi.fn<SalesStore["moveLead"]>(async () => "ok"),
    setLeadValue: vi.fn<SalesStore["setLeadValue"]>(async () => "ok"),
    claimLead: vi.fn<SalesStore["claimLead"]>(async () => "ok"),
    addFollowUp: vi.fn<SalesStore["addFollowUp"]>(async () => ({ id: "act_1234567" })),
    followUpFacts: vi.fn<SalesStore["followUpFacts"]>(async () => ({ id: "act_1234567", userId: "user-SALES", done: false })),
    completeFollowUp: vi.fn<SalesStore["completeFollowUp"]>(async () => "ok"),
    sellers: vi.fn<SalesStore["sellers"]>(async () => []),
    setTarget: vi.fn<SalesStore["setTarget"]>(async () => "ok"),
  };
  return Object.assign(base, over);
}
const salesDeps = (store = salesStore(), allowed = true): SalesDeps & { store: ReturnType<typeof salesStore> } => ({ store, limiter: limiter(allowed), clock: { now: () => NOW } });

describe("painel comercial (ADR-036 N4 e N5)", () => {
  it("KPIs pessoais do comercial: meta, comissão sobre o recebido, conversão a 90 dias", async () => {
    const deps = salesDeps();
    const r = await loadSalesKpis(deps, actorOf("SALES"));
    expect(r?.withValues).toBe(true);
    expect(r?.kpis).toMatchObject({ conversionPct: 40, closed90: 5, target: { pct: 30 }, commission: { baseMinor: 90_000n, commissionMinor: 4500n, bps: 500 } });
    expect(deps.store.kpis.mock.calls[0]![1]).toMatchObject({ ownerId: "user-SALES" });
    expect(deps.store.kpis.mock.calls[0]![1].month.toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });

  it("o administrador trabalha pedidos mas sem valores: só a conversão", async () => {
    const r = await loadSalesKpis(salesDeps(), actorOf("ADMIN"));
    expect(r?.withValues).toBe(false);
    expect(r?.kpis).toMatchObject({ negotiated: [], wonThisMonth: [], target: null, commission: null, conversionPct: 40 });
    const deps = salesDeps();
    await loadSalesPipeline(deps, actorOf("ADMIN"));
    expect(deps.store.pipeline.mock.calls[0]![1].withValues).toBe(false);
  });

  it("o comercial vê os valores dos seus negócios, não os dos pedidos sem responsável (só dos seus, 🔒)", async () => {
    const deps = salesDeps();
    const r = await loadSalesPipeline(deps, actorOf("SALES"));
    expect(r?.canClaim).toBe(true);
    expect(deps.store.pipeline.mock.calls[0]![1].withValues).toBe(true);
    expect(deps.store.unassigned.mock.calls[0]![1].withValues).toBe(false);
    expect(r?.unassignedWithValues).toBe(false);
    // Quem vê todos os valores (o titular) vê-os também nos pedidos sem responsável.
    const owner = salesDeps();
    await loadSalesPipeline(owner, actorOf("OWNER"));
    expect(owner.store.unassigned.mock.calls[0]![1].withValues).toBe(true);
  });

  it("quem não trabalha pedidos (financeiro, conteúdo, produção) não abre o pipeline", async () => {
    for (const role of ["FINANCE_MANAGER", "CONTENT_MANAGER", "PRODUCER", "STAFF"] as const) {
      const deps = salesDeps();
      expect(await loadSalesKpis(deps, actorOf(role))).toBeNull();
      expect(await loadSalesPipeline(deps, actorOf(role))).toBeNull();
      expect(await loadFollowUps(deps, actorOf(role))).toBeNull();
      expect(deps.store.kpis).not.toHaveBeenCalled();
    }
  });

  it("mover só os seus negócios; etapa igual ou fechado→fechado é conflito; etapa inventada, inválida", async () => {
    const deps = salesDeps();
    const sales = actorOf("SALES");
    expect(await moveLeadStage(deps, sales, LEAD, "NEGOTIATION", REQ)).toEqual({ ok: true, status: "NEGOTIATION" });
    expect(await moveLeadStage(deps, sales, LEAD, "QUALIFIED", REQ)).toEqual({ ok: false, code: "conflict" });
    expect(await moveLeadStage(deps, sales, LEAD, "SIGNED", REQ)).toMatchObject({ ok: false, code: "invalid" });
    const other = salesDeps(salesStore({ leadFacts: vi.fn(async () => ({ id: LEAD, name: "x", status: "NEW" as const, ownerId: "user-outro" })) }));
    expect(await moveLeadStage(other, sales, LEAD, "CONTACTED", REQ)).toEqual({ ok: false, code: "not_found" });
    const won = salesDeps(salesStore({ leadFacts: vi.fn(async () => ({ id: LEAD, name: "x", status: "WON" as const, ownerId: "user-SALES" })) }));
    expect(await moveLeadStage(won, sales, LEAD, "LOST", REQ)).toEqual({ ok: false, code: "conflict" });
    expect(other.store.moveLead).not.toHaveBeenCalled();
  });

  it("o valor estimado exige finance:amounts: o comercial sim (os seus), o administrador não", async () => {
    const deps = salesDeps();
    expect(await setLeadValue(deps, actorOf("SALES"), LEAD, "500 000", REQ)).toEqual({ ok: true });
    expect(deps.store.setLeadValue.mock.calls[0]![2]).toBe(50_000_000n);
    expect(await setLeadValue(deps, actorOf("SALES"), LEAD, "", REQ)).toEqual({ ok: true });
    expect(deps.store.setLeadValue.mock.calls[1]![2]).toBeNull();
    expect(await setLeadValue(deps, actorOf("SALES"), LEAD, "muito", REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await setLeadValue(deps, actorOf("ADMIN"), LEAD, "1", REQ)).toEqual({ ok: false, code: "forbidden" });
  });

  it("assumir só pedidos sem responsável (dois ao mesmo tempo: só um fica)", async () => {
    const free = salesStore({ leadFacts: vi.fn(async () => ({ id: LEAD, name: "x", status: "NEW" as const, ownerId: null })) });
    expect(await claimLead(salesDeps(free), actorOf("SALES"), LEAD, REQ)).toEqual({ ok: true });
    expect(await claimLead(salesDeps(), actorOf("SALES"), LEAD, REQ)).toEqual({ ok: false, code: "conflict" });
    const raced = salesStore({ leadFacts: free.leadFacts, claimLead: vi.fn(async () => "conflict" as const) });
    expect(await claimLead(salesDeps(raced), actorOf("SALES"), LEAD, REQ)).toEqual({ ok: false, code: "conflict" });
    expect(await claimLead(salesDeps(free), actorOf("CONTENT_MANAGER"), LEAD, REQ)).toEqual({ ok: false, code: "forbidden" });
  });

  it("follow-up: hora de Luanda, de hoje a 12 meses, só nos seus negócios; concluir só o seu e uma vez", async () => {
    const deps = salesDeps();
    const sales = actorOf("SALES");
    const raw = { leadId: LEAD, type: "CALL", subject: "Ligar sobre a proposta", dueAt: "2026-11-26T15:00" };
    expect(await addFollowUp(deps, sales, raw)).toEqual({ ok: true, id: "act_1234567" });
    expect(deps.store.addFollowUp.mock.calls[0]![1].dueAt.toISOString()).toBe("2026-11-26T14:00:00.000Z");
    expect(await addFollowUp(deps, sales, { ...raw, dueAt: "2026-11-25T15:00" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await addFollowUp(deps, sales, { ...raw, dueAt: "2028-01-01T10:00" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await addFollowUp(deps, sales, { ...raw, type: "FAX" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await completeFollowUp(deps, sales, "act_1234567")).toEqual({ ok: true });
    const done = salesDeps(salesStore({ followUpFacts: vi.fn(async () => ({ id: "act_1234567", userId: "user-SALES", done: true })) }));
    expect(await completeFollowUp(done, sales, "act_1234567")).toEqual({ ok: false, code: "conflict" });
    const others = salesDeps(salesStore({ followUpFacts: vi.fn(async () => ({ id: "act_1234567", userId: "user-x", done: false })) }));
    expect(await completeFollowUp(others, sales, "act_1234567")).toEqual({ ok: false, code: "not_found" });
  });

  it("metas: só o titular; mês corrente ou seguintes; meta e comissão validadas; quem não é comercial recusa-se", async () => {
    const deps = salesDeps();
    const owner = actorOf("OWNER");
    const raw = { userId: "user-SALES1", month: "2026-12", target: "2 000 000", commission: "5" };
    expect(await setSalesTarget(deps, owner, raw, REQ)).toEqual({ ok: true });
    expect(deps.store.setTarget.mock.calls[0]![1]).toMatchObject({ targetMinor: 200_000_000n, commissionBps: 500 });
    expect(await setSalesTarget(deps, owner, { ...raw, month: "2026-10" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await setSalesTarget(deps, owner, { ...raw, commission: "120" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await setSalesTarget(deps, owner, { ...raw, target: "" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    const notSeller = salesDeps(salesStore({ setTarget: vi.fn(async () => "not_seller" as const) }));
    expect(await setSalesTarget(notSeller, owner, raw, REQ)).toMatchObject({ ok: false, code: "invalid" });
    for (const role of ["ADMIN", "FINANCE_MANAGER", "SALES"] as const) {
      expect(await setSalesTarget(deps, actorOf(role), raw, REQ)).toEqual({ ok: false, code: "forbidden" });
      expect(await loadSalesTargets(deps, actorOf(role), undefined)).toBeNull();
    }
    expect((await loadSalesTargets(deps, owner, "2027-01"))?.month.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

// ── Conteúdo ──────────────────────────────────────────────────────────────────────────────────

const POST = "post_1234567";
const facts = (over: Partial<PostFacts> = {}): PostFacts => ({ id: POST, status: "IDEA", platform: "INSTAGRAM", client: null, scheduledFor: null, ...over });
const row = (over: Partial<PostRow> = {}): PostRow => ({
  id: POST, status: "PUBLISHED", platform: "INSTAGRAM", format: "IMAGE", caption: "Texto", hashtags: [], client: { id: "cli_1234567", name: "Cliente" },
  scheduledFor: null, publishedAt: new Date(NOW.getTime() - DAY), externalUrl: null, piece: null, createdBy: "x", updatedAt: NOW, openRequests: 0,
  impressions: 100, reach: 80, engagements: 8, clicks: 1, saves: 0, shares: 0, ...over,
});
function contentStore(over: Partial<ContentStore> = {}) {
  const base = {
    readyPieces: vi.fn<ContentStore["readyPieces"]>(async () => []),
    posts: vi.fn<ContentStore["posts"]>(async () => []),
    clientOptions: vi.fn<ContentStore["clientOptions"]>(async () => [{ id: "cli_1234567", label: "Cliente" }]),
    producers: vi.fn<ContentStore["producers"]>(async () => [{ id: "user-PRODUCER", label: "Produtor" }]),
    pieceFacts: vi.fn<ContentStore["pieceFacts"]>(async () => ({ id: "job_1234567", title: "Spot", clientId: "cli_1234567", ready: true })),
    postFacts: vi.fn<ContentStore["postFacts"]>(async () => facts()),
    createIdea: vi.fn<ContentStore["createIdea"]>(async () => ({ id: "post_new1234" })),
    schedulePiece: vi.fn<ContentStore["schedulePiece"]>(async () => ({ id: "post_new1234" })),
    advancePost: vi.fn<ContentStore["advancePost"]>(async () => "ok"),
    updatePostText: vi.fn<ContentStore["updatePostText"]>(async () => "ok"),
    setMetrics: vi.fn<ContentStore["setMetrics"]>(async () => "ok"),
    requestPiece: vi.fn<ContentStore["requestPiece"]>(async () => ({ id: "task_1234567", notified: 1 })),
  };
  return Object.assign(base, over);
}
const contentDeps = (store = contentStore(), allowed = true): ContentDeps & { store: ReturnType<typeof contentStore> } => ({ store, limiter: limiter(allowed), clock: { now: () => NOW } });
const idea = { clientId: "", platform: "INSTAGRAM", format: "CAROUSEL", caption: "Bastidores da sessão", hashtags: "#Luanda bastidores" };

describe("painel de conteúdo (ADR-036 N6)", () => {
  it("o gestor de conteúdo cria ideias; as hashtags normalizam-se; cliente só da lista", async () => {
    const deps = contentDeps();
    const cm = actorOf("CONTENT_MANAGER");
    expect(await createIdea(deps, cm, idea, REQ)).toEqual({ ok: true, id: "post_new1234" });
    expect(deps.store.createIdea.mock.calls[0]![1]).toMatchObject({ clientId: null, hashtags: ["#luanda", "#bastidores"] });
    expect(deps.store.clientOptions).not.toHaveBeenCalled();
    expect(await createIdea(deps, cm, { ...idea, clientId: "cli_outro123" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(deps.store.clientOptions.mock.calls[0]![1]).toBe(false); // sem client:read: só os clientes das peças e publicações
    expect(await createIdea(deps, cm, { ...idea, platform: "MYSPACE" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await createIdea(deps, cm, { ...idea, caption: "<img>" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    for (const role of ["SALES", "FINANCE_MANAGER", "PRODUCER"] as const) {
      expect(await createIdea(deps, actorOf(role), idea, REQ)).toEqual({ ok: false, code: "forbidden" });
    }
  });

  it("agendar uma peça aprovada: data futura (Luanda), peça pronta, cliente da peça por omissão", async () => {
    const deps = contentDeps();
    const raw = { ...idea, editJobId: "job_1234567", scheduledFor: "2026-11-28T18:30" };
    expect(await schedulePiece(deps, actorOf("CONTENT_MANAGER"), raw, REQ)).toEqual({ ok: true, id: "post_new1234" });
    const sent = deps.store.schedulePiece.mock.calls[0]![1];
    expect(sent).toMatchObject({ clientId: "cli_1234567", editJobId: "job_1234567", pieceTitle: "Spot" });
    expect(sent.scheduledFor.toISOString()).toBe("2026-11-28T17:30:00.000Z");
    expect(await schedulePiece(deps, actorOf("CONTENT_MANAGER"), { ...raw, scheduledFor: "2026-11-26T10:00" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    const notReady = contentDeps(contentStore({ pieceFacts: vi.fn(async () => ({ id: "job_1234567", title: "x", clientId: null, ready: false })) }));
    expect(await schedulePiece(notReady, actorOf("CONTENT_MANAGER"), raw, REQ)).toEqual({ ok: false, code: "conflict" });
  });

  it("mudar de etapa: só as transições permitidas; agendar pede data futura; o endereço só ao publicar e em https", async () => {
    const cm = actorOf("CONTENT_MANAGER");
    const deps = contentDeps();
    expect(await advancePost(deps, cm, POST, { to: "COPY", scheduledFor: "", externalUrl: "" }, REQ)).toEqual({ ok: true, status: "COPY" });
    expect(await advancePost(deps, cm, POST, { to: "APPROVED", scheduledFor: "", externalUrl: "" }, REQ)).toEqual({ ok: false, code: "conflict" });
    expect(await advancePost(deps, cm, POST, { to: "COPY", scheduledFor: "", externalUrl: "https://x.ao/p" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    const approved = contentDeps(contentStore({ postFacts: vi.fn(async () => facts({ status: "APPROVED" })) }));
    expect(await advancePost(approved, cm, POST, { to: "SCHEDULED", scheduledFor: "", externalUrl: "" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await advancePost(approved, cm, POST, { to: "SCHEDULED", scheduledFor: "2026-12-01T09:00", externalUrl: "" }, REQ)).toEqual({ ok: true, status: "SCHEDULED" });
    expect(approved.store.advancePost.mock.calls[0]![3].scheduledFor?.toISOString()).toBe("2026-12-01T08:00:00.000Z");
    const scheduled = contentDeps(contentStore({ postFacts: vi.fn(async () => facts({ status: "SCHEDULED", scheduledFor: new Date(NOW.getTime() + DAY) })) }));
    expect(await advancePost(scheduled, cm, POST, { to: "PUBLISHED", scheduledFor: "", externalUrl: "http://x.ao" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await advancePost(scheduled, cm, POST, { to: "PUBLISHED", scheduledFor: "", externalUrl: "https://instagram.com/p/1" }, REQ)).toEqual({ ok: true, status: "PUBLISHED" });
    expect(await advancePost(deps, cm, POST, { to: "LIVE", scheduledFor: "", externalUrl: "" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
  });

  it("o comercial lê publicações mas não mexe; ninguém sem post:read chega à base", async () => {
    const deps = contentDeps();
    expect(await advancePost(deps, actorOf("SALES"), POST, { to: "COPY", scheduledFor: "", externalUrl: "" }, REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await advancePost(deps, actorOf("FINANCE_MANAGER"), POST, { to: "COPY", scheduledFor: "", externalUrl: "" }, REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await loadContentPipeline(deps, actorOf("FINANCE_MANAGER"))).toBeNull();
    expect(deps.store.posts).not.toHaveBeenCalled();
    const read = await loadContentPipeline(deps, actorOf("SALES"));
    expect(read?.can).toEqual({ create: false, approve: false, publish: false, request: false });
    expect(read?.ready).toBeNull();
    expect(read?.producers).toBeNull();
  });

  it("rever o texto só até à aprovação", async () => {
    const cm = actorOf("CONTENT_MANAGER");
    const raw = { platform: "TIKTOK", format: "REEL", caption: "Outro texto", hashtags: "" };
    expect(await updatePostText(contentDeps(), cm, POST, raw, REQ)).toEqual({ ok: true });
    const approved = contentDeps(contentStore({ postFacts: vi.fn(async () => facts({ status: "APPROVED" })) }));
    expect(await updatePostText(approved, cm, POST, raw, REQ)).toEqual({ ok: false, code: "conflict" });
  });

  it("métricas: só publicadas; inteiros; alcance não passa das impressões", async () => {
    const cm = actorOf("CONTENT_MANAGER");
    const published = contentDeps(contentStore({ postFacts: vi.fn(async () => facts({ status: "PUBLISHED" })) }));
    const raw = { reach: "4 200", impressions: "6 100", engagements: "310", clicks: "", saves: "12", shares: "8", externalUrl: "" };
    expect(await setPostMetrics(published, cm, POST, raw, REQ)).toEqual({ ok: true });
    expect(published.store.setMetrics.mock.calls[0]![2]).toEqual({ reach: 4200, impressions: 6100, engagements: 310, clicks: 0, saves: 12, shares: 8 });
    expect(await setPostMetrics(published, cm, POST, { ...raw, reach: "9 000" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await setPostMetrics(published, cm, POST, { ...raw, saves: "-1" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await setPostMetrics(contentDeps(), cm, POST, raw, REQ)).toEqual({ ok: false, code: "conflict" });
  });

  it("pedir peça ao Produtor: vira tarefa dele; publicação fechada, produtor de fora ou prazo passado recusam-se", async () => {
    const cm = actorOf("CONTENT_MANAGER");
    const deps = contentDeps();
    const raw = { postId: POST, producerId: "user-PRODUCER", title: "Fotos do produto", description: "", due: "2026-11-30" };
    expect(await requestPiece(deps, cm, raw, REQ)).toEqual({ ok: true, notified: 1 });
    expect(deps.store.requestPiece.mock.calls[0]![1]).toMatchObject({ producerId: "user-PRODUCER", description: null });
    expect(deps.store.requestPiece.mock.calls[0]![1].dueAt?.toISOString()).toBe("2026-11-30T17:00:00.000Z");
    expect(await requestPiece(deps, cm, { ...raw, producerId: "user-EDITOR" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await requestPiece(deps, cm, { ...raw, due: "2026-11-20" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    const closed = contentDeps(contentStore({ postFacts: vi.fn(async () => facts({ status: "PUBLISHED" })) }));
    expect(await requestPiece(closed, cm, raw, REQ)).toEqual({ ok: false, code: "conflict" });
    expect(await requestPiece(deps, actorOf("ADMIN"), raw, REQ)).toEqual({ ok: false, code: "forbidden" });
  });

  it("calendário: filtros validados (mês, cliente, rede); os dias contam-se em Luanda", async () => {
    expect(parseCalendarFilter({ mes: "2026-12", cliente: "cli_1234567", rede: "TIKTOK" }, NOW)).toMatchObject({ clientId: "cli_1234567", platform: "TIKTOK" });
    expect(parseCalendarFilter({ mes: "x", cliente: "'; drop", rede: "MYSPACE" }, NOW)).toMatchObject({ clientId: null, platform: null });
    const late = row({ status: "SCHEDULED", publishedAt: null, scheduledFor: new Date("2026-11-30T23:30:00Z") }); // 00:30 de 1/12 em Luanda
    const deps = contentDeps(contentStore({ posts: vi.fn(async () => [late]) }));
    const cal = await loadEditorialCalendar(deps, actorOf("CONTENT_MANAGER"), parseCalendarFilter({ mes: "2026-12" }, NOW));
    expect(cal?.days.map((d) => d.day)).toEqual(["2026-12-01"]);
    const q = deps.store.posts.mock.calls[0]![1];
    expect(q.from?.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(q.to?.toISOString()).toBe("2026-12-31T23:00:00.000Z");
  });

  it("relatório mensal: por cliente, com as métricas somadas e a taxa de interacção", async () => {
    const deps = contentDeps(contentStore({ posts: vi.fn(async () => [row(), row({ id: "post_2345678", platform: "TIKTOK", reach: 20, engagements: 2 })]) }));
    const r = await loadMonthlyReport(deps, actorOf("CONTENT_MANAGER"), "2026-11", null);
    expect(r?.totals).toMatchObject({ count: 2, reach: 100, engagements: 10, engagementPct: 10 });
    expect(r?.clients[0]).toMatchObject({ client: "Cliente", engagementPct: 10 });
    expect(r?.clients[0]?.byPlatform.map((p) => p.platform).sort()).toEqual(["INSTAGRAM", "TIKTOK"]);
  });
});
