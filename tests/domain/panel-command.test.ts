// Centro de Comando e painel do Administrador (ADR-034, Fase 5): as regras puras (pipeline, margem, meses de
// Luanda, carga, ranking, equipamento, calendário, alertas) e os casos de uso com lojas falsas, papel a papel:
// quem não tem `finance:amounts` nunca recebe valores, quem não decide não decide, e ninguém decide o seu.
import { describe, expect, it, vi } from "vitest";
import {
  type AdminDeps, type AdminStore, createTask, dueFromDate, loadAudit, loadBoard, loadCalendar, loadEquipment, loadMemberDirectory, reassignTask,
} from "@/application/panels/admin-panel";
import {
  type CommandDeps, type CommandStore, commentOnMember, decideApproval, decideExpense, loadFeed, loadLiveTeam, loadOverview, loadPerformance,
  markReportRead, parseCommandView,
} from "@/application/panels/command-center";
import type { Actor } from "@/domain/identity/authorization";
import { STAFF_ROLES, type StaffRole } from "@/domain/identity/permissions";
import {
  equipmentState, groupByDay, lastMonths, marginPct, monthKeyOf, operationalAlerts, pipelineCounts, rankMembers, workloadShares,
} from "@/domain/panels/command";

const NOW = new Date("2026-11-25T14:00:00.000Z"); // 15:00 em Luanda
const H = 3600_000;
const REQ = { ip: "10.0.0.1", userAgent: "vitest" };

// ── Regras puras ──────────────────────────────────────────────────────────────────────────────

describe("pipeline", () => {
  it("as seis fases do prompt pelos estados do projecto; o resto fica de fora", () => {
    expect(pipelineCounts({ BRIEFING: 2, PRODUCTION: 3, DELIVERED: 1, LIVE: 9, CANCELLED: 4 })).toEqual([
      { key: "briefing", label: "Briefing", count: 2 },
      { key: "pre", label: "Pré-produção", count: 0 },
      { key: "captacao", label: "Captação", count: 3 },
      { key: "edicao", label: "Edição", count: 0 },
      { key: "revisao", label: "Revisão", count: 0 },
      { key: "entrega", label: "Entrega", count: 1 },
    ]);
  });
});

describe("margem estimada", () => {
  it("(facturado − custos) / facturado, arredondada a meio para longe do zero", () => {
    expect(marginPct(1000n, 125n)).toBe(88); // 87,5 → 88
    expect(marginPct(1000n, 0n)).toBe(100);
    expect(marginPct(1000n, 1125n)).toBe(-13); // −12,5 → −13
    expect(marginPct(3n, 1n)).toBe(67);
  });
  it("sem facturação positiva não há margem (null), nunca uma divisão por zero", () => {
    expect(marginPct(0n, 0n)).toBeNull();
    expect(marginPct(-10n, 5n)).toBeNull();
  });
});

