// Regras dos dados da Área do Cliente (ADR-036 Fase 4): fases dos projectos, estado das facturas, pedidos de
// serviço, mensagens e o relatório das redes. Sem base nem rede.
import { describe, expect, it } from "vitest";
import { CORE_SERVICE_KEYS } from "@/domain/content/core-services";
import { clientInvoiceState, isInvoiceVisibleToClient, openTotals, type InvoiceFacts } from "@/domain/portal/invoice-state";
import { normalizeMessageBody, validateMessageBody } from "@/domain/portal/messages";
import {
  isActiveProject, isVisibleToClient, PORTAL_PHASES, portalPhaseOf, PROJECT_STATUSES, PROJECT_TYPE_LABELS, projectProgress,
} from "@/domain/portal/project-phase";
import { luandaDateKey, parseDateKey, REQUEST_ATTACHMENTS, validateServiceRequest, type RequestDraft } from "@/domain/portal/service-request";
import { luandaMonthOf, luandaMonthRange, monthLabel, previousLuandaMonth, summarisePosts } from "@/domain/portal/social-report";
import { FILE_TYPES } from "@/domain/storage/file-type";

describe("fases do projecto", () => {
  it("cada estado tem a sua fase; o cancelado não aparece", () => {
    expect(PORTAL_PHASES.map((p) => p.label)).toEqual(["Briefing", "Proposta", "Produção", "Edição", "Revisão", "Entrega"]);
    expect(portalPhaseOf("BRIEFING")).toBe("briefing");
    expect(portalPhaseOf("PRE_PRODUCTION")).toBe("proposta");
    expect(portalPhaseOf("PRODUCTION")).toBe("producao");
    expect(portalPhaseOf("POST_PRODUCTION")).toBe("edicao");
    expect(portalPhaseOf("CLIENT_REVIEW")).toBe("revisao");
    for (const s of ["DELIVERED", "LIVE", "MAINTENANCE", "CLOSED"] as const) expect(portalPhaseOf(s)).toBe("entrega");
    expect(portalPhaseOf("CANCELLED")).toBeNull();
    expect(PROJECT_STATUSES.filter((s) => !isVisibleToClient(s))).toEqual(["CANCELLED"]);
  });

  it("activo = do briefing à revisão", () => {
    expect(PROJECT_STATUSES.filter(isActiveProject)).toEqual(["BRIEFING", "PRE_PRODUCTION", "PRODUCTION", "POST_PRODUCTION", "CLIENT_REVIEW"]);
  });

  it("percentagem: etapas concluídas, sem 100 antes da entrega; sem etapas, a posição da fase", () => {
    expect(projectProgress("CLIENT_REVIEW", { total: 6, done: 4 })).toBe(67);
    expect(projectProgress("CLIENT_REVIEW", { total: 4, done: 4 })).toBe(95);
    expect(projectProgress("PRODUCTION", { total: 0, done: 0 })).toBe(40);
    expect(projectProgress("BRIEFING", { total: 0, done: 0 })).toBe(0);
    expect(projectProgress("DELIVERED", { total: 5, done: 1 })).toBe(100);
    expect(projectProgress("CANCELLED", { total: 5, done: 5 })).toBe(0);
    expect(projectProgress("PRODUCTION", { total: 3, done: 9 })).toBe(95);
  });

  it("cada tipo de projecto tem rótulo de cliente", () => {
    expect(Object.values(PROJECT_TYPE_LABELS).every((l) => l.length > 0)).toBe(true);
  });
});

