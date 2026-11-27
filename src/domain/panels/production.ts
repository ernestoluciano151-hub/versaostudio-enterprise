// Produção (ADR-035, Fase 6 dos painéis): os estados das sessões e das edições, as listas (shot list e checklist),
// as horas locais de Luanda, os timecodes e o orçamento de produção. Puro: sem base nem relógio próprio. As mesmas
// regras estão nas guardas da migração 013; aqui servem para mostrar só os botões que a base aceita e para dar
// mensagens claras antes de lá chegar.

// ── Sessões e captações ───────────────────────────────────────────────────────────────────────

export const SHOOT_KINDS = ["PHOTO", "VIDEO"] as const;
export type ShootKind = (typeof SHOOT_KINDS)[number];
export const SHOOT_STATUSES = ["SCHEDULED", "CAPTURED", "SELECTED", "RETOUCHED", "DELIVERED", "BACKED_UP", "SENT_TO_EDIT", "CANCELLED"] as const;
export type ShootStatus = (typeof SHOOT_STATUSES)[number];

export const SHOOT_KIND_LABEL: Readonly<Record<ShootKind, string>> = { PHOTO: "Sessão de fotografia", VIDEO: "Captação de vídeo" };

/** Os passos de cada tipo, pela ordem do prompt. */
export const SHOOT_FLOW: Readonly<Record<ShootKind, readonly ShootStatus[]>> = {
  PHOTO: ["SCHEDULED", "CAPTURED", "SELECTED", "RETOUCHED", "DELIVERED"],
  VIDEO: ["SCHEDULED", "CAPTURED", "BACKED_UP", "SENT_TO_EDIT"],
};

/** «Sessão» é feminino, «captação» também, mas o prompt escreve os estados do vídeo no masculino (o trabalho). */
export const SHOOT_STATUS_LABEL: Readonly<Record<ShootKind, Readonly<Partial<Record<ShootStatus, string>>>>> = {
  PHOTO: { SCHEDULED: "Agendada", CAPTURED: "Captada", SELECTED: "Seleccionada", RETOUCHED: "Retocada", DELIVERED: "Entregue", CANCELLED: "Cancelada" },
  VIDEO: { SCHEDULED: "Agendado", CAPTURED: "Captado", BACKED_UP: "Backup", SENT_TO_EDIT: "Enviado para edição", CANCELLED: "Cancelado" },
};

export const shootStatusLabel = (kind: ShootKind, status: ShootStatus) => SHOOT_STATUS_LABEL[kind][status] ?? status;

/** O passo seguinte, ou null quando já acabou (ou está cancelada). */
export function nextShootStatus(kind: ShootKind, status: ShootStatus): ShootStatus | null {
  const flow = SHOOT_FLOW[kind];
  const i = flow.indexOf(status);
  return i < 0 ? null : (flow[i + 1] ?? null);
}

/** Aberta = ainda tem passos à frente (nem acabou nem foi cancelada). */
export const shootIsOpen = (kind: ShootKind, status: ShootStatus) => nextShootStatus(kind, status) !== null;

/** O que falta para avançar (a base recusa o mesmo): Seleccionada exige uma favorita; Backup, um ficheiro concluído. */
export function shootAdvanceBlocker(
  kind: ShootKind, status: ShootStatus, files: { favorites: number; backedUp: number },
): string | null {
  const next = nextShootStatus(kind, status);
  if (next === "SELECTED" && files.favorites === 0) return "Marque pelo menos uma favorita antes de dar a sessão como seleccionada.";
  if (next === "BACKED_UP" && files.backedUp === 0) return "Ligue pelo menos um ficheiro já guardado no armazenamento antes de marcar o backup.";
  return null;
}

// ── Fila de edição ────────────────────────────────────────────────────────────────────────────

