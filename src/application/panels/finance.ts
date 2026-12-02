// Painel do Gestor financeiro (ADR-036 N2 e N3). Tudo o que mostra valores exige `finance:amounts` com âmbito
// «all» (OWNER, FINANCE_MANAGER); as contas a pagar exigem `payable:manage`. O Administrador não chega aqui (não tem
// nenhuma das duas) e o feed da equipa nunca recebe valores: as contas a pagar ficam só no AuditLog.
import { z } from "zod";
import type { Actor } from "@/domain/identity/authorization";
import { formatMinor } from "@/domain/delivery/deliverable-admin";
import {
  type CashWeek, MANUAL_PAYABLE_KINDS, PAYABLE_LIMITS, type PayableKind, type PayableStatus, type ProfitRow, cashflowNet, cashflowWeeks,
  financeReportText, luandaStartOfDate,
} from "@/domain/panels/business";
import { lastMonths } from "@/domain/panels/command";
import { parseAmountMinor } from "@/domain/panels/production";
import { luandaDay, luandaMonthStart } from "@/domain/panels/work";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";
import { type WorkDeps, reportToOwner } from "./work";
import {
  type Amount, type BusinessResult, type Option, type WriteOutcome, CONFLICT, FORBIDDEN, ID, NOT_FOUND, aoaOf, all, byCurrency, invalid, limited,
  noTags, parseDateOnly,
  type FormInput,
} from "./business-common";

// ── Portas ────────────────────────────────────────────────────────────────────────────────────

export interface FinanceKpiFacts {
  /** Pagamentos capturados no mês, menos o reembolsado. */
  readonly received: readonly Amount[];
  /** Por receber de facturas ainda dentro do prazo (ou sem prazo). */
  readonly receivable: readonly Amount[];
  /** Por receber de facturas com o prazo passado. */
  readonly overdue: readonly Amount[];
  /** Despesas da equipa aprovadas no mês (pela data da despesa). */
  readonly teamExpenses: readonly Amount[];
  /** Contas a pagar pagas no mês. */
  readonly payablesPaid: readonly Amount[];
}

export interface CashFlowFacts {
  readonly inflows: readonly { at: Date; currency: string; amountMinor: bigint }[];
  readonly outflows: readonly { at: Date; currency: string; amountMinor: bigint }[];
}

export interface InvoiceRow {
  readonly id: string;
  readonly number: string | null;
  readonly type: string;
  readonly status: string;
  readonly client: string;
  readonly project: string | null;
  readonly currency: string;
  readonly totalMinor: bigint;
  readonly dueMinor: bigint;
  readonly issuedAt: Date | null;
  readonly dueAt: Date | null;
  readonly vnInvoiceId: string | null;
}

export interface PayableRow {
  readonly id: string;
  readonly kind: PayableKind;
  readonly payee: string;
  readonly description: string | null;
  readonly currency: string;
  readonly amountMinor: bigint;
  readonly dueOn: Date;
  readonly status: PayableStatus;
  readonly project: string | null;
  readonly paidAt: Date | null;
  readonly createdBy: string;
}

export interface NewPayable {
  readonly kind: PayableKind;
  readonly payee: string;
  readonly description: string | null;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly dueOn: Date;
  readonly projectId: string | null;
}

export interface FinanceStore {
  kpis(actor: Actor, monthStart: Date, now: Date): Promise<FinanceKpiFacts>;
  cashflow(actor: Actor, until: Date): Promise<CashFlowFacts>;
  invoices(actor: Actor, take: number): Promise<InvoiceRow[]>;
  payables(actor: Actor, q: { openOnly: boolean; take: number }): Promise<PayableRow[]>;
  profitability(actor: Actor, from: Date): Promise<{ projects: ProfitRow[]; clients: ProfitRow[] }>;
  projectOptions(actor: Actor): Promise<Option[]>;
  projectExists(actor: Actor, projectId: string): Promise<boolean>;
  payableFacts(actor: Actor, id: string): Promise<{ id: string; status: PayableStatus; payee: string; currency: string; amountMinor: bigint } | null>;
  createPayable(actor: Actor, p: NewPayable, request: StorageRequestContext): Promise<{ id: string }>;
  settlePayable(actor: Actor, id: string, to: "PAID" | "CANCELLED", request: StorageRequestContext): Promise<WriteOutcome>;
}

