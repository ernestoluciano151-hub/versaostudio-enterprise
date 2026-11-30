// Painéis de negócio (ADR-036, Fase 7): o que cada peça mostra a quem, e sobretudo o que não mostra — valores a quem
// não os pode ver, formulários a quem não pode agir — e as server actions (todas resolvem a sessão).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PostPipeline, PublishedMetrics, ReadyPieces, EditorialCalendar } from "@/app/admin/_components/panel/content";
import { CashFlowChart, FinanceKpis, InvoiceList, Payables } from "@/app/admin/_components/panel/finance";
import { SalesKpiCards, SalesPipelineBoard, SalesTargets } from "@/app/admin/_components/panel/sales";
import type { PostRow } from "@/application/panels/content";
import type { LeadCard, SalesPipeline } from "@/application/panels/sales";
import { LEAD_STATUSES, cashflowWeeks } from "@/domain/panels/business";

const NOW = new Date("2026-11-26T09:00:00Z"); // 10:00 em Luanda
const TODAY = new Date("2026-11-25T23:00:00Z");
const H = 3_600_000;
const noop = async () => ({});
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("painel financeiro", () => {
  it("os KPIs dizem que o saldo previsto não é o saldo bancário; outras moedas em nota, nunca somadas", () => {
    const out = html(createElement(FinanceKpis, { kpis: {
      received: [{ currency: "AOA", amountMinor: 100_00n }, { currency: "USD", amountMinor: 50_00n }], receivable: [], overdue: [], expenses: [], projectedBalanceMinor: -5_00n,
    } }));
    expect(out).toContain("Não é o saldo bancário");
    expect(out).toContain("Noutras moedas:");
    expect(out).toMatch(/100,00\s?AOA/);
  });

  it("o fluxo de caixa sem movimentos é um estado vazio; com movimentos tem legenda e tabela", () => {
    expect(html(createElement(CashFlowChart, { weeks: cashflowWeeks([], [], TODAY), otherCurrencies: [] }))).toContain("Sem entradas nem saídas previstas");
    const out = html(createElement(CashFlowChart, { weeks: cashflowWeeks([{ at: TODAY, amountMinor: 100_00n }], [{ at: TODAY, amountMinor: 300_00n }], TODAY), otherCurrencies: ["USD"] }));
    expect(out).toContain("Entradas previstas");
    expect(out).toContain("Saídas previstas");
    expect(out).toContain("Ver os valores em tabela");
    expect(out).toContain("Ficam de fora os valores em USD");
    expect(out).toContain("text-danger"); // a semana com saldo negativo
  });

  it("facturas: o VN INVOICE aparece como «por ligar» (sem número inventado); vencida em texto", () => {
    const out = html(createElement(InvoiceList, { now: NOW, rows: [{
      id: "i1", number: "FT 1", type: "INVOICE", status: "ISSUED", client: "Cliente", project: null, currency: "AOA", totalMinor: 10_00n, dueMinor: 10_00n,
      issuedAt: new Date(NOW.getTime() - 40 * 24 * H), dueAt: new Date(NOW.getTime() - 24 * H), vnInvoiceId: null,
    }] }));
    expect(out).toContain("VN INVOICE: por ligar");
    expect(out).toContain("Por ligar");
    expect(out).toContain("Vencida");
  });

  it("contas a pagar: formulário, botões com o nome de quem recebe, vencidas em destaque", () => {
    const out = html(createElement(Payables, {
      today: "2026-11-26", create: noop, settle: noop, vista: "pagar", projects: [],
      open: [{ id: "y1", kind: "SUPPLIER", payee: "Gráfica", description: null, currency: "AOA", amountMinor: 50_00n, dueOn: new Date("2026-11-20T00:00:00Z"), status: "OPEN", project: null, paidAt: null, createdBy: "F" }],
      recent: [],
    }));
    expect(out).toContain('name="payee"');
    expect(out).toContain('aria-label="Marcar como paga: Gráfica"');
    expect(out).toContain("Venceu a 20/11/2026");
    expect(out).not.toContain('name="projectId"'); // sem project:read, sem lista de projectos
    // Os salários não se registam à mão: chegam autorizados pelo titular (ADR-039).
    expect(out).toContain('<option value="SUPPLIER">Fornecedor</option>');
    expect(out).not.toContain('<option value="SALARY">');
  });

  it("um salário autorizado aparece com o mês e quem o autorizou, para creditar", () => {
    const out = html(createElement(Payables, {
      today: "2026-11-26", create: noop, settle: noop, vista: "pagar", projects: [],
      open: [{ id: "y2", kind: "SALARY", payee: "Ana Editora", description: "novembro de 2026, autorizado por Titular", currency: "AOA", amountMinor: 250_000_00n, dueOn: new Date("2026-11-30T00:00:00Z"), status: "OPEN", project: null, paidAt: null, createdBy: "Titular" }],
      recent: [],
    }));
    expect(out).toContain("Salário · novembro de 2026, autorizado por Titular");
    expect(out).toContain('aria-label="Marcar como paga: Ana Editora"');
  });
});

