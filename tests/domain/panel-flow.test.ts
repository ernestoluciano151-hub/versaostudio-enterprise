// Fase 8 (ADR-037): as regras puras do fluxo (fases um passo, código do projecto, fases do mapa) e os casos de uso
// com uma base falsa: quem passa à produção, quem muda fases, quem vê «Prontos a facturar» e o Mapa de Fluxo, e a
// validação antes de tocar na base. As mesmas regras repetem-se na base (tests/db/flow.test.ts).
import { describe, expect, it, vi } from "vitest";
import {
  type FlowDeps, type FlowStore, type LeadForProject, flowStages, loadFlowMap, loadReadyToInvoice, loadWonToProduce, moveProjectStage, movesStages,
  startProduction,
} from "@/application/panels/flow";
import type { Actor } from "@/domain/identity/authorization";
import { STAFF_ROLES, type StaffRole } from "@/domain/identity/permissions";
import { FLOW_STEPS, PROJECT_STATUS_LABEL, isPipelineStatus, nextProjectCode, projectCodeBase, stageIndex, stageStep } from "@/domain/panels/flow";

const NOW = new Date("2026-11-26T10:00:00Z"); // 11:00 em Luanda
const REQ = { ip: "127.0.0.1", userAgent: "vitest" };
const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const actorOf = (role: StaffRole, userId = `user-${role}`, grants: Actor["grants"] = []): Actor => ({ userId, organizationId: "org-1", role, grants });

const lead = (over: Partial<LeadForProject> = {}): LeadForProject => ({
  id: ID1, name: "Ana", company: "Banco Angolano de Investimentos", email: "ana@bai.ao", phone: null, status: "WON", ownerId: "user-SALES",
  convertedClientId: null, projectId: null, ...over,
});

function deps(store: Partial<FlowStore> = {}, allowed = true): FlowDeps & { store: FlowStore } {
  const full: FlowStore = {
    wonWithoutProject: vi.fn(async () => []),
    leadForProject: vi.fn(async () => lead()),
    startProduction: vi.fn(async () => ({ projectId: ID2, code: "BAI-2026-1", clientCreated: true, notified: 2 })),
    projectStageFacts: vi.fn(async () => ({ id: ID2, code: "BAI-2026-1", name: "Spot", status: "BRIEFING" as const })),
    moveStage: vi.fn(async () => ({ notified: 1 })),
    readyToInvoice: vi.fn(async () => []),
    flow: vi.fn(async () => ({
      project: null, projectOptions: [], people: {},
      counts: { wonToProduce: 0, briefing: 0, activeProjects: 0, openShoots: 0, openEdits: 0, readyForContent: 0, readyToInvoice: 0, pendingApprovals: 0 },
    })),
    ...store,
  };
  return { store: full, limiter: { hit: vi.fn(async () => ({ allowed, retryAfterSeconds: allowed ? 0 : 60 })) }, clock: { now: () => NOW } };
}

const FORM = { name: "Spot institucional", type: "AUDIOVISUAL_PRODUCTION", target: "2026-12-15", email: "" };

// ── Regras puras ──────────────────────────────────────────────────────────────────────────────

