// Salários da equipa (ADR-039): o salário em vigor num mês, as linhas do mês e os casos de uso do Centro de Comando.
// Só o titular define e autoriza; ninguém mais lê valores por aqui (o gestor financeiro vê os que lhe chegam em
// «Contas a pagar»). Sem comissões.
import { describe, expect, it, vi } from "vitest";
import {
  type PayrollDeps, type PayrollStore, authorizePayroll, loadPayroll, setStaffSalary,
} from "@/application/panels/payroll";
import type { Actor } from "@/domain/identity/authorization";
import { STAFF_ROLES, type StaffRole } from "@/domain/identity/permissions";
import {
  type PayrollMember, type SalaryEntry, type SalaryPayable, lastDayOfMonth, monthsBetween, payrollLines, payrollMonthLabel, payrollTotals, salaryAt,
} from "@/domain/panels/payroll";

const NOW = new Date("2026-11-26T10:00:00Z");
const NOV = new Date("2026-11-01T00:00:00Z");
const DEC = new Date("2026-12-01T00:00:00Z");
const OCT = new Date("2026-10-01T00:00:00Z");
const REQ = { ip: "127.0.0.1", userAgent: "vitest" };
const actorOf = (role: StaffRole, userId = `user-${role}`): Actor => ({ userId, organizationId: "org-1", role, grants: [] });
const entry = (userId: string, amountMinor: bigint, effectiveFrom: Date, createdAt = new Date("2026-10-15T09:00:00Z")): SalaryEntry =>
  ({ userId, amountMinor, currency: "AOA", effectiveFrom, createdAt, setBy: "Titular" });
const member = (userId: string, name: string, role: StaffRole = "PRODUCER"): PayrollMember => ({ userId, name, role });
const payable = (payeeUserId: string, status: SalaryPayable["status"], amountMinor = 100n): SalaryPayable =>
  ({ id: `pay-${payeeUserId}-${status}`, payeeUserId, payee: `Nome ${payeeUserId}`, status, amountMinor, currency: "AOA", paidAt: status === "PAID" ? NOW : null });

describe("salário em vigor e linhas do mês", () => {
  it("vale o mais recente com início até ao mês; empate no mês, o último definido", () => {
    const h = [
      entry("a", 100n, OCT),
      entry("a", 200n, DEC),
      entry("a", 150n, NOV, new Date("2026-11-02T09:00:00Z")),
      entry("a", 160n, NOV, new Date("2026-11-03T09:00:00Z")),
      entry("b", 999n, OCT),
    ];
    expect(salaryAt(h, "a", new Date("2026-09-01T00:00:00Z"))).toBeNull();
    expect(salaryAt(h, "a", OCT)?.amountMinor).toBe(100n);
    expect(salaryAt(h, "a", NOV)?.amountMinor).toBe(160n);
    expect(salaryAt(h, "a", DEC)?.amountMinor).toBe(200n);
    expect(salaryAt(h, "c", DEC)).toBeNull();
  });

  it("estado por membro: sem salário, por autorizar, autorizado e creditado; cancelado volta a por autorizar", () => {
    const members = [member("a", "Ana"), member("b", "Bruno"), member("c", "Carla"), member("d", "Duarte"), member("e", "Eva")];
    const h = [entry("a", 100n, OCT), entry("b", 200n, OCT), entry("c", 300n, OCT), entry("e", 500n, OCT)];
    const lines = payrollLines(members, h, [payable("b", "OPEN", 200n), payable("c", "PAID", 300n), payable("e", "CANCELLED", 500n)], NOV);
    expect(lines.map((l) => [l.name, l.status, l.amountMinor])).toEqual([
      ["Ana", "pending", 100n], ["Bruno", "authorized", 200n], ["Carla", "paid", 300n], ["Duarte", "no_salary", null], ["Eva", "pending", 500n],
    ]);
    // O valor de um já autorizado é o autorizado, mesmo que o salário tenha mudado depois.
    const changed = payrollLines([member("b", "Bruno")], [entry("b", 999n, OCT)], [payable("b", "OPEN", 200n)], NOV);
    expect(changed[0]).toMatchObject({ status: "authorized", amountMinor: 200n, payableId: "pay-b-OPEN" });
    expect(payrollTotals(lines)).toEqual({ pendingMinor: 600n, pendingCount: 2, authorizedMinor: 200n, paidMinor: 300n, noSalaryCount: 1 });
  });

  it("quem saiu da equipa mas tem o salário do mês autorizado continua na lista, sem papel", () => {
    const lines = payrollLines([member("a", "Ana")], [], [payable("z", "PAID", 700n)], NOV);
    expect(lines.find((l) => l.userId === "z")).toMatchObject({ role: null, status: "paid", amountMinor: 700n, name: "Nome z" });
  });

  it("meses: diferença, último dia e nome", () => {
    expect(monthsBetween(NOV, DEC)).toBe(1);
    expect(monthsBetween(DEC, new Date("2025-12-01T00:00:00Z"))).toBe(-12);
    expect(lastDayOfMonth(new Date("2028-02-01T00:00:00Z")).toISOString().slice(0, 10)).toBe("2028-02-29");
    expect(payrollMonthLabel(NOV)).toBe("novembro de 2026");
  });
});