export const EDIT_STATUSES = ["NOT_STARTED", "EDITING", "INTERNAL_REVIEW", "CLIENT_REVIEW", "APPROVED", "CANCELLED"] as const;
export type EditStatus = (typeof EDIT_STATUSES)[number];
export const EDIT_FLOW = ["NOT_STARTED", "EDITING", "INTERNAL_REVIEW", "CLIENT_REVIEW", "APPROVED"] as const satisfies readonly EditStatus[];
export const EDIT_STATUS_LABEL: Readonly<Record<EditStatus, string>> = {
  NOT_STARTED: "Por iniciar", EDITING: "Em edição", INTERNAL_REVIEW: "Revisão interna", CLIENT_REVIEW: "Revisão do cliente",
  APPROVED: "Aprovado", CANCELLED: "Cancelado",
};

/** As passagens que a base aceita (sem contar cancelar): das revisões volta-se a «Em edição». */
export function editTransitions(status: EditStatus): EditStatus[] {
  switch (status) {
    case "NOT_STARTED": return ["EDITING"];
    case "EDITING": return ["INTERNAL_REVIEW"];
    case "INTERNAL_REVIEW": return ["CLIENT_REVIEW", "EDITING"];
    case "CLIENT_REVIEW": return ["APPROVED", "EDITING"];
    default: return [];
  }
}

export const editIsOpen = (status: EditStatus) => status !== "APPROVED" && status !== "CANCELLED";

// ── Listas (shot list e checklist) ────────────────────────────────────────────────────────────

export interface ListItem {
  readonly text: string;
  readonly done: boolean;
}

export const LIST_LIMITS = { items: 50, text: 200 } as const;

/** Uma linha por item, como se escreve numa caixa de texto; as vazias não contam. */
export function parseListLines(text: string): { ok: true; items: ListItem[] } | { ok: false; message: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim().replace(/^[-•*]\s*/, "")).filter((l) => l.length > 0);
  if (lines.length > LIST_LIMITS.items) return { ok: false, message: `No máximo ${LIST_LIMITS.items} linhas.` };
  const long = lines.find((l) => l.length > LIST_LIMITS.text);
  if (long) return { ok: false, message: `Cada linha com até ${LIST_LIMITS.text} caracteres.` };
  if (lines.some((l) => /[<>]/.test(l))) return { ok: false, message: "Sem os sinais < e >." };
  return { ok: true, items: lines.map((t) => ({ text: t, done: false })) };
}

/** Lê o JSON da base; o que não tiver a forma certa fica de fora (a guarda da base já o recusa). */
export function readList(value: unknown): ListItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => (v && typeof v === "object" && typeof (v as ListItem).text === "string" && typeof (v as ListItem).done === "boolean"
    ? [{ text: (v as ListItem).text, done: (v as ListItem).done }] : []));
}

/** Marca ou desmarca a linha `index`; null se não existir. */
export function setListItem(items: readonly ListItem[], index: number, done: boolean): ListItem[] | null {
  if (!Number.isInteger(index) || index < 0 || index >= items.length) return null;
  return items.map((item, i) => (i === index ? { text: item.text, done } : item));
}

export const listProgress = (items: readonly ListItem[]) => ({ done: items.filter((i) => i.done).length, total: items.length });

// ── Horas de Luanda (campos datetime-local) ───────────────────────────────────────────────────

const LUANDA_OFFSET_MS = 60 * 60_000;

/** «2026-11-27T09:30» lido como hora de Luanda (UTC+1, sem mudança de hora). */
export function fromLuandaLocal(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const utc = Date.UTC(y, mo - 1, d, h, mi) - LUANDA_OFFSET_MS;
  const back = new Date(utc + LUANDA_OFFSET_MS);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || back.getUTCHours() !== h) return null;
  return new Date(utc);
}

/** O inverso, para o `value`/`min` de um campo datetime-local. */
export function toLuandaLocal(date: Date): string {
  return new Date(date.getTime() + LUANDA_OFFSET_MS).toISOString().slice(0, 16);
}

/** Uma sessão dura no máximo 14 dias (CHECK shoot_period); uma requisição, 30 (equipment_request_values). */
export const PERIOD_LIMIT_DAYS = { shoot: 14, request: 30 } as const;

export function periodProblem(start: Date, end: Date, maxDays: number): string | null {
  if (end <= start) return "O fim tem de ser depois do início.";
  if (end.getTime() - start.getTime() > maxDays * 86_400_000) return `No máximo ${maxDays} dias.`;
  return null;
}