describe("meses de Luanda", () => {
  it("os últimos seis, do mais antigo ao actual, contíguos e com a meia-noite de Luanda", () => {
    const m = lastMonths(NOW, 6);
    expect(m.map((x) => x.key)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(m[5]!.label).toBe("nov. 26");
    expect(m[5]!.start.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(m[5]!.end.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    for (let i = 1; i < m.length; i++) expect(m[i]!.start).toEqual(m[i - 1]!.end);
  });
  it("atravessa o ano e cai no mês certo à meia-noite de Luanda", () => {
    const m = lastMonths(new Date("2027-01-31T23:30:00.000Z"), 3); // 1 de Fevereiro às 00:30 em Luanda
    expect(m.map((x) => x.key)).toEqual(["2026-12", "2027-01", "2027-02"]);
    expect(monthKeyOf(new Date("2027-01-31T22:59:59.999Z"), m)).toBe("2027-01");
    expect(monthKeyOf(new Date("2027-01-31T23:00:00.000Z"), m)).toBe("2027-02");
    expect(monthKeyOf(new Date("2020-01-01T00:00:00.000Z"), m)).toBeNull();
  });
});

describe("equipa", () => {
  it("a carga é relativa a quem tem mais tarefas abertas; sem tarefas, zero", () => {
    expect(workloadShares([{ open: 4 }, { open: 2 }, { open: 0 }]).map((m) => m.load)).toEqual([100, 50, 0]);
    expect(workloadShares([{ open: 0 }]).map((m) => m.load)).toEqual([0]);
    expect(workloadShares([])).toEqual([]);
  });
  it("ranking: mais concluídas, depois % de prazos, depois o nome", () => {
    const r = rankMembers([
      { userId: "c", name: "Carla", completed: 5, withDue: 4, onTime: 2 },
      { userId: "a", name: "Ana", completed: 5, withDue: 4, onTime: 4 },
      { userId: "b", name: "Bruno", completed: 7, withDue: 0, onTime: 0 },
      { userId: "d", name: "Dário", completed: 0, withDue: 0, onTime: 0 },
      { userId: "e", name: "Eva", completed: 0, withDue: 0, onTime: 0 },
    ]);
    expect(r.map((x) => x.userId)).toEqual(["b", "a", "c", "d", "e"]);
    expect(r[0]!.onTimePct).toBeNull();
    expect(r[1]!.onTimePct).toBe(100);
  });
});

describe("equipamento", () => {
  const p = (fromH: number, toH: number) => ({ start: new Date(NOW.getTime() + fromH * H), end: new Date(NOW.getTime() + toH * H) });
  it("em uso quando uma reserva cobre agora; reservado com uma futura; senão disponível", () => {
    expect(equipmentState(true, [p(-1, 1)], NOW)).toEqual({ state: "in_use", next: p(-1, 1) });
    expect(equipmentState(true, [p(5, 6), p(2, 3)], NOW)).toEqual({ state: "reserved", next: p(2, 3) });
    expect(equipmentState(true, [], NOW)).toEqual({ state: "available", next: null });
    expect(equipmentState(true, [p(-3, 0)], NOW).state).toBe("available"); // o fim é exclusivo
  });
  it("desactivado no registo é «fora de serviço», mesmo com reservas", () => {
    expect(equipmentState(false, [p(-1, 1)], NOW).state).toBe("inactive");
  });
});

describe("calendário", () => {
  it("agrupa por dia de Luanda a partir de hoje, ordena por hora e deixa fora o passado e o que passa da janela", () => {
    const item = (iso: string, title: string) => ({ kind: "task" as const, at: new Date(iso), title, detail: null });
    const days = groupByDay([
      item("2026-11-25T22:30:00.000Z", "hoje 23:30"), // 25/11 às 23:30 em Luanda
      item("2026-11-25T23:10:00.000Z", "26 às 00:10"),
      item("2026-11-25T09:00:00.000Z", "hoje 10:00"),
      item("2026-11-24T22:00:00.000Z", "ontem"),
      item("2026-12-20T10:00:00.000Z", "fora da janela"),
    ], NOW, 14);
    expect(days.map((d) => d.items.map((i) => i.title))).toEqual([["hoje 10:00", "hoje 23:30"], ["26 às 00:10"]]);
    expect(days[0]!.day.toISOString()).toBe("2026-11-24T23:00:00.000Z");
  });
});

describe("alertas operacionais", () => {
  it("só o que pede atenção, no singular e no plural, com ligação quando há onde agir", () => {
    expect(operationalAlerts({ overdueTasks: 0, unassignedTasks: 0, lateProjects: 0, pendingDeletions: 0, storagePct: 79 })).toEqual([]);
    const a = operationalAlerts({ overdueTasks: 1, unassignedTasks: 2, lateProjects: 3, pendingDeletions: 1, storagePct: 95 });
    expect(a.map((x) => [x.key, x.tone])).toEqual([["overdue", "danger"], ["projects", "danger"], ["unassigned", "warning"], ["deletions", "warning"], ["storage", "danger"]]);
    expect(a[0]!.text).toBe("1 tarefa atrasada na equipa");
    expect(a[2]!.text).toBe("2 tarefas abertas sem responsável");
    expect(a.find((x) => x.key === "storage")?.href).toBe("/admin/armazenamento");
    expect(operationalAlerts({ overdueTasks: 0, unassignedTasks: 0, lateProjects: 0, pendingDeletions: 0, storagePct: 80 })[0]?.tone).toBe("warning");
  });
});

// ── Casos de uso: Centro de Comando ───────────────────────────────────────────────────────────

const actorOf = (role: StaffRole, userId = `user-${role}`): Actor => ({ userId, organizationId: "org-1", role, grants: [] });
const AOA = (n: bigint) => [{ currency: "AOA", amountMinor: n }];

function commandStore(over: Partial<CommandStore> = {}) {
  return {
    kpis: vi.fn<CommandStore["kpis"]>(async (_a, scope) => ({
      invoiced: scope.finance ? AOA(1000n) : null, approvedExpenses: scope.finance ? AOA(250n) : null,
      openLeads: scope.leads ? 4 : null, pendingProposals: scope.proposals ? 2 : null, lateProjects: scope.projects ? 1 : null,
      teamDeadlines: scope.tasks ? { withDue: 3, onTime: 2 } : null,
    })),
    alertFacts: vi.fn<CommandStore["alertFacts"]>(async () => ({ overdueTasks: 0, unassignedTasks: 0, lateProjects: 0, pendingDeletions: 0, storagePct: null })),
    pendingApprovals: vi.fn<CommandStore["pendingApprovals"]>(async () => []),
    pendingExpenses: vi.fn<CommandStore["pendingExpenses"]>(async () => []),
    unreadReports: vi.fn<CommandStore["unreadReports"]>(async () => []),
    projectsByStatus: vi.fn<CommandStore["projectsByStatus"]>(async () => ({})),
    liveTeam: vi.fn<CommandStore["liveTeam"]>(async () => []),
    feed: vi.fn<CommandStore["feed"]>(async () => []),
    monthRanking: vi.fn<CommandStore["monthRanking"]>(async () => []),
    revenueVsCosts: vi.fn<CommandStore["revenueVsCosts"]>(async () => [{ key: "2026-11", revenueMinor: 5n, costsMinor: 1n }]),
    decideApproval: vi.fn<CommandStore["decideApproval"]>(async () => "ok"),
    decideExpense: vi.fn<CommandStore["decideExpense"]>(async () => "ok"),
    markReportRead: vi.fn<CommandStore["markReportRead"]>(async () => true),
    findMember: vi.fn<CommandStore["findMember"]>(async (_a, userId) => ({ userId, name: "Membro", role: "PRODUCER" })),
    comment: vi.fn<CommandStore["comment"]>(async () => undefined),
    ...over,
  };
}
const commandDeps = (store = commandStore(), allowed = true): CommandDeps & { store: ReturnType<typeof commandStore> } => ({
  store, limiter: { hit: vi.fn(async () => ({ allowed, retryAfterSeconds: allowed ? 0 : 30 })) }, clock: { now: () => NOW },
});

describe("Centro de Comando: o que cada papel lê", () => {
  it("o titular vê tudo: valores, margem, fila de aprovações e despesas com valores, reportes e pipeline", async () => {
    const deps = commandDeps();
    const o = await loadOverview(deps, actorOf("OWNER"));
    expect(o.kpis.invoiced).toEqual(AOA(1000n));
    expect(o.kpis.marginPct).toBe(75);
    expect(o.kpis.onTimePct).toBe(67);
    expect(o.approvals).toEqual([]);
    expect(o.expenses).toEqual([]);
    expect(o.reports).toEqual([]);
    expect(o.pipeline).toHaveLength(6);
    expect(deps.store.pendingExpenses).toHaveBeenCalledWith(actorOf("OWNER"), true);
  });

  it.each(STAFF_ROLES.filter((r) => r !== "OWNER" && r !== "FINANCE_MANAGER"))("%s nunca recebe valores financeiros (nem pede à loja)", async (role) => {
    const deps = commandDeps();
    const o = await loadOverview(deps, actorOf(role));
    expect(o.kpis.invoiced).toBeNull();
    expect(o.kpis.approvedExpenses).toBeNull();
    expect(o.kpis.marginPct).toBeNull();
    expect(vi.mocked(deps.store.kpis).mock.calls[0]![1].finance).toBe(false);
    expect(o.approvals).toBeNull();
    expect(o.expenses).toBeNull();
    expect(deps.store.pendingExpenses).not.toHaveBeenCalled();
    expect(deps.store.pendingApprovals).not.toHaveBeenCalled();
    expect((await loadPerformance(deps, actorOf(role))).revenueVsCosts).toBeNull();
    expect(deps.store.revenueVsCosts).not.toHaveBeenCalled();
  });

  it("o administrador lê pipeline, prazos e alertas, mas não a fila de aprovações nem os reportes ao titular", async () => {
    const o = await loadOverview(commandDeps(), actorOf("ADMIN"));
    expect(o.pipeline).not.toBeNull();
    expect(o.kpis.teamDeadlines).toEqual({ withDue: 3, onTime: 2 });
    expect(o.reports).toBeNull();
  });

  it("o gestor financeiro decide despesas (com valores) mas não as aprovações do titular", async () => {
    const deps = commandDeps();
    const o = await loadOverview(deps, actorOf("FINANCE_MANAGER"));
    expect(o.expenses).toEqual([]);
    expect(deps.store.pendingExpenses).toHaveBeenCalledWith(actorOf("FINANCE_MANAGER"), true);
    expect(o.approvals).toBeNull();
  });

  it("receita vs custos: os seis meses, com zero onde não há dados", async () => {
    const perf = await loadPerformance(commandDeps(), actorOf("OWNER"));
    expect(perf.revenueVsCosts?.map((m) => [m.key, m.revenueMinor])).toEqual([
      ["2026-06", 0n], ["2026-07", 0n], ["2026-08", 0n], ["2026-09", 0n], ["2026-10", 0n], ["2026-11", 5n],
    ]);
  });

  it("equipa ao vivo e feed só com o feed da equipa e as tarefas de todos", async () => {
    expect(await loadLiveTeam(commandDeps(), actorOf("PRODUCER", "user-EDITOR"))).toBeNull();
    expect(await loadFeed(commandDeps(), actorOf("FINANCE_MANAGER", "user-SALES"), null)).toBeNull();
    expect(await loadLiveTeam(commandDeps(), actorOf("OWNER"))).toEqual([]);
    const deps = commandDeps();
    await loadFeed(deps, actorOf("ADMIN"), "PRODUCER");
    expect(deps.store.feed).toHaveBeenCalledWith(actorOf("ADMIN"), "PRODUCER", 60);
  });

  it("uma vista desconhecida abre a visão geral", () => {
    expect(parseCommandView("desempenho")).toBe("desempenho");
    expect(parseCommandView("x")).toBe("geral");
    expect(parseCommandView(undefined)).toBe("geral");
  });
});

describe("decidir aprovações e despesas", () => {
  const ID = "appr_12345678";

  it.each(STAFF_ROLES.filter((r) => r !== "OWNER"))("%s não decide aprovações", async (role) => {
    const deps = commandDeps();
    expect(await decideApproval(deps, actorOf(role), ID, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(deps.store.decideApproval).not.toHaveBeenCalled();
  });

  it.each(STAFF_ROLES.filter((r) => r !== "OWNER" && r !== "FINANCE_MANAGER"))("%s não decide despesas", async (role) => {
    expect(await decideExpense(commandDeps(), actorOf(role), ID, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "forbidden" });
  });

  it("aprovar não leva nota; rejeitar exige o motivo, que segue para a loja", async () => {
    const deps = commandDeps();
    const owner = actorOf("OWNER");
    expect(await decideApproval(deps, owner, ID, { decision: "approve", note: "ignorada" }, REQ)).toEqual({ ok: true, decision: "approve" });
    expect(deps.store.decideApproval).toHaveBeenLastCalledWith(owner, ID, "approve", null, REQ);
    expect(await decideApproval(deps, owner, ID, { decision: "reject", note: "  " }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await decideApproval(deps, owner, ID, { decision: "reject", note: "Falta o orçamento do drone." }, REQ)).toEqual({ ok: true, decision: "reject" });
    expect(deps.store.decideApproval).toHaveBeenLastCalledWith(owner, ID, "reject", "Falta o orçamento do drone.", REQ);
  });

  it("valida a decisão, a nota e o identificador", async () => {
    const owner = actorOf("OWNER");
    expect(await decideApproval(commandDeps(), owner, ID, { decision: "talvez", note: "" }, REQ)).toMatchObject({ code: "invalid" });
    expect(await decideApproval(commandDeps(), owner, ID, { decision: "reject", note: "<script>" }, REQ)).toMatchObject({ code: "invalid" });
    expect(await decideApproval(commandDeps(), owner, ID, { decision: "reject", note: "x".repeat(301) }, REQ)).toMatchObject({ code: "invalid" });
    expect(await decideApproval(commandDeps(), owner, "../x", { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "not_found" });
  });

  it("o próprio pedido, o já decidido e o limite chegam como erros", async () => {
    const owner = actorOf("OWNER");
    expect(await decideApproval(commandDeps(commandStore({ decideApproval: vi.fn(async () => "own" as const) })), owner, ID, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "own" });
    expect(await decideExpense(commandDeps(commandStore({ decideExpense: vi.fn(async () => "conflict" as const) })), actorOf("FINANCE_MANAGER"), ID, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "conflict" });
    expect(await decideApproval(commandDeps(commandStore(), false), owner, ID, { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "rate_limited", retryAfterSeconds: 30 });
  });

  it("os reportes só os marca como lidos quem os lê (o titular)", async () => {
    expect(await markReportRead(commandDeps(), actorOf("ADMIN"), ID)).toEqual({ ok: false, code: "forbidden" });
    expect(await markReportRead(commandDeps(), actorOf("OWNER"), ID)).toEqual({ ok: true });
    expect(await markReportRead(commandDeps(commandStore({ markReportRead: vi.fn(async () => false) })), actorOf("OWNER"), ID)).toEqual({ ok: false, code: "not_found" });
  });
});

describe("comentar a um membro", () => {
  const MEMBER = "member_12345678";
  it.each(STAFF_ROLES.filter((r) => r !== "OWNER" && r !== "ADMIN"))("%s não comenta (não supervisiona)", async (role) => {
    expect(await commentOnMember(commandDeps(), actorOf(role), MEMBER, "Bom trabalho")).toEqual({ ok: false, code: "forbidden" });
  });
  it("titular e administrador comentam a um membro activo; nunca a si próprios", async () => {
    for (const role of ["OWNER", "ADMIN"] as const) {
      const deps = commandDeps();
      expect(await commentOnMember(deps, actorOf(role), MEMBER, "  Bom trabalho na sessão.  ")).toEqual({ ok: true });
      expect(deps.store.comment).toHaveBeenCalledWith(actorOf(role), MEMBER, "Bom trabalho na sessão.");
    }
    expect(await commentOnMember(commandDeps(), actorOf("OWNER", "same_12345678"), "same_12345678", "Olá a mim")).toEqual({ ok: false, code: "not_found" });
    expect(await commentOnMember(commandDeps(commandStore({ findMember: vi.fn(async () => null) })), actorOf("OWNER"), MEMBER, "Olá")).toEqual({ ok: false, code: "not_found" });
    expect(await commentOnMember(commandDeps(), actorOf("OWNER"), MEMBER, "a")).toMatchObject({ code: "invalid" });
    expect(await commentOnMember(commandDeps(), actorOf("OWNER"), MEMBER, "<b>oi</b>")).toMatchObject({ code: "invalid" });
  });
  it("o comentário vem da supervisão: ao titular, que não é supervisionado, ninguém comenta (ADR-039)", async () => {
    for (const role of ["OWNER", "ADMIN"] as const) {
      const deps = commandDeps(commandStore({ findMember: vi.fn(async (_a: Actor, userId: string) => ({ userId, name: "Titular", role: "OWNER" as const })) }));
      expect(await commentOnMember(deps, actorOf(role), MEMBER, "Bom trabalho")).toEqual({ ok: false, code: "forbidden" });
      expect(deps.store.comment).not.toHaveBeenCalled();
    }
  });
});

// ── Casos de uso: painel do Administrador ─────────────────────────────────────────────────────

const MEMBERS = [{ userId: "editor_1234567", name: "Edite", role: "PRODUCER" as const }];

function adminStore(over: Partial<AdminStore> = {}) {
  return {
    alertFacts: vi.fn<AdminStore["alertFacts"]>(async () => ({ overdueTasks: 1, unassignedTasks: 0, lateProjects: 0, pendingDeletions: 0, storagePct: null })),
    boardTasks: vi.fn<AdminStore["boardTasks"]>(async () => [
      { id: "t1", title: "A", status: "TODO", priority: "NORMAL", dueAt: null, assigneeId: null, assignee: null, project: null },
      { id: "t2", title: "B", status: "DONE", priority: "NORMAL", dueAt: null, assigneeId: null, assignee: null, project: null },
    ]),
    members: vi.fn<AdminStore["members"]>(async () => MEMBERS),
    openProjects: vi.fn<AdminStore["openProjects"]>(async () => []),
    calendar: vi.fn<AdminStore["calendar"]>(async () => []),
    equipment: vi.fn<AdminStore["equipment"]>(async () => [{ id: "e1", name: "Câmara", description: null, isActive: true, periods: [] }]),
    memberDirectory: vi.fn<AdminStore["memberDirectory"]>(async () => []),
    audit: vi.fn<AdminStore["audit"]>(async () => []),
    projectExists: vi.fn<AdminStore["projectExists"]>(async () => true),
    createTask: vi.fn<AdminStore["createTask"]>(async () => ({ id: "task_new_1234" })),
    findOpenTask: vi.fn<AdminStore["findOpenTask"]>(async () => ({ id: "task_12345678", title: "Editar", assigneeId: null })),
    reassign: vi.fn<AdminStore["reassign"]>(async () => "ok"),
    ...over,
  };
}
const adminDeps = (store = adminStore(), allowed = true): AdminDeps & { store: ReturnType<typeof adminStore> } => ({
  store, limiter: { hit: vi.fn(async () => ({ allowed, retryAfterSeconds: allowed ? 0 : 60 })) }, clock: { now: () => NOW },
});
const newTask = (over: Partial<Record<"title" | "description" | "priority" | "due" | "assigneeId" | "projectId", string>> = {}) => ({
  title: "Preparar o estúdio", description: "", priority: "HIGH", due: "", assigneeId: "", projectId: "", ...over,
});

describe("painel do Administrador: vistas", () => {
  it("o quadro tem as quatro colunas, os alertas e, para quem atribui, os membros", async () => {
    const b = await loadBoard(adminDeps(), actorOf("ADMIN"));
    expect(b?.columns.map((c) => [c.status, c.tasks.length])).toEqual([["TODO", 1], ["IN_PROGRESS", 0], ["REVIEW", 0], ["DONE", 1]]);
    expect(b?.alerts.map((a) => a.key)).toEqual(["overdue"]);
    expect(b?.members).toEqual(MEMBERS);
  });
  it("sem `task:read` de toda a equipa não há quadro", async () => {
    for (const role of ["FINANCE_MANAGER", "CONTENT_MANAGER"] as const) expect(await loadBoard(adminDeps(), actorOf(role))).toBeNull();
  });
  it("calendário, equipamento, membros e auditoria pela matriz", async () => {
    const admin = actorOf("ADMIN");
    expect(await loadCalendar(adminDeps(), admin)).toEqual([]);
    expect((await loadEquipment(adminDeps(), admin))?.[0]).toMatchObject({ state: "available" });
    expect(await loadMemberDirectory(adminDeps(), admin)).toEqual([]);
    expect(await loadAudit(adminDeps(), admin)).toEqual([]);
    expect(await loadAudit(adminDeps(), actorOf("PRODUCER", "user-EDITOR"))).toBeNull();
    expect(await loadMemberDirectory(adminDeps(), actorOf("CONTENT_MANAGER", "user-STAFF"))).toBeNull();
  });
});

describe("criar e atribuir tarefas", () => {
  it("o prazo é o fim do dia em Luanda; datas impossíveis não passam", () => {
    expect(dueFromDate("2026-11-30")?.toISOString()).toBe("2026-11-30T22:59:00.000Z");
    expect(dueFromDate("2026-02-30")).toBeNull();
    expect(dueFromDate("")).toBeNull();
  });

  // A matriz dá `task:assign` a toda a equipa ao titular, ao administrador e ao produtor (que distribui a produção).
  it.each(STAFF_ROLES.filter((r) => r !== "OWNER" && r !== "ADMIN" && r !== "PRODUCER"))("%s não cria tarefas para a equipa", async (role) => {
    const deps = adminDeps();
    expect(await createTask(deps, actorOf(role), newTask(), REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await reassignTask(deps, actorOf(role), "task_12345678", "", REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(deps.store.createTask).not.toHaveBeenCalled();
  });

  it("cria com responsável activo, prazo e projecto", async () => {
    const deps = adminDeps();
    const admin = actorOf("ADMIN");
    expect(await createTask(deps, admin, newTask({ assigneeId: "editor_1234567", due: "2026-11-26", projectId: "proj_12345678" }), REQ)).toEqual({ ok: true, id: "task_new_1234" });
    expect(deps.store.createTask).toHaveBeenCalledWith(admin, {
      title: "Preparar o estúdio", description: null, priority: "HIGH", dueAt: new Date("2026-11-26T22:59:00.000Z"),
      assigneeId: "editor_1234567", projectId: "proj_12345678",
    }, "Edite", REQ);
  });

  it("recusa responsável fora da equipa, projecto que não existe, prazo no passado e texto inválido", async () => {
    const admin = actorOf("ADMIN");
    expect(await createTask(adminDeps(), admin, newTask({ assigneeId: "other_12345678" }), REQ)).toMatchObject({ code: "invalid" });
    expect(await createTask(adminDeps(adminStore({ projectExists: vi.fn(async () => false) })), admin, newTask({ projectId: "proj_12345678" }), REQ)).toMatchObject({ code: "invalid" });
    expect(await createTask(adminDeps(), admin, newTask({ due: "2026-11-24" }), REQ)).toMatchObject({ code: "invalid", message: "O prazo não pode ser no passado." });
    expect(await createTask(adminDeps(), admin, newTask({ due: "2026-11-25" }), REQ)).toMatchObject({ ok: true }); // hoje ainda vale
    expect(await createTask(adminDeps(), admin, newTask({ title: "ab" }), REQ)).toMatchObject({ code: "invalid" });
    expect(await createTask(adminDeps(), admin, newTask({ priority: "MAX" }), REQ)).toMatchObject({ code: "invalid" });
    expect(await createTask(adminDeps(), admin, newTask({ title: "<img src=x>" }), REQ)).toMatchObject({ code: "invalid" });
    expect(await createTask(adminDeps(adminStore(), false), admin, newTask(), REQ)).toMatchObject({ code: "rate_limited" });
  });

  it("reatribui a um membro activo ou a ninguém; o mesmo responsável não escreve nada", async () => {
    const deps = adminDeps();
    const admin = actorOf("ADMIN");
    expect(await reassignTask(deps, admin, "task_12345678", "editor_1234567", REQ)).toEqual({ ok: true });
    expect(deps.store.reassign).toHaveBeenCalledWith(admin, { id: "task_12345678", title: "Editar", assigneeId: null }, MEMBERS[0], REQ);
    const same = adminDeps(adminStore({ findOpenTask: vi.fn(async () => ({ id: "task_12345678", title: "Editar", assigneeId: "editor_1234567" })) }));
    expect(await reassignTask(same, admin, "task_12345678", "editor_1234567", REQ)).toEqual({ ok: true });
    expect(same.store.reassign).not.toHaveBeenCalled();
    expect(await reassignTask(adminDeps(), admin, "task_12345678", "stranger_1234", REQ)).toMatchObject({ code: "invalid" });
    expect(await reassignTask(adminDeps(adminStore({ findOpenTask: vi.fn(async () => null) })), admin, "task_12345678", "", REQ)).toEqual({ ok: false, code: "not_found" });
    expect(await reassignTask(adminDeps(adminStore({ reassign: vi.fn(async () => "conflict" as const) })), admin, "task_12345678", "editor_1234567", REQ)).toEqual({ ok: false, code: "conflict" });
  });
});