// ── Casos de uso ──────────────────────────────────────────────────────────────────────────────

function store(over: Partial<Record<keyof PayrollStore, unknown>> = {}) {
  const base = {
    members: vi.fn<PayrollStore["members"]>(async () => [member("u-ana-12345", "Ana"), member("u-rui-12345", "Rui", "FINANCE_MANAGER")]),
    salaries: vi.fn<PayrollStore["salaries"]>(async () => [entry("u-ana-12345", 250_000_00n, OCT), entry("u-rui-12345", 300_000_00n, NOV), entry("u-ana-12345", 280_000_00n, new Date("2027-01-01T00:00:00Z"))]),
    salaryPayables: vi.fn<PayrollStore["salaryPayables"]>(async () => []),
    financeManagers: vi.fn<PayrollStore["financeManagers"]>(async () => [{ id: "u-fin-12345", label: "Filipa" }]),
    setSalary: vi.fn<PayrollStore["setSalary"]>(async () => "ok"),
    authorize: vi.fn<PayrollStore["authorize"]>(async (_a, x) => ({ payableIds: x.lines.map((l) => `p-${l.userId}`), taskId: x.assigneeId ? "task-1234567" : null })),
  };
  return Object.assign(base, over);
}
const deps = (s = store(), allowed = true): PayrollDeps & { store: ReturnType<typeof store> } => ({
  store: s, limiter: { hit: vi.fn(async () => ({ allowed, retryAfterSeconds: allowed ? 0 : 60 })) }, clock: { now: () => NOW },
});