/** Dois períodos [a, b) e [c, d) sobrepõem-se? (igual ao && de tstzrange na base) */
export const overlaps = (a: { start: Date; end: Date }, b: { start: Date; end: Date }) => a.start < b.end && b.start < a.end;

// ── Timecodes ─────────────────────────────────────────────────────────────────────────────────

/** «1:23», «01:02:03» ou «1:02:03.5» → milissegundos (até 24 h); vazio → null; mal escrito → undefined. */
export function parseTimecode(value: string): number | null | undefined {
  const v = value.trim();
  if (v === "") return null;
  const m = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/.exec(v);
  if (!m) return undefined;
  const h = Number(m[1] ?? 0);
  const min = Number(m[2]);
  const s = Number(m[3]);
  if (min > 59 || s > 59 || (m[1] !== undefined && h > 23)) return undefined;
  const frac = m[4] ? Number(m[4].padEnd(3, "0")) : 0;
  return ((h * 60 + min) * 60 + s) * 1000 + frac;
}

/** 83_000 → «01:23»; 3_723_500 → «1:02:03.5». */
export function formatTimecode(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const frac = ms % 1000;
  const base = h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return frac ? `${base}.${String(frac).padStart(3, "0").replace(/0+$/, "")}` : base;
}

// ── Orçamento de produção ─────────────────────────────────────────────────────────────────────

/** Gasto em relação ao orçamento: percentagem inteira (arredondada para baixo) e se passou. Sem orçamento, null. */
export function budgetUse(budgetMinor: bigint | null, spentMinor: bigint): { pct: number | null; over: boolean } {
  if (budgetMinor === null) return { pct: null, over: false };
  if (budgetMinor === 0n) return { pct: spentMinor > 0n ? null : 0, over: spentMinor > 0n };
  return { pct: Number((spentMinor * 100n) / budgetMinor), over: spentMinor > budgetMinor };
}

/** «150 000,50» ou «150000» (Kz) → cêntimos; mal escrito ou negativo → null. Vazio → «sem orçamento». */
export function parseAmountMinor(value: string): bigint | null | "empty" {
  const v = value.trim().replace(/\s| /g, "");
  if (v === "") return "empty";
  const m = /^(\d{1,13})(?:,(\d{1,2}))?$/.exec(v.replace(/\.(?=\d{3}(?:\D|$))/g, ""));
  if (!m) return null;
  return BigInt(m[1]!) * 100n + BigInt((m[2] ?? "0").padEnd(2, "0"));
}

// ── Projectos em produção ─────────────────────────────────────────────────────────────────────

/** As fases do projecto que contam como «em produção» (do briefing à revisão do cliente). */
export const IN_PRODUCTION_STATUSES = ["BRIEFING", "PRE_PRODUCTION", "PRODUCTION", "POST_PRODUCTION", "CLIENT_REVIEW"] as const;

// ── Requisições de equipamento ────────────────────────────────────────────────────────────────

export const EQUIPMENT_REQUEST_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type EquipmentRequestStatus = (typeof EQUIPMENT_REQUEST_STATUSES)[number];
export const EQUIPMENT_REQUEST_LABEL: Readonly<Record<EquipmentRequestStatus, string>> = {
  PENDING: "Pendente", APPROVED: "Aprovada", REJECTED: "Recusada", CANCELLED: "Cancelada",
};

// ── Ficheiros ─────────────────────────────────────────────────────────────────────────────────

/** A cópia está no armazenamento quando o envio acabou e a soma de verificação ficou registada. */
export const fileIsBackedUp = (f: { status: string; checksumSha256: string | null; deletedAt: Date | null }) =>
  f.status === "COMPLETED" && f.checksumSha256 !== null && f.deletedAt === null;

/** Limites de texto iguais às CHECKs da migração 013. */
export const PRODUCTION_LIMITS = {
  title: 200, briefing: 4000, location: 200, format: 80, versionNote: 500, comment: 1000, request: 500, note: 1000, decisionNote: 300,
} as const;
