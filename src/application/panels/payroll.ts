// Salários (ADR-039), no Centro de Comando › Salários. Só o titular (`payroll:manage` e `finance:amounts`, ambos
// «all»): define o salário de cada membro e autoriza os do mês. Autorizar cria, numa transacção, um salário em
// «Contas a pagar» por membro e uma tarefa para o gestor financeiro, que credita e marca como pago no seu painel.
// Os valores nunca vão à tarefa, às notificações nem ao feed: o administrador lê tarefas e o feed (D2).
import { z } from "zod";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import { monthDateOf, parseMonth } from "@/domain/panels/business";
import {
  PAYROLL_LIMITS, type PayrollLine, type PayrollMember, type PayrollTotals, type SalaryEntry, type SalaryPayable, lastDayOfMonth, monthsBetween,
  payrollLines, payrollTotals, salaryAt,
} from "@/domain/panels/payroll";
import { parseAmountMinor } from "@/domain/panels/production";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";
import { type BusinessResult, CONFLICT, FORBIDDEN, ID, type FormInput, type Option, all, invalid, limited, parseDateOnly } from "./business-common";

// ── Portas ────────────────────────────────────────────────────────────────────────────────────

export interface NewSalaryPayable {
  readonly userId: string;
  readonly name: string;
  readonly amountMinor: bigint;
  readonly currency: string;
}

export interface PayrollStore {
  /** Membros activos da equipa (não clientes), por nome. */
  members(actor: Actor): Promise<PayrollMember[]>;
  /** O histórico de salários de todos os membros (só de acrescentar), incluindo mudanças marcadas para meses seguintes. */
  salaries(actor: Actor): Promise<SalaryEntry[]>;
  salaryPayables(actor: Actor, month: Date): Promise<SalaryPayable[]>;
  /** Gestores financeiros activos: a quem vai a tarefa de creditar. */
  financeManagers(actor: Actor): Promise<Option[]>;
  setSalary(actor: Actor, s: { userId: string; amountMinor: bigint; effectiveFrom: Date }, request: StorageRequestContext): Promise<"ok" | "not_member">;
  /**
   * Cria os salários e a tarefa numa transacção. `conflict`: um deles já foi autorizado entretanto (índice único)
   * ou o salário mudou entre a leitura e a escrita (a guarda compara o valor).
   */
  authorize(
    actor: Actor, a: { month: Date; dueOn: Date; lines: readonly NewSalaryPayable[]; assigneeId: string | null }, request: StorageRequestContext,
  ): Promise<{ payableIds: string[]; taskId: string | null } | "conflict">;
}

