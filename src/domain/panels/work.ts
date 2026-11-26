// Trabalho do dia nos painéis da equipa (ADR-034, Fase 4): separar as tarefas em «Hoje», «Esta semana» e
// «Atrasadas», decidir que mudanças de estado cada pessoa pode fazer e medir o mês. Puro: sem base nem relógio
// próprio (quem chama passa o «agora»).
//
// Luanda está em UTC+1 todo o ano (Angola não muda a hora), por isso os limites do dia, da semana e do mês
// calculam-se com um desvio fixo, sem tabelas de fusos.

export const TASK_STATUSES = ["TODO", "IN_PROGRESS", "REVIEW", "DONE", "CANCELLED"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const OPEN_TASK_STATUSES = ["TODO", "IN_PROGRESS", "REVIEW"] as const satisfies readonly TaskStatus[];
export const TASK_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_STATUS_LABEL: Readonly<Record<TaskStatus, string>> = {
  TODO: "Por fazer", IN_PROGRESS: "Em curso", REVIEW: "Em revisão", DONE: "Concluída", CANCELLED: "Cancelada",
};
export const TASK_PRIORITY_LABEL: Readonly<Record<TaskPriority, string>> = {
  LOW: "Baixa", NORMAL: "Normal", HIGH: "Alta", URGENT: "Urgente",
};

export const REPORT_KINDS = ["UPDATE", "BLOCKER", "APPROVAL_REQUEST"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const REPORT_KIND_LABEL: Readonly<Record<ReportKind, string>> = {
  UPDATE: "Actualização", BLOCKER: "Bloqueio", APPROVAL_REQUEST: "Pedido de aprovação",
};

/** Limites de texto iguais às CHECKs da base (migrações 011 e 012). */
export const WORK_LIMITS = { workLog: 500, reportMessage: 4000, notificationTitle: 200, notificationBody: 1000 } as const;

// ── Calendário de Luanda ──────────────────────────────────────────────────────────────────────

const LUANDA_OFFSET_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** Início (inclusive) e fim (exclusivo) do dia de Luanda que contém `now`. */
export function luandaDay(now: Date): { start: Date; end: Date } {
  const local = now.getTime() + LUANDA_OFFSET_MS;
  const start = local - (((local % DAY_MS) + DAY_MS) % DAY_MS) - LUANDA_OFFSET_MS;
  return { start: new Date(start), end: new Date(start + DAY_MS) };
}

/** Fim (exclusivo) da semana de Luanda: segunda-feira seguinte às 00:00. A semana começa à segunda. */
export function luandaWeekEnd(now: Date): Date {
  const { end } = luandaDay(now);
  const weekday = new Date(now.getTime() + LUANDA_OFFSET_MS).getUTCDay(); // 0 = domingo
  const daysAfterToday = (7 - weekday) % 7; // domingo: 0; segunda: 6
  return new Date(end.getTime() + daysAfterToday * DAY_MS);
}

/** Dia 1 do mês de Luanda que contém `now`, às 00:00. */
export function luandaMonthStart(now: Date): Date {
  const local = new Date(now.getTime() + LUANDA_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - LUANDA_OFFSET_MS);
}

// ── Separadores das tarefas ───────────────────────────────────────────────────────────────────

export const TASK_TABS = ["hoje", "semana", "atrasadas"] as const;
export type TaskTab = (typeof TASK_TABS)[number];
export const TASK_TAB_LABEL: Readonly<Record<TaskTab, string>> = { hoje: "Hoje", semana: "Esta semana", atrasadas: "Atrasadas" };

/** O separador do endereço; qualquer outro valor (ou nenhum) é «Hoje». */
export function parseTaskTab(value: unknown): TaskTab {
  return typeof value === "string" && (TASK_TABS as readonly string[]).includes(value) ? (value as TaskTab) : "hoje";
}

export interface DatedTask {
  readonly status: TaskStatus;
  readonly dueAt: Date | null;
}

export interface TaskBuckets<T> {
  /** Abertas com o prazo já passado. */
  readonly overdue: readonly T[];
  /** Abertas com prazo entre agora e o fim do dia. */
  readonly today: readonly T[];
  /** Abertas com prazo entre agora e o fim da semana (inclui as de hoje). */
  readonly week: readonly T[];
  /** Abertas sem prazo (aparecem em «Esta semana», à parte). */
  readonly noDue: readonly T[];
  /** Abertas com prazo depois desta semana: só se contam. */
  readonly laterCount: number;
}

export const isOpen = (status: TaskStatus) => (OPEN_TASK_STATUSES as readonly TaskStatus[]).includes(status);

/** Separa as tarefas abertas pelo prazo; as concluídas e canceladas ficam de fora. Mantém a ordem recebida. */
export function bucketTasks<T extends DatedTask>(tasks: readonly T[], now: Date): TaskBuckets<T> {
  const { end } = luandaDay(now);
  const weekEnd = luandaWeekEnd(now);
  const open = tasks.filter((t) => isOpen(t.status));
  const at = (t: T) => t.dueAt?.getTime() ?? null;
  return {
    overdue: open.filter((t) => at(t) !== null && at(t)! < now.getTime()),
    today: open.filter((t) => at(t) !== null && at(t)! >= now.getTime() && at(t)! < end.getTime()),
    week: open.filter((t) => at(t) !== null && at(t)! >= now.getTime() && at(t)! < weekEnd.getTime()),
    noDue: open.filter((t) => at(t) === null),
    laterCount: open.filter((t) => at(t) !== null && at(t)! >= weekEnd.getTime()).length,
  };
}

// ── Mudança de estado ─────────────────────────────────────────────────────────────────────────

/**
 * Quem tem a tarefa muda-a entre «Por fazer», «Em curso», «Em revisão» e «Concluída» (e reabre-a). Cancelar,
 * ou tirar do cancelamento, é de quem distribui o trabalho (`task:assign` em toda a organização).
 */
export function taskStatusChange(from: TaskStatus, to: TaskStatus, canCancel: boolean): "ok" | "same" | "forbidden" {
  if (from === to) return "same";
  if ((from === "CANCELLED" || to === "CANCELLED") && !canCancel) return "forbidden";
  return "ok";
}

// ── Desempenho do mês ─────────────────────────────────────────────────────────────────────────

export interface CompletedTask extends DatedTask {
  readonly completedAt: Date | null;
}

export interface MonthPerformance {
  /** Concluídas desde o dia 1 deste mês (Luanda). */
  readonly completed: number;
  /** Das concluídas, quantas tinham prazo. */
  readonly withDue: number;
  /** Das que tinham prazo, quantas ficaram prontas até ao prazo. */
  readonly onTime: number;
  /** Percentagem arredondada; null sem nenhuma com prazo (não se inventa um número). */
  readonly onTimePct: number | null;
}

export function monthPerformance(tasks: readonly CompletedTask[], now: Date): MonthPerformance {
  const from = luandaMonthStart(now).getTime();
  const done = tasks.filter((t) => t.status === "DONE" && t.completedAt !== null && t.completedAt.getTime() >= from);
  const withDue = done.filter((t) => t.dueAt !== null);
  const onTime = withDue.filter((t) => t.completedAt!.getTime() <= t.dueAt!.getTime()).length;
  return { completed: done.length, withDue: withDue.length, onTime, onTimePct: withDue.length ? Math.round((onTime / withDue.length) * 100) : null };
}

/** Corta um texto para caber numa coluna, com reticências. */
export function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

// ── Registo de horas (ADR-035 P7) ─────────────────────────────────────────────────────────────

/** Até 24 h por dia (a base soma e recusa o resto); só os últimos 31 dias, para não se corrigir o passado. */
export const TIME_LIMITS = { dayMinutes: 1440, description: 300, backDays: 31 } as const;

/**
 * Duração escrita por uma pessoa, em minutos: «90», «1h», «1h30», «1h 30m», «45m», «1:30» ou «1,5 h».
 * null quando não se percebe ou fica fora de 1 minuto a 24 horas.
 */
export function parseDuration(raw: string): number | null {
  const v = raw.trim().toLowerCase().replace(/\s+/g, "");
  let minutes: number | null = null;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,4})(?:m|min)?$/.exec(v))) minutes = Number(m[1]);
  else if ((m = /^(\d{1,2}):([0-5]\d)$/.exec(v))) minutes = Number(m[1]) * 60 + Number(m[2]);
  else if ((m = /^(\d{1,2})h(?:([0-5]?\d)(?:m|min)?)?$/.exec(v))) minutes = Number(m[1]) * 60 + Number(m[2] ?? 0);
  else if ((m = /^(\d{1,2})[,.](\d{1,2})h$/.exec(v))) minutes = Math.round(Number(`${m[1]}.${m[2]}`) * 60);
  if (minutes === null || !Number.isInteger(minutes) || minutes < 1 || minutes > TIME_LIMITS.dayMinutes) return null;
  return minutes;
}