const lead = (status: LeadCard["status"], value: bigint | null): LeadCard => ({
  id: `l-${status}`, name: `Negócio ${status}`, company: null, status, currency: "AOA", estimatedValueMinor: value, updatedAt: NOW, closedAt: null, nextFollowUpAt: null,
});
const pipeline = (over: Partial<SalesPipeline>): SalesPipeline => ({
  stages: LEAD_STATUSES.map((status) => ({ status, leads: status === "QUALIFIED" ? [lead(status, over.withValues ? 500_00n : null)] : [] })),
  unassigned: null, wonThisMonth: [], withValues: true, unassignedWithValues: true, canClaim: false, ...over,
});
const salesActions = { move: noop, value: noop, claim: noop };

describe("painel comercial", () => {
  it("sem finance:amounts (administrador): só a conversão, nenhum valor nem formulário de valor", () => {
    const kpis = html(createElement(SalesKpiCards, { withValues: false, kpis: { negotiated: [], wonThisMonth: [], target: null, conversionPct: 40, closed90: 5 } }));
    expect(kpis).toContain("40 %");
    expect(kpis).not.toContain("AOA");
    expect(kpis).not.toContain("Comissão");
    const board = html(createElement(SalesPipelineBoard, { pipeline: pipeline({ withValues: false }), now: NOW, actions: salesActions, vista: "pipeline" }));
    expect(board).toContain("Negócio QUALIFIED");
    expect(board).not.toContain("AOA");
    expect(board).not.toContain('name="amount"');
    expect(board).not.toContain("Assumir");
  });

  it("com valores: o valor do negócio e o formulário; mover só para etapas permitidas", () => {
    const board = html(createElement(SalesPipelineBoard, { pipeline: pipeline({ withValues: true }), now: NOW, actions: salesActions, vista: "pipeline" }));
    expect(board).toMatch(/500,00\s?AOA/);
    expect(board).toContain('name="amount"');
    expect(board).not.toContain('<option value="QUALIFIED">'); // a etapa actual não é destino
    expect(board).toContain('<option value="NEGOTIATION">Negociação</option>');
  });

  it("o comercial: valores nos seus negócios, nenhuma coluna de valor nos pedidos sem responsável", () => {
    const unassigned = [{ ...lead("NEW", null), id: "l-livre", name: "Pedido livre" }];
    const board = html(createElement(SalesPipelineBoard, { pipeline: pipeline({ withValues: true, unassignedWithValues: false, unassigned, canClaim: true }), now: NOW, actions: salesActions, vista: "pipeline" }));
    expect(board).toContain("Pedido livre");
    expect(board).toMatch(/500,00\s?AOA/);
    expect(board).not.toMatch(/<th[^>]*>Valor estimado<\/th>/);
    const owner = html(createElement(SalesPipelineBoard, { pipeline: pipeline({ withValues: true, unassignedWithValues: true, unassigned, canClaim: true }), now: NOW, actions: salesActions, vista: "pipeline" }));
    expect(owner).toMatch(/<th[^>]*>Valor estimado<\/th>/);
  });

  it("sem meta definida diz-o; com meta mostra a barra com nome acessível", () => {
    const base = { negotiated: [], wonThisMonth: [{ currency: "AOA", amountMinor: 120_00n }], conversionPct: null, closed90: 0 };
    expect(html(createElement(SalesKpiCards, { withValues: true, kpis: { ...base, target: null } }))).toContain("ainda não definiu a sua meta");
    const out = html(createElement(SalesKpiCards, { withValues: true, kpis: { ...base, target: { targetMinor: 400_00n, currency: "AOA", pct: 30 } } }));
    expect(out).toContain('role="progressbar"');
    expect(out).toContain('aria-valuenow="30"');
    // Sem comissões (ADR-039): a equipa é assalariada.
    expect(out).not.toMatch(/comiss/i);
  });

  it("metas: meses passados não se editam; os actuais vêm preenchidos", () => {
    const sellers = [{ userId: "s1", name: "Comercial A", target: { targetMinor: 2_000_000_00n, currency: "AOA", setBy: "Titular", updatedAt: NOW } }];
    const current = new Date("2026-11-01T00:00:00Z");
    const now = html(createElement(SalesTargets, { month: current, current, sellers, hrefFor: (m: string) => `?mes=${m}`, action: noop }));
    expect(now).toContain('value="2000000"');
    expect(now).not.toContain('name="commission"');
    expect(now).not.toMatch(/Comissão em/);
    expect(now).toContain('href="?mes=2026-12"');
    const past = html(createElement(SalesTargets, { month: new Date("2026-10-01T00:00:00Z"), current, sellers, hrefFor: (m: string) => `?mes=${m}`, action: noop }));
    expect(past).not.toContain('name="target"');
    expect(past).toContain("as metas ficam como estavam");
  });
});

