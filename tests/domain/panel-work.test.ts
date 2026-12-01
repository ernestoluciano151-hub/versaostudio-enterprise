// Trabalho no painel (ADR-034, Fase 4): calendário de Luanda, separadores das tarefas, mudanças de estado,
// desempenho do mês e os casos de uso (autorização pela matriz, limites, supervisão só de leitura).
import { describe, expect, it, vi } from "vitest";
import {
  type PanelTask, type TaskFacts, type WorkDeps, type WorkStore,
  loadMemberPanel, logWork, markNotificationsRead, reportToOwner, updateTaskStatus,
} from "@/application/panels/work";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import {
  bucketTasks, luandaDay, luandaMonthStart, luandaWeekEnd, monthPerformance, parseTaskTab, taskStatusChange,
} from "@/domain/panels/work";

// Quarta-feira, 25/11/2026, 20:00 em Luanda (19:00 UTC).
const NOW = new Date("2026-11-25T19:00:00Z");
const at = (iso: string) => new Date(iso);

describe("calendário de Luanda (UTC+1, sem mudança de hora)", () => {
  it("o dia começa às 00:00 de Luanda (23:00 UTC da véspera)", () => {
    expect(luandaDay(NOW)).toEqual({ start: at("2026-11-24T23:00:00Z"), end: at("2026-11-25T23:00:00Z") });
    // 23:30 UTC já é o dia seguinte em Luanda.
    expect(luandaDay(at("2026-11-25T23:30:00Z")).start).toEqual(at("2026-11-25T23:00:00Z"));
  });

  it("a semana acaba na segunda-feira seguinte às 00:00; ao domingo, no fim desse dia", () => {
    expect(luandaWeekEnd(NOW)).toEqual(at("2026-11-29T23:00:00Z")); // segunda 30/11 00:00 Luanda
    expect(luandaWeekEnd(at("2026-11-29T12:00:00Z"))).toEqual(at("2026-11-29T23:00:00Z")); // domingo
    expect(luandaWeekEnd(at("2026-11-30T08:00:00Z"))).toEqual(at("2026-12-06T23:00:00Z")); // segunda
  });

  it("o mês começa no dia 1 às 00:00 de Luanda, também na viragem do ano", () => {
    expect(luandaMonthStart(NOW)).toEqual(at("2026-10-31T23:00:00Z"));
    expect(luandaMonthStart(at("2026-12-31T23:30:00Z"))).toEqual(at("2026-12-31T23:00:00Z")); // já é 1/1/2027
  });
});

describe("separadores das tarefas", () => {
  const t = (id: string, dueAt: string | null, status: PanelTask["status"] = "TODO") => ({ id, status, dueAt: dueAt ? at(dueAt) : null });
  const tasks = [
    t("atrasada", "2026-11-25T10:00:00Z"),
    t("hoje", "2026-11-25T21:00:00Z"),
    t("amanha", "2026-11-26T09:00:00Z"),
    t("domingo", "2026-11-29T22:59:00Z"),
    t("proxima", "2026-11-29T23:00:00Z"),
    t("sem-prazo", null),
    t("feita", "2026-11-25T10:00:00Z", "DONE"),
    t("cancelada", "2026-11-25T21:00:00Z", "CANCELLED"),
  ];

  it("atrasadas, hoje, a semana (com as de hoje), sem prazo e as de depois só contadas", () => {
    const b = bucketTasks(tasks, NOW);
    const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
    expect(ids(b.overdue)).toEqual(["atrasada"]);
    expect(ids(b.today)).toEqual(["hoje"]);
    expect(ids(b.week)).toEqual(["hoje", "amanha", "domingo"]);
    expect(ids(b.noDue)).toEqual(["sem-prazo"]);
    expect(b.laterCount).toBe(1);
  });

  it("o separador do endereço: só os três conhecidos; o resto é «Hoje»", () => {
    expect(parseTaskTab("atrasadas")).toBe("atrasadas");
    expect(parseTaskTab("semana")).toBe("semana");
    for (const v of [undefined, "", "HOJE", ["semana"], "__proto__"]) expect(parseTaskTab(v)).toBe("hoje");
  });
});

describe("mudança de estado", () => {
  it("quem tem a tarefa avança, recua e reabre; cancelar é de quem distribui", () => {
    expect(taskStatusChange("TODO", "IN_PROGRESS", false)).toBe("ok");
    expect(taskStatusChange("DONE", "IN_PROGRESS", false)).toBe("ok");
    expect(taskStatusChange("REVIEW", "REVIEW", false)).toBe("same");
    expect(taskStatusChange("TODO", "CANCELLED", false)).toBe("forbidden");
    expect(taskStatusChange("CANCELLED", "TODO", false)).toBe("forbidden");
    expect(taskStatusChange("TODO", "CANCELLED", true)).toBe("ok");
  });
});

