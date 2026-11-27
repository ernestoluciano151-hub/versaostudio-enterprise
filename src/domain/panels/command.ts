// Centro de Comando do Titular e painel do Administrador (ADR-034, Fase 5): as regras que transformam dados
// reais em indicadores. Puro: sem base nem relógio (quem chama passa o «agora»). Nada aqui inventa números:
// sem dados, devolve null ou listas vazias e a interface diz que ainda não há.
import { luandaDay, luandaMonthStart } from "./work";

// ── Pipeline de produção ──────────────────────────────────────────────────────────────────────

export const PROJECT_STATUSES = [
  "BRIEFING", "PRE_PRODUCTION", "PRODUCTION", "POST_PRODUCTION", "CLIENT_REVIEW", "DELIVERED", "LIVE", "MAINTENANCE", "CLOSED", "CANCELLED",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** As fases do prompt, pelos estados do projecto que já existem. Em curso, manutenção, fechados e cancelados ficam fora. */
export const PIPELINE_STAGES = [
  { key: "briefing", label: "Briefing", status: "BRIEFING" },
  { key: "pre", label: "Pré-produção", status: "PRE_PRODUCTION" },
  { key: "captacao", label: "Captação", status: "PRODUCTION" },
  { key: "edicao", label: "Edição", status: "POST_PRODUCTION" },
  { key: "revisao", label: "Revisão", status: "CLIENT_REVIEW" },
  { key: "entrega", label: "Entrega", status: "DELIVERED" },
] as const satisfies readonly { key: string; label: string; status: ProjectStatus }[];

export function pipelineCounts(byStatus: Partial<Record<ProjectStatus, number>>): { key: string; label: string; count: number }[] {
  return PIPELINE_STAGES.map((s) => ({ key: s.key, label: s.label, count: byStatus[s.status] ?? 0 }));
}

/** Estados em que um projecto já não conta como atrasado (entregue, em curso no ar, fechado, cancelado). */
export const PROJECT_DONE_STATUSES: readonly ProjectStatus[] = ["DELIVERED", "LIVE", "MAINTENANCE", "CLOSED", "CANCELLED"];

// ── Dinheiro ──────────────────────────────────────────────────────────────────────────────────

/**
 * Margem estimada em % inteira: (facturado − custos) / facturado. Só com facturação positiva; senão null.
 * Em bigint (CLAUDE.md regra 1), arredondada a meio para longe do zero.
 */
export function marginPct(revenueMinor: bigint, costsMinor: bigint): number | null {
  if (revenueMinor <= 0n) return null;
  const scaled = (revenueMinor - costsMinor) * 200n;
  const q = scaled / revenueMinor;
  const rounded = q >= 0n ? (q + 1n) / 2n : (q - 1n) / 2n;
  return Number(rounded);
}

/** Soma por moeda, sem misturar moedas. */
export function sumByCurrency(rows: readonly { currency: string; amountMinor: bigint }[]): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const r of rows) out.set(r.currency, (out.get(r.currency) ?? 0n) + r.amountMinor);
  return out;
}

// ── Meses de Luanda ───────────────────────────────────────────────────────────────────────────

const MONTH_LABEL = ["jan.", "fev.", "mar.", "abr.", "mai.", "jun.", "jul.", "ago.", "set.", "out.", "nov.", "dez."];

export interface MonthWindow {
  readonly key: string; // 2026-11
  readonly label: string; // nov. 26
  readonly start: Date;
  readonly end: Date;
}

/** Os últimos `count` meses de Luanda, do mais antigo ao actual. */
export function lastMonths(now: Date, count: number): MonthWindow[] {
  const out: MonthWindow[] = [];
  // O mês actual vai até ao início do seguinte.
  let end = luandaMonthStart(new Date(luandaMonthStart(now).getTime() + 32 * 86_400_000));
  for (let i = 0; i < count; i++) {
    const start = luandaMonthStart(new Date(end.getTime() - 86_400_000));
    const local = new Date(start.getTime() + 3_600_000);
    const y = local.getUTCFullYear();
    const m = local.getUTCMonth();
    out.unshift({ key: `${y}-${String(m + 1).padStart(2, "0")}`, label: `${MONTH_LABEL[m]} ${String(y).slice(2)}`, start, end });
    end = start;
  }
  return out;
}

/** Em que mês (chave) cai uma data; null se fora das janelas. */
export function monthKeyOf(date: Date, months: readonly MonthWindow[]): string | null {
  return months.find((m) => date >= m.start && date < m.end)?.key ?? null;
}

// ── Equipa ────────────────────────────────────────────────────────────────────────────────────

/**
 * Carga de trabalho em %, relativa ao membro com mais tarefas abertas (100 %). Não há capacidade definida por
 * pessoa, por isso é uma comparação dentro da equipa, e a interface di-lo.
 */