describe("facturas", () => {
  const now = new Date("2026-11-26T10:00:00Z");
  const base: InvoiceFacts = { status: "ISSUED", number: "FT VD2026/000101", issuedAt: new Date("2026-11-01T10:00:00Z"), dueAt: new Date("2026-12-10T10:00:00Z"), dueMinor: 100_00n };

  it("rascunhos, anuladas e documentos sem número nunca aparecem", () => {
    expect(isInvoiceVisibleToClient(base)).toBe(true);
    expect(isInvoiceVisibleToClient({ ...base, status: "DRAFT" })).toBe(false);
    expect(isInvoiceVisibleToClient({ ...base, status: "VOID" })).toBe(false);
    expect(isInvoiceVisibleToClient({ ...base, number: null })).toBe(false);
    expect(isInvoiceVisibleToClient({ ...base, issuedAt: null })).toBe(false);
  });

  it("paga, por pagar ou vencida", () => {
    expect(clientInvoiceState(base, now)).toBe("por_pagar");
    expect(clientInvoiceState({ ...base, status: "PAID", dueMinor: 0n }, now)).toBe("paga");
    expect(clientInvoiceState({ ...base, dueMinor: 0n }, now)).toBe("paga");
    expect(clientInvoiceState({ ...base, status: "OVERDUE" }, now)).toBe("vencida");
    expect(clientInvoiceState({ ...base, dueAt: new Date("2026-11-20T10:00:00Z") }, now)).toBe("vencida");
    expect(clientInvoiceState({ ...base, status: "PARTIALLY_PAID", dueAt: null }, now)).toBe("por_pagar");
  });

  it("em aberto por moeda, em bigint", () => {
    const totals = openTotals([
      { ...base, currency: "AOA", dueMinor: 3_249_000_00n },
      { ...base, currency: "AOA", status: "OVERDUE", dueMinor: 456_000_00n },
      { ...base, currency: "AOA", status: "PAID", dueMinor: 0n },
      { ...base, currency: "USD", dueMinor: 1_200_00n },
      { ...base, currency: "AOA", status: "DRAFT", dueMinor: 999n },
    ], now);
    expect(totals).toEqual([{ currency: "AOA", amountMinor: 3_705_000_00n }, { currency: "USD", amountMinor: 1_200_00n }]);
  });
});

describe("pedido de serviço", () => {
  const now = new Date("2026-11-26T23:30:00Z"); // 27/11 em Luanda
  const draft: RequestDraft = { serviceKey: "drone", description: "Imagens aéreas da nova sede em Talatona.", desiredBy: null, projectId: null, attachments: [] };

  it("só os 6 serviços", () => {
    for (const key of CORE_SERVICE_KEYS) expect(validateServiceRequest({ ...draft, serviceKey: key }, now).ok).toBe(true);
    const r = validateServiceRequest({ ...draft, serviceKey: "edicao" }, now);
    expect(r.ok === false && r.errors.serviceKey).toBe("Escolha um dos serviços.");
  });

  it("descrição de 20 a 2000 caracteres, normalizada", () => {
    expect(validateServiceRequest({ ...draft, description: "curto" }, now).ok).toBe(false);
    expect(validateServiceRequest({ ...draft, description: "x".repeat(2001) }, now).ok).toBe(false);
    const r = validateServiceRequest({ ...draft, description: "  Linha um\r\n\r\n\r\n\r\nLinha dois com mais texto  " }, now);
    expect(r.ok && r.value.description).toBe("Linha um\n\nLinha dois com mais texto");
  });

  it("prazo desejado: hoje em Luanda até um ano, data real", () => {
    expect(luandaDateKey(now)).toBe("2026-11-27");
    expect(validateServiceRequest({ ...draft, desiredBy: "2026-11-27" }, now).ok).toBe(true);
    expect(validateServiceRequest({ ...draft, desiredBy: "2026-11-26" }, now).ok).toBe(false);
    expect(validateServiceRequest({ ...draft, desiredBy: "2027-11-28" }, now).ok).toBe(true);
    expect(validateServiceRequest({ ...draft, desiredBy: "2027-11-29" }, now).ok).toBe(false);
    expect(validateServiceRequest({ ...draft, desiredBy: "2026-02-30" }, now).ok).toBe(false);
    expect(validateServiceRequest({ ...draft, desiredBy: "amanhã" }, now).ok).toBe(false);
    expect(validateServiceRequest({ ...draft, desiredBy: "  " }, now).ok).toBe(true);
    const r = validateServiceRequest({ ...draft, desiredBy: "2026-12-15" }, now);
    expect(r.ok && r.value.desiredBy?.toISOString()).toBe("2026-12-15T00:00:00.000Z");
    expect(parseDateKey("2026-13-01")).toBeNull();
  });

  it("anexos só com projecto, até 5, tipos e tamanho limitados", () => {
    const file = { name: "Briefing.pdf", sizeBytes: 2_000_000 };
    const noProject = validateServiceRequest({ ...draft, attachments: [file] }, now);
    expect(noProject.ok === false && noProject.errors.attachments).toMatch(/escolha o projecto/);
    expect(validateServiceRequest({ ...draft, projectId: "p1", attachments: [file] }, now).ok).toBe(true);
    expect(validateServiceRequest({ ...draft, projectId: "p1", attachments: Array(6).fill(file) }, now).ok).toBe(false);
    expect(validateServiceRequest({ ...draft, projectId: "p1", attachments: [{ name: "instalador.exe", sizeBytes: 10 }] }, now).ok).toBe(false);
    expect(validateServiceRequest({ ...draft, projectId: "p1", attachments: [{ name: "video.MOV", sizeBytes: 50 * 1024 * 1024 }] }, now).ok).toBe(true);
    expect(validateServiceRequest({ ...draft, projectId: "p1", attachments: [{ name: "video.mov", sizeBytes: 50 * 1024 * 1024 + 1 }] }, now).ok).toBe(false);
    expect(validateServiceRequest({ ...draft, projectId: "p1", attachments: [{ name: "vazio.pdf", sizeBytes: 0 }] }, now).ok).toBe(false);
  });

  it("os tipos aceites são todos tipos que o armazenamento já conhece", () => {
    for (const ext of REQUEST_ATTACHMENTS.extensions) expect(Object.keys(FILE_TYPES)).toContain(ext);
  });
});