describe("desempenho do mês", () => {
  it("conta as concluídas desde o dia 1 e a percentagem das que cumpriram o prazo", () => {
    const p = monthPerformance([
      { status: "DONE", dueAt: at("2026-11-20T12:00:00Z"), completedAt: at("2026-11-20T10:00:00Z") }, // a tempo
      { status: "DONE", dueAt: at("2026-11-20T12:00:00Z"), completedAt: at("2026-11-21T10:00:00Z") }, // atrasada
      { status: "DONE", dueAt: null, completedAt: at("2026-11-22T10:00:00Z") }, // sem prazo
      { status: "DONE", dueAt: at("2026-10-20T12:00:00Z"), completedAt: at("2026-10-31T22:59:00Z") }, // mês passado (Luanda)
      { status: "IN_PROGRESS", dueAt: at("2026-11-20T12:00:00Z"), completedAt: null },
    ], NOW);
    expect(p).toEqual({ completed: 3, withDue: 2, onTime: 1, onTimePct: 50 });
  });

  it("sem tarefas com prazo não há percentagem (não se inventa)", () => {
    expect(monthPerformance([], NOW)).toEqual({ completed: 0, withDue: 0, onTime: 0, onTimePct: null });
  });
});

// ── Casos de uso ────────────────────────────────────────────────────────────────────────────────

const actorOf = (role: StaffRole, userId = `user-${role}`, grants: Actor["grants"] = []): Actor => ({ userId, organizationId: "org-1", role, grants });

function fakeStore(over: Partial<WorkStore> = {}) {
  return {
    listTasks: vi.fn<WorkStore["listTasks"]>(async () => []),
    findTask: vi.fn<WorkStore["findTask"]>(async () => null),
    changeTaskStatus: vi.fn<WorkStore["changeTaskStatus"]>(async () => "ok"),
    logWork: vi.fn<WorkStore["logWork"]>(async () => undefined),
    listActivities: vi.fn<WorkStore["listActivities"]>(async () => []),
    lastActivityAt: vi.fn<WorkStore["lastActivityAt"]>(async () => null),
    listOwnFiles: vi.fn<WorkStore["listOwnFiles"]>(async () => [{ id: "file_own_123", fileName: "a.pdf", sizeBytes: 10 }]),
    sendReport: vi.fn<WorkStore["sendReport"]>(async () => ({ notified: 1 })),
    listNotifications: vi.fn<WorkStore["listNotifications"]>(async () => ({ items: [], unread: 0 })),
    markNotificationsRead: vi.fn<WorkStore["markNotificationsRead"]>(async () => 1),
    listTimeEntries: vi.fn<WorkStore["listTimeEntries"]>(async () => []),
    logTime: vi.fn<WorkStore["logTime"]>(async () => "ok"),
    ...over,
  };
}
const depsWith = (store: ReturnType<typeof fakeStore>, allowed = true): WorkDeps & { store: ReturnType<typeof fakeStore> } => ({
  store,
  limiter: { hit: vi.fn(async () => ({ allowed, retryAfterSeconds: allowed ? 0 : 30 })) },
  clock: { now: () => NOW },
});
const task = (over: Partial<TaskFacts> = {}): TaskFacts => ({ id: "task_12345678", title: "Editar", status: "TODO", assigneeId: "user-STAFF", createdById: "user-PRODUCER", ...over });