export function workloadShares<T extends { readonly open: number }>(members: readonly T[]): (T & { readonly load: number })[] {
  const max = Math.max(0, ...members.map((m) => m.open));
  return members.map((m) => ({ ...m, load: max === 0 ? 0 : Math.round((m.open / max) * 100) }));
}

export interface RankRow {
  readonly userId: string;
  readonly name: string;
  readonly completed: number;
  readonly withDue: number;
  readonly onTime: number;
}

/** Ranking do mês: mais concluídas primeiro; empate pela % de prazos cumpridos; depois pelo nome. */
export function rankMembers<T extends RankRow>(rows: readonly T[]): (T & { readonly onTimePct: number | null })[] {
  const pct = (r: RankRow) => (r.withDue ? Math.round((r.onTime / r.withDue) * 100) : null);
  return rows
    .map((r) => ({ ...r, onTimePct: pct(r) }))
    .sort((a, b) => b.completed - a.completed || (b.onTimePct ?? -1) - (a.onTimePct ?? -1) || a.name.localeCompare(b.name, "pt"));
}

// ── Equipamento ───────────────────────────────────────────────────────────────────────────────

export type EquipmentState = "inactive" | "in_use" | "reserved" | "available";
export const EQUIPMENT_STATE_LABEL: Readonly<Record<EquipmentState, string>> = {
  inactive: "Fora de serviço", in_use: "Em uso", reserved: "Reservado", available: "Disponível",
};

/**
 * Estado de um equipamento agora: inactivo (desactivado no registo); em uso (uma reserva cobre este momento);
 * reservado (há uma reserva futura); disponível. Não há registo de manutenção: «Fora de serviço» é o inactivo.
 */
export function equipmentState(isActive: boolean, periods: readonly { start: Date; end: Date }[], now: Date): { state: EquipmentState; next: { start: Date; end: Date } | null } {
  const t = now.getTime();
  const current = periods.find((p) => p.start.getTime() <= t && t < p.end.getTime()) ?? null;
  const next = periods.filter((p) => p.start.getTime() > t).sort((a, b) => a.start.getTime() - b.start.getTime())[0] ?? null;
  if (!isActive) return { state: "inactive", next };
  if (current) return { state: "in_use", next: current };
  return { state: next ? "reserved" : "available", next };
}

// ── Calendário ────────────────────────────────────────────────────────────────────────────────

export interface CalendarItem {
  readonly kind: "booking" | "meeting" | "task" | "project";
  readonly at: Date;
  readonly title: string;
  readonly detail: string | null;
}

/** Agrupa por dia de Luanda, a partir de hoje, `days` dias; dentro do dia, por hora. Dias vazios ficam de fora. */
export function groupByDay(items: readonly CalendarItem[], now: Date, days: number): { day: Date; items: CalendarItem[] }[] {
  const first = luandaDay(now).start.getTime();
  const groups = new Map<number, CalendarItem[]>();
  for (const item of items) {
    const offset = Math.floor((item.at.getTime() - first) / 86_400_000);
    if (offset < 0 || offset >= days) continue;
    const key = first + offset * 86_400_000;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([key, list]) => ({ day: new Date(key), items: list.sort((a, b) => a.at.getTime() - b.at.getTime()) }));
}

// ── Alertas operacionais ──────────────────────────────────────────────────────────────────────

export interface OperationalFacts {
  readonly overdueTasks: number;
  readonly unassignedTasks: number;
  readonly lateProjects: number;
  readonly pendingDeletions: number;
  /** Maior percentagem de ocupação do armazenamento da organização, ou null sem política. */
  readonly storagePct: number | null;
}

export interface Alert {
  readonly key: string;
  readonly tone: "danger" | "warning";
  readonly text: string;
  readonly href?: string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Só o que pede atenção; com tudo em ordem a lista vem vazia. */
export function operationalAlerts(f: OperationalFacts): Alert[] {
  const out: Alert[] = [];
  if (f.overdueTasks > 0) out.push({ key: "overdue", tone: "danger", text: `${plural(f.overdueTasks, "tarefa atrasada", "tarefas atrasadas")} na equipa` });
  if (f.lateProjects > 0) out.push({ key: "projects", tone: "danger", text: `${plural(f.lateProjects, "projecto passou", "projectos passaram")} da data prevista sem entrega` });
  if (f.unassignedTasks > 0) out.push({ key: "unassigned", tone: "warning", text: `${plural(f.unassignedTasks, "tarefa aberta", "tarefas abertas")} sem responsável` });
  if (f.pendingDeletions > 0) out.push({ key: "deletions", tone: "warning", text: `${plural(f.pendingDeletions, "eliminação espera", "eliminações esperam")} pela decisão do titular`, href: "/admin/autorizacoes" });
  if (f.storagePct !== null && f.storagePct >= 80) out.push({ key: "storage", tone: f.storagePct >= 95 ? "danger" : "warning", text: `Armazenamento a ${f.storagePct} % da quota`, href: "/admin/armazenamento" });
  return out;
}