describe("mensagens", () => {
  it("texto de 1 a 2000 caracteres, sem espaços nas pontas", () => {
    expect(validateMessageBody("   ")).toEqual({ ok: false, error: "Escreva a mensagem." });
    expect(validateMessageBody("x".repeat(2001)).ok).toBe(false);
    expect(validateMessageBody("  Olá, Mauro!  ")).toEqual({ ok: true, body: "Olá, Mauro!" });
    expect(normalizeMessageBody("a\n\n\n\nb")).toBe("a\n\nb");
  });
});

describe("relatório das redes", () => {
  it("soma por plataforma e taxa de interacção", () => {
    const s = summarisePosts([
      { platform: "INSTAGRAM", impressions: 2000, reach: 1000, engagements: 60, clicks: 5, shares: 2, saves: 3 },
      { platform: "INSTAGRAM", impressions: 4000, reach: 3000, engagements: 120, clicks: 5, shares: 2, saves: 3 },
      { platform: "TIKTOK", impressions: 9000, reach: 5000, engagements: 400, clicks: 0, shares: 50, saves: 10 },
      { platform: "FACEBOOK", impressions: -5, reach: Number.NaN, engagements: 0, clicks: 0, shares: 0, saves: 0 },
    ]);
    expect(s.posts).toBe(4);
    expect(s.reach).toBe(9000);
    expect(s.impressions).toBe(15000);
    expect(s.engagements).toBe(580);
    expect(s.engagementRatePerMille).toBe(64);
    expect(s.byPlatform.map((p) => [p.platform, p.posts, p.reach])).toEqual([["TIKTOK", 1, 5000], ["INSTAGRAM", 2, 4000], ["FACEBOOK", 1, 0]]);
    expect(summarisePosts([]).engagementRatePerMille).toBeNull();
  });

  it("meses de Luanda: o relatório é o do mês fechado", () => {
    const { start, end } = luandaMonthRange({ year: 2026, month: 11 });
    expect(start.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(luandaMonthOf(new Date("2026-11-30T23:30:00Z"))).toEqual({ year: 2026, month: 12 });
    expect(previousLuandaMonth(new Date("2026-01-10T10:00:00Z"))).toEqual({ year: 2025, month: 12 });
    expect(monthLabel({ year: 2026, month: 3 })).toBe("Março de 2026");
  });
});