describe("mudar o estado de uma tarefa", () => {
  it("o responsável (âmbito «own») muda a sua", async () => {
    const deps = depsWith(fakeStore({ findTask: vi.fn(async () => task()) }));
    expect(await updateTaskStatus(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), "task_12345678", "IN_PROGRESS")).toEqual({ ok: true, status: "IN_PROGRESS" });
    expect(deps.store.changeTaskStatus).toHaveBeenCalledWith(actorOf("CONTENT_MANAGER", "user-STAFF"), task(), "IN_PROGRESS");
  });

  it("a de outra pessoa: «não encontrada», sem revelar que existe, e nada muda", async () => {
    const deps = depsWith(fakeStore({ findTask: vi.fn(async () => task({ assigneeId: "user-outro" })) }));
    expect(await updateTaskStatus(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), "task_12345678", "DONE")).toEqual({ ok: false, code: "not_found" });
    expect(deps.store.changeTaskStatus).not.toHaveBeenCalled();
  });

  it("o PRODUCER (âmbito «all») muda qualquer uma e cancela; o STAFF não cancela", async () => {
    const deps = depsWith(fakeStore({ findTask: vi.fn(async () => task({ assigneeId: "user-outro" })) }));
    expect((await updateTaskStatus(deps, actorOf("PRODUCER"), "task_12345678", "CANCELLED")).ok).toBe(true);
    const mine = depsWith(fakeStore({ findTask: vi.fn(async () => task()) }));
    expect(await updateTaskStatus(mine, actorOf("CONTENT_MANAGER", "user-STAFF"), "task_12345678", "CANCELLED")).toEqual({ ok: false, code: "forbidden" });
    expect(mine.store.changeTaskStatus).not.toHaveBeenCalled();
  });

  it("estado desconhecido, identificador estranho, sem permissão, limite e conflito", async () => {
    const deps = depsWith(fakeStore({ findTask: vi.fn(async () => task()) }));
    expect((await updateTaskStatus(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), "task_12345678", "APAGADA")).ok).toBe(false);
    expect(await updateTaskStatus(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), "../x", "DONE")).toEqual({ ok: false, code: "not_found" });
    expect(deps.store.findTask).not.toHaveBeenCalled();
    // FINANCE_MANAGER tem task:update «own» (a matriz não lhe dá task:read: ver o relatório da Fase 4).
    expect((await updateTaskStatus(deps, actorOf("FINANCE_MANAGER", "user-STAFF"), "task_12345678", "DONE")).ok).toBe(true);
    expect(await updateTaskStatus(depsWith(fakeStore(), false), actorOf("CONTENT_MANAGER", "user-STAFF"), "task_12345678", "DONE")).toMatchObject({ ok: false, code: "rate_limited" });
    const raced = depsWith(fakeStore({ findTask: vi.fn(async () => task()), changeTaskStatus: vi.fn(async () => "conflict" as const) }));
    expect(await updateTaskStatus(raced, actorOf("CONTENT_MANAGER", "user-STAFF"), "task_12345678", "DONE")).toEqual({ ok: false, code: "conflict" });
  });

  it("o mesmo estado não escreve nada", async () => {
    const deps = depsWith(fakeStore({ findTask: vi.fn(async () => task({ status: "REVIEW" })) }));
    expect(await updateTaskStatus(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), "task_12345678", "REVIEW")).toEqual({ ok: true, status: "REVIEW" });
    expect(deps.store.changeTaskStatus).not.toHaveBeenCalled();
  });
});

describe("«O que fiz hoje»", () => {
  it("regista o texto limpo; recusa vazio, longo ou com < >", async () => {
    const deps = depsWith(fakeStore());
    expect(await logWork(deps, actorOf("PRODUCER", "user-EDITOR"), "  Cortei o vídeo da campanha  ")).toEqual({ ok: true });
    expect(deps.store.logWork).toHaveBeenCalledWith(actorOf("PRODUCER", "user-EDITOR"), "Cortei o vídeo da campanha");
    for (const bad of ["", "ok", "x".repeat(501), "<script>"]) expect((await logWork(deps, actorOf("PRODUCER", "user-EDITOR"), bad)).ok).toBe(false);
    expect(deps.store.logWork).toHaveBeenCalledTimes(1);
  });
});

describe("«Reportar ao Titular»", () => {
  const draft = { kind: "BLOCKER", urgent: true, message: "Falta a bateria da câmara B", attachmentFileId: null };

  it("um membro reporta; o titular não reporta a si próprio", async () => {
    const deps = depsWith(fakeStore());
    expect(await reportToOwner(deps, actorOf("PRODUCER", "user-VIDEOGRAPHER"), draft)).toEqual({ ok: true, notified: 1 });
    expect(deps.store.sendReport).toHaveBeenCalledWith(actorOf("PRODUCER", "user-VIDEOGRAPHER"), { kind: "BLOCKER", urgent: true, message: "Falta a bateria da câmara B", attachmentFileId: null });
    expect(await reportToOwner(deps, actorOf("OWNER"), draft)).toEqual({ ok: false, code: "forbidden" });
  });

  it("o anexo tem de ser um ficheiro seu, já verificado", async () => {
    const deps = depsWith(fakeStore());
    expect((await reportToOwner(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), { ...draft, attachmentFileId: "file_own_123" })).ok).toBe(true);
    expect(await reportToOwner(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), { ...draft, attachmentFileId: "file_alheio_1" })).toMatchObject({ ok: false, code: "invalid" });
    expect(deps.store.sendReport).toHaveBeenCalledTimes(1);
  });

  it("tipo desconhecido, mensagem curta e limite", async () => {
    const deps = depsWith(fakeStore());
    expect((await reportToOwner(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), { ...draft, kind: "QUEIXA" })).ok).toBe(false);
    expect((await reportToOwner(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), { ...draft, message: "oi" })).ok).toBe(false);
    expect(await reportToOwner(depsWith(fakeStore(), false), actorOf("CONTENT_MANAGER", "user-STAFF"), draft)).toMatchObject({ code: "rate_limited" });
  });
});