const post = (status: PostRow["status"], over: Partial<PostRow> = {}): PostRow => ({
  id: `p-${status}`, status, platform: "INSTAGRAM", format: "IMAGE", caption: `Texto ${status}`, hashtags: [], client: null, scheduledFor: null, publishedAt: null,
  externalUrl: null, piece: null, createdBy: "x", updatedAt: NOW, openRequests: 0, impressions: 10, reach: 8, engagements: 1, clicks: 0, saves: 0, shares: 0, ...over,
});
const postActions = { advance: noop, update: noop, request: noop };

describe("painel de conteúdo", () => {
  it("só leitura (comercial): nenhum botão nem formulário", () => {
    const out = html(createElement(PostPipeline, { posts: [post("IDEA"), post("PENDING_APPROVAL")], can: { create: false, approve: false, publish: false, request: false }, producers: null, now: NOW, actions: postActions, vista: "pipeline" }));
    expect(out).toContain("Texto IDEA");
    expect(out).not.toContain("<form");
    expect(out).not.toContain("Pedir peça");
  });

  it("quem cria mas não aprova não vê «Aprovar»; para trás diz «Voltar a»", () => {
    const out = html(createElement(PostPipeline, { posts: [post("PENDING_APPROVAL")], can: { create: true, approve: false, publish: false, request: false }, producers: null, now: NOW, actions: postActions, vista: "pipeline" }));
    expect(out).not.toContain(">Aprovar<");
    expect(out).toContain("Voltar a Design/Vídeo");
    expect(out).toContain("Rever o texto");
  });

  it("agendada: «Desagendar» e publicar com o endereço opcional; pedidos de peça só com produtores", () => {
    const out = html(createElement(PostPipeline, { posts: [post("SCHEDULED", { scheduledFor: new Date(NOW.getTime() + 26 * H) })], can: { create: true, approve: true, publish: true, request: true }, producers: [], now: NOW, actions: postActions, vista: "pipeline" }));
    expect(out).toContain("Desagendar");
    expect(out).toContain("Marcar como publicada");
    expect(out).toContain('name="externalUrl"');
    expect(out).toContain("Ainda não há produtor activo");
    expect(out).not.toContain("Rever o texto"); // depois de aprovada, o texto não muda
  });

  it("peças prontas: o cliente da peça vai escondido; sem peças, estado vazio honesto", () => {
    const pieces = [{ id: "j1", title: "Spot", format: "16:9", project: "EX-1", client: { id: "c1", name: "Cliente" }, sentToContentAt: NOW }];
    const out = html(createElement(ReadyPieces, { pieces, clients: [{ id: "c2", label: "Outro" }], now: NOW, action: noop, vista: "pipeline" }));
    expect(out).toContain('type="hidden" name="clientId" value="c1"');
    expect(out).not.toContain("Outro");
    expect(html(createElement(ReadyPieces, { pieces: [], clients: [], now: NOW, action: noop, vista: "pipeline" }))).toContain("Nenhuma peça por agendar");
  });

  it("métricas sem post:publish: só leitura; o endereço externo abre com noopener", () => {
    const rows = [post("PUBLISHED", { externalUrl: "https://example.com/p", publishedAt: NOW })];
    const ro = html(createElement(PublishedMetrics, { rows, canEdit: false, action: noop, vista: "metricas" }));
    expect(ro).not.toContain("<form");
    expect(ro).toContain('rel="noopener noreferrer nofollow"');
    expect(ro).toContain("12,5 % de interacção");
  });

  it("calendário: filtro GET com a vista; dias com a hora de Luanda", () => {
    const p = post("SCHEDULED", { scheduledFor: new Date("2026-11-26T17:30:00Z") });
    const out = html(createElement(EditorialCalendar, { base: "/admin/painel/conteudo", monthKey: "2026-11", month: new Date("2026-11-01T00:00:00Z"), clientId: null, platform: null, clients: [], days: [{ day: "2026-11-26", items: [p] }], total: 1 }));
    expect(out).toContain('method="get"');
    expect(out).toContain('name="vista" value="calendario"');
    expect(out).toContain("18:30");
  });
});

