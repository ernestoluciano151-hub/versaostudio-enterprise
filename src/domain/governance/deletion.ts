// Eliminação com autorização prévia (ADR-033). Regras puras: o que se elimina, o motivo, quando caduca um
// pedido pendente e o prazo de um pedido do titular dos dados. Quem decide se elimina já ou pede é o caso de
// uso (deletion:approve); a base volta a impor o essencial (triggers da migração 20261125090000).

/** Como na base (enum DeletionTarget). FILE_PURGE é a eliminação definitiva de um ficheiro já eliminado. */
export const DELETION_TARGETS = ["LEAD", "FILE", "FILE_PURGE", "DELIVERABLE"] as const;
export type DeletionTarget = (typeof DELETION_TARGETS)[number];

/** Como na base (enum DeletionReason). */
export const DELETION_REASONS = ["SUBJECT_REQUEST", "TEST", "DUPLICATE", "SPAM", "OTHER"] as const;
export type DeletionReason = (typeof DELETION_REASONS)[number];

/** Por onde a pessoa pediu para apagar (enum DeletionChannel). */
export const DELETION_CHANNELS = ["EMAIL", "WHATSAPP", "PHONE", "IN_PERSON"] as const;
export type DeletionChannel = (typeof DELETION_CHANNELS)[number];

/** Como na base (enum DeletionStatus). */
export const DELETION_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED", "EXPIRED"] as const;
export type DeletionStatus = (typeof DELETION_STATUSES)[number];

export const DELETION_TARGET_LABELS: Record<DeletionTarget, string> = {
  LEAD: "Pedido de orçamento",
  FILE: "Ficheiro",
  FILE_PURGE: "Ficheiro (eliminação definitiva)",
  DELIVERABLE: "Entregável",
};

/** O primeiro motivo muda de nome conforme quem é o dono dos dados (D3). */
export function reasonLabel(reason: DeletionReason, target: DeletionTarget): string {
  switch (reason) {
    case "SUBJECT_REQUEST": return target === "LEAD" ? "A pessoa pediu para apagar os seus dados" : "O cliente pediu para apagar";
    case "TEST": return "Pedido de teste";
    case "DUPLICATE": return "Duplicado";
    case "SPAM": return "Lixo ou abuso";
    case "OTHER": return "Outro";
  }
}

export const DELETION_CHANNEL_LABELS: Record<DeletionChannel, string> = {
  EMAIL: "E-mail",
  WHATSAPP: "WhatsApp",
  PHONE: "Telefone",
  IN_PERSON: "Presencial",
};

export const DELETION_STATUS_LABELS: Record<DeletionStatus, string> = {
  PENDING: "À espera do titular",
  APPROVED: "Aprovado e eliminado",
  REJECTED: "Recusado",
  CANCELLED: "Cancelado por quem pediu",
  EXPIRED: "Caducou",
};

/** Nota do pedido e motivo da recusa: texto curto, sem dados pessoais (CHECK na base). */
export const DELETION_NOTE_MAX = 300;
/** Um pedido pendente caduca ao fim de 14 dias, menos o do titular dos dados, que nunca caduca. */
export const DELETION_PENDING_DAYS = 14;
/** Prazo de resposta prometido na política de privacidade. */
export const SUBJECT_DEADLINE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface DeletionReasonInput {
  readonly reason: DeletionReason;
  readonly channel: DeletionChannel | null;
  /** O dia em que a pessoa pediu (meio-dia em Luanda), só com SUBJECT_REQUEST. */
  readonly subjectRequestedAt: Date | null;
  readonly note: string | null;
}

export type DeletionReasonProblem = "reason" | "channel" | "date" | "date_future" | "note_required" | "note_too_long" | "note_tags";

export const DELETION_REASON_MESSAGES: Record<DeletionReasonProblem, string> = {
  reason: "Escolha o motivo da eliminação.",
  channel: "Diga por onde a pessoa pediu para apagar.",
  date: "Indique o dia em que a pessoa pediu para apagar.",
  date_future: "O dia do pedido não pode ser depois de hoje.",
  note_required: "Com o motivo «Outro», explique numa nota.",
  note_too_long: `A nota pode ter até ${DELETION_NOTE_MAX} caracteres.`,
  note_tags: "A nota não pode ter os sinais < e >.",
};

export interface RawDeletionReason {
  readonly reason?: string;
  readonly channel?: string;
  readonly subjectRequestedAt?: string;
  readonly note?: string;
}

const isOneOf = <T extends string>(list: readonly T[], value: string | undefined): value is T =>
  value !== undefined && (list as readonly string[]).includes(value);

/** Lê o motivo do formulário. `today` é o dia de hoje em Luanda («AAAA-MM-DD»). */
export function parseDeletionReason(raw: RawDeletionReason, today: string):
  { readonly ok: true; readonly value: DeletionReasonInput } | { readonly ok: false; readonly problem: DeletionReasonProblem } {
  if (!isOneOf(DELETION_REASONS, raw.reason)) return { ok: false, problem: "reason" };
  const note = (raw.note ?? "").trim();
  if ([...note].length > DELETION_NOTE_MAX) return { ok: false, problem: "note_too_long" };
  if (/[<>]/.test(note)) return { ok: false, problem: "note_tags" };
  if (raw.reason === "OTHER" && note === "") return { ok: false, problem: "note_required" };
  if (raw.reason !== "SUBJECT_REQUEST") {
    return { ok: true, value: { reason: raw.reason, channel: null, subjectRequestedAt: null, note: note || null } };
  }
  if (!isOneOf(DELETION_CHANNELS, raw.channel)) return { ok: false, problem: "channel" };
  const day = raw.subjectRequestedAt ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, problem: "date" };
  const at = new Date(`${day}T12:00:00+01:00`); // Africa/Luanda
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) return { ok: false, problem: "date" };
  if (day > today) return { ok: false, problem: "date_future" };
  return { ok: true, value: { reason: "SUBJECT_REQUEST", channel: raw.channel, subjectRequestedAt: at, note: note || null } };
}

/** Quando caduca um pedido criado agora; `null` para o do titular dos dados (D3: nunca se esconde). */
export function pendingExpiry(reason: DeletionReason, now: Date): Date | null {
  return reason === "SUBJECT_REQUEST" ? null : new Date(now.getTime() + DELETION_PENDING_DAYS * DAY_MS);
}

/** Dias até ao fim do prazo da política (negativo = passou). */
export function subjectDaysLeft(subjectRequestedAt: Date, now: Date): number {
  const deadline = subjectRequestedAt.getTime() + SUBJECT_DEADLINE_DAYS * DAY_MS;
  return Math.ceil((deadline - now.getTime()) / DAY_MS);
}

/** «AAAA-MM-DD» de hoje em Luanda. */
export function luandaDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Pedidos de orçamento: a confirmação escrita é o nome da pessoa, como nos ficheiros e entregáveis. */
export function nameConfirmed(name: string, typed: string): boolean {
  return typed.trim() !== "" && typed.trim() === name.trim();
}
