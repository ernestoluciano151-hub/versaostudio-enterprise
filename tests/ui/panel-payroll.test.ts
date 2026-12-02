// Centro de Comando › Salários (ADR-039): o que a vista mostra ao titular e como pede as decisões. Só o titular
// chega a ela (o caso de uso devolve null a qualquer outro papel; testado em tests/domain/panel-payroll.test.ts).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Payroll } from "@/app/admin/_components/panel/payroll";
import type { PayrollView } from "@/application/panels/payroll";
import type { SalaryEntry } from "@/domain/panels/payroll";

const NOV = new Date("2026-11-01T00:00:00Z");
const noop = async () => ({});
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const s = (userId: string, amountMinor: bigint, effectiveFrom = NOV): SalaryEntry =>
  ({ userId, amountMinor, currency: "AOA", effectiveFrom, createdAt: new Date("2026-11-02T09:00:00Z"), setBy: "Titular" });

const view = (over: Partial<PayrollView> = {}): PayrollView => ({
  month: NOV, current: NOV, inRange: true, canAuthorize: true, dueDefault: "2026-11-30",
  financeManagers: [{ id: "u-fin-12345", label: "Filipa" }],
  lines: [
    { userId: "u-ana", name: "Ana", role: "PRODUCER", salary: s("u-ana", 250_000_00n), status: "pending", amountMinor: 250_000_00n, payableId: null, paidAt: null },
    { userId: "u-rui", name: "Rui", role: "FINANCE_MANAGER", salary: s("u-rui", 300_000_00n), status: "paid", amountMinor: 300_000_00n, payableId: "p1", paidAt: new Date("2026-11-28T10:00:00Z") },
    { userId: "u-eva", name: "Eva", role: "CONTENT_MANAGER", salary: null, status: "no_salary", amountMinor: null, payableId: null, paidAt: null },
  ],
  totals: { pendingMinor: 250_000_00n, pendingCount: 1, authorizedMinor: 0n, paidMinor: 300_000_00n, noSalaryCount: 1 },
  history: [{ ...s("u-ana", 250_000_00n), name: "Ana" }],
  salaryNow: [
    { userId: "u-ana", now: s("u-ana", 250_000_00n), next: s("u-ana", 280_000_00n, new Date("2027-01-01T00:00:00Z")) },
    { userId: "u-rui", now: s("u-rui", 300_000_00n), next: null },
    { userId: "u-eva", now: null, next: null },
  ],
  ...over,
});

describe("Centro de Comando › Salários", () => {
  it("o mês: estado e valor de cada membro, totais e o botão de autorizar com quantos e quanto", () => {
    const out = html(createElement(Payroll, { view: view(), hrefFor: (m: string) => `?vista=salarios&mes=${m}`, setSalary: noop, authorize: noop }));
    expect(out).toContain("Por autorizar");
    expect(out).toContain("Creditado a 28/11/2026");
    expect(out).toContain("Sem salário definido");
    expect(out).toMatch(/Autorizar 1 salário \(250\s?000,00\s?AOA\)/);
    expect(out).toContain('name="assigneeId"');
    expect(out).toContain('<option value="u-fin-12345" selected="">Filipa</option>');
    expect(out).toMatch(/<input type="date" required=""[^>]*name="dueOn" value="2026-11-30"\/>/);
    expect(out).toContain("Um membro não tem salário definido");
    expect(out).toContain('href="?vista=salarios&amp;mes=2026-12"');
    // Sem comissões: nenhum campo nem valor de comissão; só a nota de que não há.
    expect(out).not.toMatch(/name="commission"|Comissão em %|Comissão estimada/);
    expect(out).toContain("Sem comissões");
  });

  it("salário de cada membro: o actual, a próxima mudança e o formulário a partir do mês corrente", () => {
    const out = html(createElement(Payroll, { view: view(), hrefFor: (m: string) => m, setSalary: noop, authorize: noop }));
    expect(out).toMatch(/250\s?000,00\s?AOA desde novembro de 2026/);
    expect(out).toMatch(/Passa a 280\s?000,00\s?AOA em janeiro de 2027/);
    expect(out).toMatch(/<input type="month" required="" min="2026-11"[^>]*name="from" value="2026-11"\/>/);
    expect(out).toContain('value="280000"'); // parte da próxima mudança, para a corrigir
    expect(out).toContain("Sem salário");
  });

  it("nada por autorizar, fora dos limites ou sem gestor financeiro: diz-o, sem botão ou sem escolha", () => {
    const done = html(createElement(Payroll, { view: view({ canAuthorize: false, totals: { pendingMinor: 0n, pendingCount: 0, authorizedMinor: 0n, paidMinor: 1n, noSalaryCount: 0 } }), hrefFor: (m: string) => m, setSalary: noop, authorize: noop }));
    expect(done).toContain("Os salários deste mês estão todos autorizados.");
    expect(done).not.toContain('name="dueOn"');
    const old = html(createElement(Payroll, { view: view({ inRange: false, canAuthorize: false }), hrefFor: (m: string) => m, setSalary: noop, authorize: noop }));
    expect(old).toContain("Autorizam-se os salários dos últimos 12 meses ou do mês seguinte.");
    const none = html(createElement(Payroll, { view: view({ financeManagers: [] }), hrefFor: (m: string) => m, setSalary: noop, authorize: noop }));
    expect(none).toContain("Não há gestor financeiro activo");
    expect(none).toContain('<input type="hidden" name="assigneeId" value=""/>');
  });
});