export interface PayrollDeps {
  readonly store: PayrollStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

/** Só o titular: define e autoriza salários, e vê os valores de todos. */
const managesPayroll = (actor: Actor) => all(actor, "payroll:manage") && all(actor, "finance:amounts");

// ── Leitura ───────────────────────────────────────────────────────────────────────────────────

export interface PayrollView {
  readonly month: Date;
  readonly current: Date;
  readonly lines: readonly PayrollLine[];
  readonly totals: PayrollTotals;
  readonly financeManagers: readonly Option[];
  /** Pode autorizar este mês (dentro dos limites e com algo por autorizar). */
  readonly canAuthorize: boolean;
  readonly inRange: boolean;
  /** Vencimento sugerido (último dia do mês), «AAAA-MM-DD». */
  readonly dueDefault: string;
  /** As últimas mudanças de salário, da mais recente para a mais antiga. */
  readonly history: readonly (SalaryEntry & { name: string })[];
  /** Por membro activo: o salário em vigor no mês corrente e a próxima mudança marcada (se houver). */
  readonly salaryNow: readonly { userId: string; now: SalaryEntry | null; next: SalaryEntry | null }[];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export async function loadPayroll(deps: PayrollDeps, actor: Actor, rawMonth: string | undefined): Promise<PayrollView | null> {
  if (!managesPayroll(actor)) return null;
  const current = monthDateOf(deps.clock.now());
  const month = (rawMonth ? parseMonth(rawMonth) : null) ?? current;
  const [members, salaries, payables, financeManagers] = await Promise.all([
    deps.store.members(actor), deps.store.salaries(actor), deps.store.salaryPayables(actor, month), deps.store.financeManagers(actor),
  ]);
  const lines = payrollLines(members, salaries, payables, month);
  const totals = payrollTotals(lines);
  const salaryNow = members.map((m) => ({
    userId: m.userId,
    now: salaryAt(salaries, m.userId, current),
    next: salaries.filter((s) => s.userId === m.userId && s.effectiveFrom > current).sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime() || b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
  }));
  const diff = monthsBetween(current, month);
  const inRange = diff >= -PAYROLL_LIMITS.monthsBack && diff <= PAYROLL_LIMITS.monthsAhead;
  const names = new Map(members.map((m) => [m.userId, m.name]));
  const history = [...salaries]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 20)
    .map((s) => ({ ...s, name: names.get(s.userId) ?? "Antigo membro" }));
  return { month, current, lines, totals, financeManagers, canAuthorize: inRange && totals.pendingCount > 0, inRange, dueDefault: iso(lastDayOfMonth(month)), history, salaryNow };
}

// ── Definir o salário ─────────────────────────────────────────────────────────────────────────

export const salarySchema = z.object({
  userId: z.string().trim().regex(ID, "Escolha o membro da lista."),
  amount: z.string().trim().min(1, "Indique o salário em Kz."),
  from: z.string().trim().min(1, "Indique a partir de que mês."),
});

/** Um salário novo conta a partir do mês corrente ou de um seguinte; o passado fica como estava. */
export async function setStaffSalary(deps: PayrollDeps, actor: Actor, raw: FormInput<typeof salarySchema>, request: StorageRequestContext): Promise<BusinessResult> {
  if (!managesPayroll(actor)) return FORBIDDEN;
  const parsed = salarySchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const from = parseMonth(parsed.data.from);
  if (!from) return invalid("Mês inválido.");
  const current = monthDateOf(deps.clock.now());
  if (from < current) return invalid("O salário conta a partir do mês corrente ou de um seguinte.");
  if (monthsBetween(current, from) > 12) return invalid("O salário conta, no máximo, a partir de daqui a 12 meses.");
  const amount = parseAmountMinor(parsed.data.amount);
  if (amount === "empty" || amount === null || amount <= 0n) return invalid("Salário inválido. Escreva, por exemplo, 250 000 ou 250 000,50.");
  const blocked = await limited(deps.limiter, actor, "payroll", "write");
  if (blocked) return blocked;
  const r = await deps.store.setSalary(actor, { userId: parsed.data.userId, amountMinor: amount, effectiveFrom: from }, request);
  return r === "ok" ? { ok: true } : invalid("Escolha um membro activo da lista.");
}

// ── Autorizar os salários do mês ──────────────────────────────────────────────────────────────

export const authorizeSchema = z.object({
  month: z.string().trim().min(1, "Indique o mês."),
  dueOn: z.string().trim().min(1, "Indique até quando se credita."),
  assigneeId: z.string().trim().refine((v) => v === "" || ID.test(v), "Escolha o gestor financeiro da lista."),
});

/**
 * Autoriza todos os salários do mês que estão por autorizar: um por membro, com o valor em vigor nesse mês.
 * Repetir não duplica: os já autorizados (e não cancelados) ficam como estão, e a base recusa um segundo.
 */
export async function authorizePayroll(
  deps: PayrollDeps, actor: Actor, raw: FormInput<typeof authorizeSchema>, request: StorageRequestContext,
): Promise<BusinessResult<{ count: number; taskCreated: boolean }>> {
  if (!managesPayroll(actor)) return FORBIDDEN;
  const parsed = authorizeSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const month = parseMonth(parsed.data.month);
  if (!month) return invalid("Mês inválido.");
  const current = monthDateOf(deps.clock.now());
  const diff = monthsBetween(current, month);
  if (diff < -PAYROLL_LIMITS.monthsBack || diff > PAYROLL_LIMITS.monthsAhead) return invalid("Autorizam-se os salários dos últimos 12 meses ou do mês seguinte.");
  const dueOn = parseDateOnly(parsed.data.dueOn);
  if (!dueOn) return invalid("Data inválida.");
  if (monthsBetween(month, new Date(Date.UTC(dueOn.getUTCFullYear(), dueOn.getUTCMonth(), 1))) < 0 || dueOn.getTime() > lastDayOfMonth(month).getTime() + 31 * 86_400_000) {
    return invalid("O prazo para creditar vai do início do mês do salário até ao fim do mês seguinte.");
  }
  const blocked = await limited(deps.limiter, actor, "payroll", "write");
  if (blocked) return blocked;

  const [members, salaries, payables, managers] = await Promise.all([
    deps.store.members(actor), deps.store.salaries(actor), deps.store.salaryPayables(actor, month), deps.store.financeManagers(actor),
  ]);
  let assigneeId: string | null = null;
  if (managers.length > 0) {
    if (!parsed.data.assigneeId) return invalid("Escolha o gestor financeiro que vai creditar.");
    if (!managers.some((m) => m.id === parsed.data.assigneeId)) return invalid("Escolha o gestor financeiro da lista.");
    assigneeId = parsed.data.assigneeId;
  } else if (parsed.data.assigneeId) {
    return invalid("Escolha o gestor financeiro da lista.");
  }
  const pending = payrollLines(members, salaries, payables, month).filter((l) => l.status === "pending" && l.salary);
  if (pending.length === 0) return invalid("Não há salários por autorizar neste mês.");
  const r = await deps.store.authorize(actor, {
    month, dueOn, assigneeId,
    lines: pending.map((l) => ({ userId: l.userId, name: l.name, amountMinor: l.salary!.amountMinor, currency: l.salary!.currency })),
  }, request);
  if (r === "conflict") return CONFLICT;
  return { ok: true, count: r.payableIds.length, taskCreated: r.taskId !== null };
}

export type { PayrollLine, PayrollTotals, SalaryEntry, StaffRole };