export interface FinanceDeps {
  readonly store: FinanceStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

// ── Vistas ────────────────────────────────────────────────────────────────────────────────────

export const FINANCE_VIEW_LABEL = {
  geral: "Visão geral", facturas: "Facturas", pagar: "Contas a pagar", despesas: "Despesas", rentabilidade: "Rentabilidade",
  // ADR-040: o papel junta o comercial; os separadores dele entram aqui.
  pipeline: "Pipeline comercial", seguimento: "Follow-ups", trabalho: "O meu trabalho",
} as const;
export type FinanceView = keyof typeof FINANCE_VIEW_LABEL;
export const FINANCE_VIEWS = Object.keys(FINANCE_VIEW_LABEL) as FinanceView[];
export function parseFinanceView(value: unknown): FinanceView {
  return typeof value === "string" && Object.hasOwn(FINANCE_VIEW_LABEL, value) ? (value as FinanceView) : "geral";
}

/** Ver valores financeiros da empresa: âmbito «all» em `finance:amounts` e leitura de facturas e pagamentos. */
export const seesFinance = (actor: Actor) => all(actor, "finance:amounts") && all(actor, "invoice:read") && all(actor, "payment:read");

// ── Leituras ──────────────────────────────────────────────────────────────────────────────────

export interface FinanceKpis {
  readonly received: readonly Amount[];
  readonly receivable: readonly Amount[];
  readonly overdue: readonly Amount[];
  /** Despesas aprovadas + contas pagas no mês. */
  readonly expenses: readonly Amount[];
  /** A receber (no prazo e vencido) − contas abertas nos 90 dias, em AOA. */
  readonly projectedBalanceMinor: bigint;
}

export interface FinanceOverview {
  readonly kpis: FinanceKpis;
  /** Em AOA; as outras moedas ficam de fora do gráfico (e o cartão diz quais). */
  readonly cashflow: readonly CashWeek[];
  readonly otherCurrencies: readonly string[];
}

export async function loadFinanceOverview(deps: FinanceDeps, actor: Actor): Promise<FinanceOverview | null> {
  if (!seesFinance(actor)) return null;
  const now = deps.clock.now();
  const today = luandaDay(now).start;
  const facts = await deps.store.kpis(actor, luandaMonthStart(now), now);
  const flow = await deps.store.cashflow(actor, new Date(today.getTime() + 91 * 86_400_000));
  const cashflow = cashflowWeeks(flow.inflows.filter((f) => f.currency === "AOA"), flow.outflows.filter((f) => f.currency === "AOA"), today);
  const otherCurrencies = [...new Set([...flow.inflows, ...flow.outflows].map((f) => f.currency).filter((c) => c !== "AOA"))].sort();
  return {
    kpis: {
      received: byCurrency(facts.received),
      receivable: byCurrency(facts.receivable),
      overdue: byCurrency(facts.overdue),
      expenses: byCurrency([...facts.teamExpenses, ...facts.payablesPaid]),
      projectedBalanceMinor: cashflowNet(cashflow),
    },
    cashflow,
    otherCurrencies,
  };
}

export async function loadInvoices(deps: FinanceDeps, actor: Actor): Promise<InvoiceRow[] | null> {
  if (!seesFinance(actor)) return null;
  return deps.store.invoices(actor, 100);
}

export async function loadPayables(deps: FinanceDeps, actor: Actor): Promise<{ open: PayableRow[]; recent: PayableRow[]; projects: Option[] } | null> {
  if (!all(actor, "payable:manage") || !all(actor, "finance:amounts")) return null;
  const rows = await deps.store.payables(actor, { openOnly: false, take: 120 });
  return {
    open: rows.filter((r) => r.status === "OPEN").sort((a, b) => a.dueOn.getTime() - b.dueOn.getTime()),
    recent: rows.filter((r) => r.status !== "OPEN").slice(0, 30),
    projects: all(actor, "project:read") ? await deps.store.projectOptions(actor) : [],
  };
}

export async function loadProfitability(deps: FinanceDeps, actor: Actor) {
  if (!seesFinance(actor) || !all(actor, "project:read")) return null;
  const from = lastMonths(deps.clock.now(), 12)[0]!.start;
  return deps.store.profitability(actor, from);
}

// ── Contas a pagar ────────────────────────────────────────────────────────────────────────────

export const payableSchema = z.object({
  // Salários não: chegam autorizados pelo titular (Centro de Comando › Salários, ADR-039).
  kind: z.enum(MANUAL_PAYABLE_KINDS, { error: "Escolha o tipo: fornecedor ou freelancer. Os salários chegam autorizados pelo titular." }),
  payee: z.string().trim().min(2, "Escreva a quem se paga.").max(PAYABLE_LIMITS.payee, `Até ${PAYABLE_LIMITS.payee} caracteres.`).refine(noTags, "Sem os sinais < e >."),
  description: z.string().trim().max(PAYABLE_LIMITS.description, `Até ${PAYABLE_LIMITS.description} caracteres.`).refine(noTags, "Sem os sinais < e >.").transform((v) => (v ? v : null)),
  amount: z.string().trim().min(1, "Indique o valor em Kz."),
  dueOn: z.string().trim().min(1, "Indique o vencimento."),
  projectId: z.string().trim().refine((v) => v === "" || ID.test(v), "Escolha o projecto da lista.").transform((v) => (v ? v : null)),
});

export async function createPayable(
  deps: FinanceDeps, actor: Actor, raw: FormInput<typeof payableSchema>, request: StorageRequestContext,
): Promise<BusinessResult<{ id: string }>> {
  if (!all(actor, "payable:manage") || !all(actor, "finance:amounts")) return FORBIDDEN;
  const parsed = payableSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const d = parsed.data;
  const amount = parseAmountMinor(d.amount);
  if (amount === "empty" || amount === null || amount <= 0n) return invalid("Valor inválido. Escreva, por exemplo, 150 000 ou 150 000,50.");
  const dueOn = parseDateOnly(d.dueOn);
  if (!dueOn) return invalid("Data de vencimento inválida.");
  const today = luandaDay(deps.clock.now()).start;
  const due = luandaStartOfDate(dueOn);
  if (due.getTime() < today.getTime() - PAYABLE_LIMITS.backDays * 86_400_000) return invalid("O vencimento não pode ser de há mais de um ano.");
  if (due.getTime() > today.getTime() + PAYABLE_LIMITS.aheadDays * 86_400_000) return invalid("O vencimento não pode passar de dois anos.");
  const blocked = await limited(deps.limiter, actor, "finance", "write");
  if (blocked) return blocked;
  if (d.projectId && (!all(actor, "project:read") || !(await deps.store.projectExists(actor, d.projectId)))) return invalid("Escolha o projecto da lista.");
  const r = await deps.store.createPayable(actor, { kind: d.kind, payee: d.payee, description: d.description, amountMinor: amount, currency: "AOA", dueOn, projectId: d.projectId }, request);
  return { ok: true, id: r.id };
}

/** Pagar ou cancelar uma conta aberta (uma vez; a base escreve quem e quando). */
export async function settlePayable(
  deps: FinanceDeps, actor: Actor, id: string, rawTo: string, request: StorageRequestContext,
): Promise<BusinessResult<{ status: "PAID" | "CANCELLED" }>> {
  if (!all(actor, "payable:manage") || !all(actor, "finance:amounts")) return FORBIDDEN;
  if (rawTo !== "PAID" && rawTo !== "CANCELLED") return invalid("Escolha pagar ou cancelar.");
  if (!ID.test(id)) return NOT_FOUND;
  const blocked = await limited(deps.limiter, actor, "finance", "write");
  if (blocked) return blocked;
  const p = await deps.store.payableFacts(actor, id);
  if (!p) return NOT_FOUND;
  if (p.status !== "OPEN") return CONFLICT;
  const r = await deps.store.settlePayable(actor, id, rawTo, request);
  return r === "ok" ? { ok: true, status: rawTo } : CONFLICT;
}

// ── «Enviar relatório ao Titular» ─────────────────────────────────────────────────────────────

const amounts = (rows: readonly Amount[]) => (rows.length === 0 ? formatMinor(0n, "AOA") : rows.map((r) => formatMinor(r.amountMinor, r.currency)).join(" + "));

/**
 * Envia ao titular um reporte (Fase 4) com os KPIs e o fluxo a 90 dias. Só o titular lê reportes (`report:read`),
 * por isso os valores não chegam a mais ninguém; o feed regista só que houve um reporte.
 */
export async function sendFinanceReport(
  deps: FinanceDeps, work: WorkDeps, actor: Actor, rawNote: string,
): Promise<BusinessResult<{ notified: number }>> {
  if (!seesFinance(actor)) return FORBIDDEN;
  const note = rawNote.trim();
  if (note.length > 1000) return invalid("A nota vai até 1000 caracteres.");
  if (!noTags(note)) return invalid("Sem os sinais < e >.");
  const data = await loadFinanceOverview(deps, actor);
  if (!data) return FORBIDDEN;
  const inflow = data.cashflow.reduce((n, w) => n + w.inflowMinor, 0n);
  const outflow = data.cashflow.reduce((n, w) => n + w.outflowMinor, 0n);
  const month = lastMonths(deps.clock.now(), 1)[0]!;
  const message = financeReportText({
    monthLabel: month.label,
    lines: [
      { label: "Recebido no mês", value: amounts(data.kpis.received) },
      { label: "A receber (no prazo)", value: amounts(data.kpis.receivable) },
      { label: "Vencido", value: amounts(data.kpis.overdue) },
      { label: "Despesas do mês (equipa e contas pagas)", value: amounts(data.kpis.expenses) },
    ],
    cashflow: { inflow: formatMinor(inflow, "AOA"), outflow: formatMinor(outflow, "AOA"), net: formatMinor(inflow - outflow, "AOA") },
    note: note || null,
  });
  const r = await reportToOwner(work, actor, { kind: "UPDATE", urgent: false, message, attachmentFileId: null });
  if (!r.ok) return r.code === "invalid" ? invalid(r.message) : r.code === "rate_limited" ? r : FORBIDDEN;
  return { ok: true, notified: r.notified };
}

export { aoaOf };