describe("server actions dos painéis de negócio", () => {
  const actions = readFileSync("src/app/admin/(painel)/painel/[papel]/business-actions.ts", "utf8");
  const page = readFileSync("src/app/admin/(painel)/painel/[papel]/page.tsx", "utf8");

  it("cada acção resolve quem está na sessão; nenhum campo diz quem age", () => {
    const exported = actions.match(/^export async function /gm)?.length ?? 0;
    expect(exported).toBe(20); // Fase 8: mais «Passar para Produção»; ADR-039: definir e autorizar salários.
    expect(actions.match(/await requireStaff\(\)/g)).toHaveLength(exported);
    // `userId` é o comercial a quem se define a meta (ou o membro a quem se define o salário), `producerId` quem recebe o
    // pedido e `assigneeId` o gestor financeiro que credita os salários: destinatários, nunca quem age.
    expect([...new Set([...actions.matchAll(/text\(form, "([a-zA-Z]+)"/g)].map((m) => m[1]))].sort()).toEqual([
      "activityId", "amount", "assigneeId", "caption", "clicks", "clientId", "decision", "description", "due", "dueAt", "dueOn", "editJobId",
      "email", "engagements", "externalUrl", "format", "from", "hashtags", "id", "impressions", "kind", "leadId", "month", "name", "note", "payableId", "payee", "platform",
      "postId", "producerId", "projectId", "reach", "saves", "scheduledFor", "shares", "subject", "target", "title", "to", "type", "userId", "vista",
    ]);
  });

  it("a página escolhe o painel pelo papel da sessão e cai em «O meu trabalho» na vista trabalho", () => {
    expect(page).toContain('if (view.role === "FINANCE_MANAGER")');
    expect(page).not.toContain('if (view.role === "SALES")');
    expect(page).toContain('if (view.role === "CONTENT_MANAGER")');
    expect(page.match(/if \(vista === "trabalho"\) return <MemberPanel/g)).toHaveLength(5);
    // ADR-040 D4: o pipeline e os follow-ups vivem no painel do financeiro e comercial.
    expect(page).toContain('case "pipeline"');
    expect(page).toContain('case "seguimento"');
    expect(page).toContain('case "metas"');
  });
});