/** «1 h 30 min», «45 min», «8 h». */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** O dia de Luanda que contém `now`, como «AAAA-MM-DD». */
export function luandaDateKey(now: Date): string {
  return new Date(now.getTime() + LUANDA_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * «AAAA-MM-DD» → a data (meia-noite UTC, como a coluna `@db.Date` a guarda), se for um dia real entre há
 * `TIME_LIMITS.backDays` dias e hoje (Luanda). Devolve o motivo quando não serve.
 */
export function workedOnFrom(value: string, now: Date): { ok: true; date: Date } | { ok: false; message: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return { ok: false, message: "Escolha o dia." };
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return { ok: false, message: "Dia inválido." };
  const today = new Date(`${luandaDateKey(now)}T00:00:00.000Z`);
  if (date > today) return { ok: false, message: "As horas não podem ser de um dia futuro." };
  if (today.getTime() - date.getTime() > TIME_LIMITS.backDays * DAY_MS) return { ok: false, message: `Só os últimos ${TIME_LIMITS.backDays} dias.` };
  return { ok: true, date };
}

/** Segunda-feira da semana de Luanda que contém `now`, como data (meia-noite UTC). */
export function luandaWeekStartDate(now: Date): Date {
  const today = new Date(`${luandaDateKey(now)}T00:00:00.000Z`);
  const weekday = today.getUTCDay(); // 0 = domingo
  return new Date(today.getTime() - ((weekday + 6) % 7) * DAY_MS);
}