describe("Centro de Comando › Salários (ADR-039)", () => {
  it("só o titular lê os salários; nenhum outro papel, nem o gestor financeiro nem o administrador", async () => {
    for (const role of STAFF_ROLES.filter((r) => r !== "OWNER")) {
      const d = deps();
      expect(await loadPayroll(d, actorOf(role), undefined), role).toBeNull();
      expect(d.store.salaries).not.toHaveBeenCalled();
    }
    // Uma concessão de payroll:manage sem finance:amounts não chega: sem valores, não há salários.
    expect(await loadPayroll(deps(), { ...actorOf("ADMIN"), grants: ["payroll:manage"] }, undefined)).toBeNull();
  });

  it("o titular vê o mês corrente (ou o pedido), o salário actual e a próxima mudança de cada um", async () => {
    const v = await loadPayroll(deps(), actorOf("OWNER"), undefined);
    expect(v?.month.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(v?.totals).toMatchObject({ pendingCount: 2, pendingMinor: 550_000_00n });
    expect(v?.canAuthorize).toBe(true);
    expect(v?.dueDefault).toBe("2026-11-30");
    expect(v?.salaryNow.find((s) => s.userId === "u-ana-12345")).toMatchObject({ now: { amountMinor: 250_000_00n }, next: { amountMinor: 280_000_00n } });
    const past = await loadPayroll(deps(), actorOf("OWNER"), "2026-10");
    expect(past?.lines.find((l) => l.userId === "u-rui-12345")?.status).toBe("no_salary");
    // Fora dos limites (mais de 12 meses atrás): vê-se, não se autoriza.
    const old = await loadPayroll(deps(), actorOf("OWNER"), "2025-10");
    expect(old).toMatchObject({ inRange: false, canAuthorize: false });
  });

  it("definir o salário: só o titular; mês corrente ou seguinte; valor positivo; membro activo", async () => {
    const d = deps();
    const raw = { userId: "u-ana-12345", amount: "250 000", from: "2026-11" };
    expect(await setStaffSalary(d, actorOf("OWNER"), raw, REQ)).toEqual({ ok: true });
    expect(d.store.setSalary.mock.calls[0]![1]).toEqual({ userId: "u-ana-12345", amountMinor: 250_000_00n, effectiveFrom: NOV });
    expect(await setStaffSalary(d, actorOf("OWNER"), { ...raw, from: "2026-10" }, REQ)).toMatchObject({ code: "invalid" });
    expect(await setStaffSalary(d, actorOf("OWNER"), { ...raw, from: "2028-01" }, REQ)).toMatchObject({ code: "invalid" });
    for (const amount of ["0", "", "-5", "abc"]) expect(await setStaffSalary(d, actorOf("OWNER"), { ...raw, amount }, REQ), amount).toMatchObject({ code: "invalid" });
    expect(await setStaffSalary(d, actorOf("OWNER"), { ...raw, userId: "x" }, REQ)).toMatchObject({ code: "invalid" });
    const gone = deps(store({ setSalary: vi.fn(async () => "not_member" as const) }));
    expect(await setStaffSalary(gone, actorOf("OWNER"), raw, REQ)).toMatchObject({ code: "invalid" });
    for (const role of STAFF_ROLES.filter((r) => r !== "OWNER")) {
      expect(await setStaffSalary(d, actorOf(role), raw, REQ), role).toEqual({ ok: false, code: "forbidden" });
    }
    expect(d.store.setSalary).toHaveBeenCalledTimes(1);
    expect(await setStaffSalary(deps(store(), false), actorOf("OWNER"), raw, REQ)).toMatchObject({ code: "rate_limited" });
  });

  it("autorizar: cria só os por autorizar, com o salário em vigor no mês, e a tarefa vai ao gestor financeiro escolhido", async () => {
    const s = store({ salaryPayables: vi.fn(async () => [payable("u-rui-12345", "PAID", 300_000_00n)]) });
    const d = deps(s);
    const raw = { month: "2026-11", dueOn: "2026-11-30", assigneeId: "u-fin-12345" };
    expect(await authorizePayroll(d, actorOf("OWNER"), raw, REQ)).toEqual({ ok: true, count: 1, taskCreated: true });
    const call = s.authorize.mock.calls[0]![1];
    expect(call.lines).toEqual([{ userId: "u-ana-12345", name: "Ana", amountMinor: 250_000_00n, currency: "AOA" }]);
    expect(call).toMatchObject({ month: NOV, assigneeId: "u-fin-12345" });
    expect(call.dueOn.toISOString().slice(0, 10)).toBe("2026-11-30");
  });

  it("autorizar: recusa sem nada por autorizar, fora do mês, com gestor errado ou em falta, e a quem não é titular", async () => {
    const raw = { month: "2026-11", dueOn: "2026-11-30", assigneeId: "u-fin-12345" };
    const all = deps(store({ salaryPayables: vi.fn(async () => [payable("u-ana-12345", "OPEN", 250_000_00n), payable("u-rui-12345", "PAID", 300_000_00n)]) }));
    expect(await authorizePayroll(all, actorOf("OWNER"), raw, REQ)).toMatchObject({ code: "invalid" });
    expect(all.store.authorize).not.toHaveBeenCalled();
    const d = deps();
    for (const bad of [
      { ...raw, month: "2025-10" }, { ...raw, month: "2027-01" }, { ...raw, month: "nov" },
      { ...raw, dueOn: "2026-10-31" }, { ...raw, dueOn: "2027-01-15" }, { ...raw, dueOn: "amanhã" },
      { ...raw, assigneeId: "" }, { ...raw, assigneeId: "u-outro-1234" },
    ]) expect(await authorizePayroll(d, actorOf("OWNER"), bad, REQ), JSON.stringify(bad)).toMatchObject({ code: "invalid" });
    for (const role of STAFF_ROLES.filter((r) => r !== "OWNER")) {
      expect(await authorizePayroll(d, actorOf(role), raw, REQ), role).toEqual({ ok: false, code: "forbidden" });
    }
    expect(d.store.authorize).not.toHaveBeenCalled();
    // Sem gestor financeiro activo: autoriza-se na mesma, sem tarefa.
    const none = deps(store({ financeManagers: vi.fn(async () => []) }));
    expect(await authorizePayroll(none, actorOf("OWNER"), { ...raw, assigneeId: "" }, REQ)).toEqual({ ok: true, count: 2, taskCreated: false });
    // Autorizado entretanto (ou o salário mudou): conflito, nada fica a meio.
    const raced = deps(store({ authorize: vi.fn(async () => "conflict" as const) }));
    expect(await authorizePayroll(raced, actorOf("OWNER"), raw, REQ)).toEqual({ ok: false, code: "conflict" });
  });
});
