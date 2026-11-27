// Salários da equipa (ADR-039). O titular define o salário de cada membro (o valor a creditar, a partir de um mês) e
// autoriza os do mês; cada salário autorizado é uma conta a pagar do tipo «Salário», que o gestor financeiro credita.
// Sem comissões: a equipa é assalariada. Puro: sem base de dados, sem rede, sem Next.
import type { StaffRole } from "@/domain/identity/permissions";

/** Uma linha do histórico de salários (só de acrescentar): vale a mais recente com `effectiveFrom` ≤ mês. */
export interface SalaryEntry {
  readonly userId: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  /** Dia 1 do mês a partir do qual conta (DATE, 00:00 UTC). */
  readonly effectiveFrom: Date;
  readonly createdAt: Date;
  readonly setBy: string;
}

/** Um salário já autorizado, em «Contas a pagar» (cancelado, não conta: pode autorizar-se de novo). */
export interface SalaryPayable {
  readonly id: string;
  readonly payeeUserId: string;
  readonly payee: string;
  readonly status: "OPEN" | "PAID" | "CANCELLED";
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly paidAt: Date | null;
}

export interface PayrollMember {
  readonly userId: string;
  readonly name: string;
  readonly role: StaffRole;
}

export type PayrollStatus = "no_salary" | "pending" | "authorized" | "paid";

export const PAYROLL_STATUS_LABEL: Readonly<Record<PayrollStatus, string>> = {
  no_salary: "Sem salário definido",
  pending: "Por autorizar",
  authorized: "Autorizado, por creditar",
  paid: "Creditado",
};

export interface PayrollLine {
  readonly userId: string;
  readonly name: string;
  /** null: já não é membro activo (o salário do mês ficou autorizado antes). */
  readonly role: StaffRole | null;
  /** O salário em vigor no mês (null: nunca definido para este mês). */
  readonly salary: SalaryEntry | null;
  readonly status: PayrollStatus;
  /** O valor do mês: o autorizado, se já houver; senão, o salário em vigor. */
  readonly amountMinor: bigint | null;
  readonly payableId: string | null;
  readonly paidAt: Date | null;
}

export const PAYROLL_LIMITS = { monthsBack: 12, monthsAhead: 1 } as const;

const byLatest = (a: SalaryEntry, b: SalaryEntry) =>
  b.effectiveFrom.getTime() - a.effectiveFrom.getTime() || b.createdAt.getTime() - a.createdAt.getTime();

/** O salário em vigor de `userId` no mês: o mais recente com início até esse mês (a mesma regra da guarda da base). */
export function salaryAt(history: readonly SalaryEntry[], userId: string, month: Date): SalaryEntry | null {
  return [...history].filter((s) => s.userId === userId && s.effectiveFrom.getTime() <= month.getTime()).sort(byLatest)[0] ?? null;
}

/**
 * As linhas do mês: cada membro activo e quem já tem um salário autorizado nesse mês (mesmo que tenha saído).
 * Um salário cancelado não conta: o membro volta a «Por autorizar».
 */
export function payrollLines(
  members: readonly PayrollMember[], history: readonly SalaryEntry[], payables: readonly SalaryPayable[], month: Date,
): PayrollLine[] {
  const live = new Map(payables.filter((p) => p.status !== "CANCELLED").map((p) => [p.payeeUserId, p]));
  const lines: PayrollLine[] = members.map((m) => {
    const salary = salaryAt(history, m.userId, month);
    const p = live.get(m.userId);
    if (p) return { userId: m.userId, name: m.name, role: m.role, salary, status: p.status === "PAID" ? "paid" : "authorized", amountMinor: p.amountMinor, payableId: p.id, paidAt: p.paidAt };
    return { userId: m.userId, name: m.name, role: m.role, salary, status: salary ? "pending" : "no_salary", amountMinor: salary?.amountMinor ?? null, payableId: null, paidAt: null };
  });
  const listed = new Set(members.map((m) => m.userId));
  for (const p of live.values()) {
    if (listed.has(p.payeeUserId)) continue;
    lines.push({
      userId: p.payeeUserId, name: p.payee, role: null, salary: salaryAt(history, p.payeeUserId, month),
      status: p.status === "PAID" ? "paid" : "authorized", amountMinor: p.amountMinor, payableId: p.id, paidAt: p.paidAt,
    });
  }
  return lines.sort((a, b) => a.name.localeCompare(b.name, "pt"));
}

export interface PayrollTotals {
  readonly pendingMinor: bigint;
  readonly pendingCount: number;
  readonly authorizedMinor: bigint;
  readonly paidMinor: bigint;
  readonly noSalaryCount: number;
}

export function payrollTotals(lines: readonly PayrollLine[]): PayrollTotals {
  const sum = (s: PayrollStatus) => lines.filter((l) => l.status === s).reduce((n, l) => n + (l.amountMinor ?? 0n), 0n);
  return {
    pendingMinor: sum("pending"),
    pendingCount: lines.filter((l) => l.status === "pending").length,
    authorizedMinor: sum("authorized"),
    paidMinor: sum("paid"),
    noSalaryCount: lines.filter((l) => l.status === "no_salary").length,
  };
}

/** Diferença em meses entre dois dias 1 (b − a). */
export const monthsBetween = (a: Date, b: Date) => (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());

/** Último dia do mês (DATE): o vencimento sugerido de um salário. */
export const lastDayOfMonth = (month: Date) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0));

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
/** «novembro de 2026». */
export const payrollMonthLabel = (month: Date) => `${MONTHS[month.getUTCMonth()]} de ${month.getUTCFullYear()}`;