describe("notificações", () => {
  it("marca uma (id válido) ou todas (null); um id estranho nem chega à base", async () => {
    const deps = depsWith(fakeStore());
    expect(await markNotificationsRead(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), null)).toEqual({ ok: true, changed: 1 });
    expect(await markNotificationsRead(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), "x';--")).toEqual({ ok: false, code: "not_found" });
    expect(deps.store.markNotificationsRead).toHaveBeenCalledTimes(1);
  });
});

describe("o que cada um vê no painel", () => {
  const subject = { userId: "member-staff", name: "João", role: "CONTENT_MANAGER" as const, isActive: true };

  it("no próprio: as suas tarefas, o seu dia, as suas notificações e os formulários", async () => {
    const deps = depsWith(fakeStore());
    const data = await loadMemberPanel(deps, actorOf("CONTENT_MANAGER", "user-STAFF"), { kind: "own", role: "CONTENT_MANAGER", showFinance: false });
    expect(data.subjectId).toBe("user-STAFF");
    expect(data.can).toEqual({ updateTasks: true, logWork: true, report: true, logTime: true });
    expect(data.time).toEqual({ entries: [], weekMinutes: 0 });
    expect(data.tasks).not.toBeNull();
    expect(data.today).toEqual([]);
    expect(data.notifications).toEqual({ items: [], unread: 0 });
    expect(deps.store.listTasks).toHaveBeenCalledWith(actorOf("CONTENT_MANAGER", "user-STAFF"), "user-STAFF", luandaMonthStart(NOW));
    expect(deps.store.listActivities).toHaveBeenCalledWith(actorOf("CONTENT_MANAGER", "user-STAFF"), "user-STAFF", luandaDay(NOW).start);
  });

  it("em supervisão: só leitura, sem as notificações nem os ficheiros da pessoa", async () => {
    for (const role of ["OWNER", "ADMIN"] as const) {
      const deps = depsWith(fakeStore());
      const data = await loadMemberPanel(deps, actorOf(role), { kind: "supervise", role: "CONTENT_MANAGER", subject, showFinance: role === "OWNER" });
      expect(data.subjectId).toBe("member-staff");
      expect(data.can).toEqual({ updateTasks: false, logWork: false, report: false, logTime: false });
      expect(data.notifications).toBeNull();
      expect(data.files).toEqual([]);
      expect(deps.store.listNotifications).not.toHaveBeenCalled();
      expect(deps.store.listOwnFiles).not.toHaveBeenCalled();
      expect(deps.store.listTasks).toHaveBeenCalledWith(actorOf(role), "member-staff", expect.any(Date));
    }
  });

  it("supervisão concedida a quem só lê as suas tarefas não mostra as de outro", async () => {
    const deps = depsWith(fakeStore());
    const data = await loadMemberPanel(deps, actorOf("CONTENT_MANAGER", "user-x", ["panel:supervise"]), { kind: "supervise", role: "PRODUCER", subject: { ...subject, role: "PRODUCER" }, showFinance: false });
    expect(data.tasks).toBeNull();
    expect(data.today).toBeNull();
    expect(deps.store.listTasks).not.toHaveBeenCalled();
    expect(deps.store.listActivities).not.toHaveBeenCalled();
  });

  it("lê uma coisa de cada vez: um painel nunca ocupa mais de uma ligação do pool (falha de 25/11, P2028 no e2e)", async () => {
    let inFlight = 0;
    let peak = 0;
    const slow = <T>(value: T) => vi.fn(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return value;
    });
    const store = fakeStore({
      listTasks: slow([]), listActivities: slow([]), lastActivityAt: slow(null),
      listNotifications: slow({ items: [], unread: 0 }), listOwnFiles: slow([]),
    });
    await loadMemberPanel(depsWith(store), actorOf("CONTENT_MANAGER", "user-STAFF"), { kind: "own", role: "CONTENT_MANAGER", showFinance: false });
    expect(store.listOwnFiles).toHaveBeenCalled();
    expect(peak).toBe(1);
  });

  it("o titular no seu painel não tem «Reportar ao Titular»; o financeiro e comercial tem as suas tarefas (matriz, ADR-040)", async () => {
    expect((await loadMemberPanel(depsWith(fakeStore()), actorOf("OWNER"), { kind: "own", role: "OWNER", showFinance: true })).can.report).toBe(false);
    const fin = await loadMemberPanel(depsWith(fakeStore()), actorOf("FINANCE_MANAGER"), { kind: "own", role: "FINANCE_MANAGER", showFinance: true });
    // Do comercial: task:read e task:update 🔒, só as tarefas que lhe foram dadas.
    expect(fin.tasks).not.toBeNull();
    expect(fin.can).toEqual({ updateTasks: true, logWork: true, report: true, logTime: true });
    // Sem file:read nem file:upload, não há anexos a escolher.
    expect(fin.files).toEqual([]);
  });
});