describe("fases do projecto: um passo de cada vez", () => {
  it("avança e recua uma fase; nas pontas e fora das seis fases, nada", () => {
    expect(stageStep("BRIEFING", "next")).toBe("PRE_PRODUCTION");
    expect(stageStep("POST_PRODUCTION", "back")).toBe("PRODUCTION");
    expect(stageStep("CLIENT_REVIEW", "next")).toBe("DELIVERED");
    expect(stageStep("BRIEFING", "back")).toBeNull();
    expect(stageStep("DELIVERED", "next")).toBeNull();
    expect(stageStep("LIVE", "next")).toBeNull();
    expect(stageStep("CANCELLED", "back")).toBeNull();
  });

  it("as seis fases têm posição 0 a 5 e os nomes do prompt", () => {
    expect(["BRIEFING", "PRE_PRODUCTION", "PRODUCTION", "POST_PRODUCTION", "CLIENT_REVIEW", "DELIVERED"].map(stageIndex)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(stageIndex("CLOSED")).toBeNull();
    expect(isPipelineStatus("LIVE")).toBe(false);
    expect([PROJECT_STATUS_LABEL.PRODUCTION, PROJECT_STATUS_LABEL.POST_PRODUCTION, PROJECT_STATUS_LABEL.CLIENT_REVIEW, PROJECT_STATUS_LABEL.DELIVERED])
      .toEqual(["Captação", "Edição", "Revisão", "Entrega"]);
  });
});

describe("código do projecto", () => {
  it("iniciais das palavras com significado, sem acentos nem «de», «Lda»…", () => {
    expect(projectCodeBase("Banco Angolano de Investimentos")).toBe("BAI");
    expect(projectCodeBase("Sonangol")).toBe("SONAN");
    expect(projectCodeBase("Água e Energia, Lda")).toBe("AE");
    expect(projectCodeBase("Ministério da Cultura Turismo e Ambiente de Angola Sul")).toBe("MCTAA");
    expect(projectCodeBase("Zé")).toBe("ZE");
    expect(projectCodeBase("X")).toBe("XPRJ");
    expect(projectCodeBase("— Lda —")).toBe("PRJ");
  });

  it("o seguinte é o maior já usado + 1, por base e ano", () => {
    expect(nextProjectCode("BAI", 2026, [])).toBe("BAI-2026-1");
    expect(nextProjectCode("BAI", 2026, ["BAI-2026-7", "BAI-2026-1", "BAI-2025-30", "BAIX-2026-9", "BAI-2026-abc"])).toBe("BAI-2026-8");
  });
});

describe("fases no Mapa de Fluxo", () => {
  const at = (h: number) => new Date(`2026-11-2${h}T09:00:00Z`);
  it("feitas, a actual e as que faltam, com a última entrada em cada uma", () => {
    const stages = flowStages({
      status: "PRODUCTION",
      transitions: [
        { at: at(1), from: null, to: "BRIEFING", cause: "LEAD_WON", actor: "Comercial" },
        { at: at(2), from: "BRIEFING", to: "PRE_PRODUCTION", cause: "MANUAL", actor: "Produtor" },
        { at: at(3), from: "PRE_PRODUCTION", to: "PRODUCTION", cause: "MANUAL", actor: "Produtor" },
        { at: at(4), from: "PRODUCTION", to: "PRE_PRODUCTION", cause: "MANUAL", actor: "Titular" },
        { at: at(5), from: "PRE_PRODUCTION", to: "PRODUCTION", cause: "MANUAL", actor: null },
      ],
    });
    expect(stages.map((s) => s.state)).toEqual(["done", "done", "current", "next", "next", "next"]);
    expect(stages[1]).toMatchObject({ enteredAt: at(4), by: "Titular" });
    expect(stages[2]).toMatchObject({ enteredAt: at(5), by: null });
    expect(stages[3]).toMatchObject({ enteredAt: null, by: null });
  });

  it("um projecto fora das seis fases não marca nenhuma; sem histórico, sem datas", () => {
    expect(flowStages({ status: "LIVE", transitions: [] }).every((s) => s.state === "next")).toBe(true);
    expect(flowStages({ status: "CLIENT_REVIEW", transitions: [] }).map((s) => s.enteredAt)).toEqual([null, null, null, null, null, null]);
  });

  it("os passos do diagrama são seis, com textos fixos", () => {
    expect(FLOW_STEPS.map((s) => s.number)).toEqual(["01", "02", "03", "04", "05", "06"]);
    expect(FLOW_STEPS.filter((s) => s.automatic).map((s) => s.key)).toEqual(["SALES", "CAPTURE", "FINANCE_MANAGER"]);
  });
});

// ── Casos de uso ──────────────────────────────────────────────────────────────────────────────

describe("«Passar para Produção»", () => {
  it("só quem trabalha negócios e cria projectos em toda a organização vê a lista", async () => {
    const allowed: StaffRole[] = [];
    for (const role of STAFF_ROLES) if ((await loadWonToProduce(deps(), actorOf(role))) !== null) allowed.push(role);
    expect(allowed.sort()).toEqual(["ADMIN", "FINANCE_MANAGER", "OWNER"]);
  });

  it("cria com os dados do formulário, o e-mail do pedido e o ano de Luanda", async () => {
    const d = deps();
    const r = await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, FORM, REQ);
    expect(r).toEqual({ ok: true, projectId: ID2, code: "BAI-2026-1", clientCreated: true });
    expect(d.store.startProduction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      name: "Spot institucional", type: "AUDIOVISUAL_PRODUCTION", clientEmail: "ana@bai.ao", year: 2026, targetDate: new Date("2026-12-15T22:59:00.000Z"),
    }), REQ);
  });

  it("o ano é o de Luanda: 31/12 às 23:30 UTC já é 2027", async () => {
    const d = deps();
    d.clock.now = () => new Date("2026-12-31T23:30:00Z");
    await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, { ...FORM, target: "" }, REQ);
    expect(d.store.startProduction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ year: 2027, targetDate: null }), REQ);
  });

  it("recusa antes de tocar na base: papel, id, nome, tipo, data, prazo no passado", async () => {
    const d = deps();
    expect(await startProduction(d, actorOf("PRODUCER"), ID1, FORM, REQ)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), "x", FORM, REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, { ...FORM, name: "ab" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, { ...FORM, name: "<b>Spot</b>" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, { ...FORM, type: "CASAMENTO" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, { ...FORM, target: "2026-02-30" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, { ...FORM, target: "2026-11-25" }, REQ)).toMatchObject({ ok: false, message: "O prazo não pode ser no passado." });
    expect(d.store.leadForProject).not.toHaveBeenCalled();
    // Hoje (em Luanda) ainda vale.
    expect(await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, { ...FORM, target: "2026-11-26" }, REQ)).toMatchObject({ ok: true });
  });

  it("só o negócio ganho do próprio, sem projecto", async () => {
    const r = async (l: LeadForProject | null) => startProduction(deps({ leadForProject: vi.fn(async () => l) }), actorOf("FINANCE_MANAGER", "user-SALES"), ID1, FORM, REQ);
    expect(await r(null)).toMatchObject({ ok: false, code: "not_found" });
    expect(await r(lead({ ownerId: "outro" }))).toMatchObject({ ok: false, code: "not_found" });
    expect(await r(lead({ status: "NEGOTIATION" }))).toMatchObject({ ok: false, code: "conflict" });
    expect(await r(lead({ projectId: ID2 }))).toMatchObject({ ok: false, code: "conflict" });
  });

  it("sem cliente e sem e-mail no pedido, pede-o; o escrito vai em minúsculas", async () => {
    const d = deps({ leadForProject: vi.fn(async () => lead({ email: null })) });
    expect(await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, FORM, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, { ...FORM, email: "Geral@Cliente.AO" }, REQ)).toMatchObject({ ok: true });
    expect(d.store.startProduction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ clientEmail: "geral@cliente.ao" }), REQ);
  });

  it("com cliente já convertido, o e-mail não conta", async () => {
    const d = deps({ leadForProject: vi.fn(async () => lead({ email: null, convertedClientId: ID2 })) });
    expect(await startProduction(d, actorOf("FINANCE_MANAGER", "user-SALES"), ID1, FORM, REQ)).toMatchObject({ ok: true });
    expect(d.store.startProduction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ clientEmail: null }), REQ);
  });

  it("limite de escrita, conflito e cliente eliminado", async () => {
    expect(await startProduction(deps({}, false), actorOf("FINANCE_MANAGER", "user-SALES"), ID1, FORM, REQ)).toMatchObject({ ok: false, code: "rate_limited" });
    expect(await startProduction(deps({ startProduction: vi.fn(async () => "conflict" as const) }), actorOf("FINANCE_MANAGER", "user-SALES"), ID1, FORM, REQ)).toMatchObject({ ok: false, code: "conflict" });
    expect(await startProduction(deps({ startProduction: vi.fn(async () => "client_deleted" as const) }), actorOf("FINANCE_MANAGER", "user-SALES"), ID1, FORM, REQ)).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("fase do projecto à mão", () => {
  it("só OWNER, ADMIN e PRODUCER (ou concessão pontual com leitura da produção)", () => {
    expect(STAFF_ROLES.filter((r) => movesStages(actorOf(r))).sort()).toEqual(["ADMIN", "OWNER", "PRODUCER"]);
    expect(movesStages(actorOf("PRODUCER", "e", ["project:update"]))).toBe(true);
    expect(movesStages(actorOf("FINANCE_MANAGER", "s", ["project:update"]))).toBe(false);
  });

  it("um passo: avança, recua; nas pontas é conflito", async () => {
    const d = deps();
    expect(await moveProjectStage(d, actorOf("PRODUCER"), ID2, "next", REQ)).toEqual({ ok: true, to: "PRE_PRODUCTION", notified: 1 });
    expect(await moveProjectStage(d, actorOf("PRODUCER"), ID2, "back", REQ)).toMatchObject({ ok: false, code: "conflict" });
    const end = deps({ projectStageFacts: vi.fn(async () => ({ id: ID2, code: "X", name: "Y", status: "DELIVERED" as const })) });
    expect(await moveProjectStage(end, actorOf("OWNER"), ID2, "next", REQ)).toMatchObject({ ok: false, code: "conflict" });
    const live = deps({ projectStageFacts: vi.fn(async () => ({ id: ID2, code: "X", name: "Y", status: "LIVE" as const })) });
    expect(await moveProjectStage(live, actorOf("OWNER"), ID2, "back", REQ)).toMatchObject({ ok: false, code: "conflict" });
    expect(end.store.moveStage).not.toHaveBeenCalled();
  });

  it("recusa antes de tocar na base: papel, direcção, id, limite; projecto que não existe", async () => {
    const d = deps();
    expect(await moveProjectStage(d, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), ID2, "next", REQ)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await moveProjectStage(d, actorOf("PRODUCER"), ID2, "jump", REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await moveProjectStage(d, actorOf("PRODUCER"), "x", "next", REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(d.store.projectStageFacts).not.toHaveBeenCalled();
    expect(await moveProjectStage(deps({}, false), actorOf("PRODUCER"), ID2, "next", REQ)).toMatchObject({ ok: false, code: "rate_limited" });
    expect(await moveProjectStage(deps({ projectStageFacts: vi.fn(async () => null) }), actorOf("PRODUCER"), ID2, "next", REQ)).toMatchObject({ ok: false, code: "not_found" });
    expect(await moveProjectStage(deps({ moveStage: vi.fn(async () => "conflict" as const) }), actorOf("PRODUCER"), ID2, "next", REQ)).toMatchObject({ ok: false, code: "conflict" });
  });
});

describe("«Prontos a facturar» e Mapa de Fluxo", () => {
  it("«Prontos a facturar»: só quem lê as facturas de toda a organização", async () => {
    const allowed: StaffRole[] = [];
    for (const role of STAFF_ROLES) if ((await loadReadyToInvoice(deps(), actorOf(role))) !== null) allowed.push(role);
    expect(allowed.sort()).toEqual(["FINANCE_MANAGER", "OWNER"]);
  });

  it("Mapa de Fluxo: só quem supervisiona; um id inválido é ignorado", async () => {
    const allowed: StaffRole[] = [];
    for (const role of STAFF_ROLES) if ((await loadFlowMap(deps(), actorOf(role), undefined)) !== null) allowed.push(role);
    expect(allowed.sort()).toEqual(["ADMIN", "OWNER"]);
    const d = deps();
    await loadFlowMap(d, actorOf("OWNER"), "'; DROP TABLE");
    await loadFlowMap(d, actorOf("OWNER"), ID2);
    expect(vi.mocked(d.store.flow).mock.calls.map((c) => c[1])).toEqual([null, ID2]);
  });

  it("o mapa junta as fases e diz quando o projecto está fora delas", async () => {
    const d = deps({
      flow: vi.fn(async () => ({
        project: { id: ID2, code: "BAI-2026-1", name: "Spot", client: "BAI", status: "CLOSED" as const, targetDate: null, transitions: [] },
        projectOptions: [], people: {},
        counts: { wonToProduce: 0, briefing: 0, activeProjects: 0, openShoots: 0, openEdits: 0, readyForContent: 0, readyToInvoice: 0, pendingApprovals: 0 },
      })),
    });
    const map = await loadFlowMap(d, actorOf("ADMIN"), undefined);
    expect(map?.project?.outsidePipeline).toBe(true);
    expect(map?.project?.stages).toHaveLength(6);
  });
});
