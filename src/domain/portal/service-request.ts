// «Novo pedido de serviço» do portal (ADR-042 Fase 4): regras sem base nem rede. A base repete as que consegue
// (serviço entre os 6 e tamanho da descrição, migração 022). Anexos só quando o pedido é sobre um projecto que
// já existe (decisão de 26/11): o ficheiro vai para esse projecto, com o envio e a verificação que já existem.
import { CORE_SERVICE_KEYS, type CoreServiceKey } from "@/domain/content/core-services";

export const REQUEST_DESCRIPTION_MIN = 20;
export const REQUEST_DESCRIPTION_MAX = 2000;
/** Prazo desejado: de hoje até um ano (366 dias) à frente, em dias de Luanda. */
export const REQUEST_DESIRED_MAX_DAYS = 366;

export const REQUEST_ATTACHMENTS = {
  maxFiles: 5,
  maxBytes: 50 * 1024 * 1024,
  /** Documentos, imagens e vídeo curto de referência; subconjunto de FILE_TYPES (storage/file-type.ts). */
  extensions: ["pdf", "jpg", "jpeg", "png", "webp", "heic", "mp4", "mov", "zip"],
} as const;

export type RequestStatusValue = "RECEIVED" | "IN_REVIEW" | "ACCEPTED" | "DECLINED";

export const REQUEST_STATUS_LABELS: Readonly<Record<RequestStatusValue, string>> = {
  RECEIVED: "Recebido",
  IN_REVIEW: "Em análise",
  ACCEPTED: "Aceite",
  DECLINED: "Não avançou",
};

export function isCoreServiceKey(value: string): value is CoreServiceKey {
  return (CORE_SERVICE_KEYS as readonly string[]).includes(value);
}

/** Descrição como fica guardada: sem espaços nas pontas, sem mais de uma linha em branco seguida. */
export function normalizeRequestText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** `AAAA-MM-DD` do dia em Luanda. */
export function luandaDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Dia de calendário válido (`AAAA-MM-DD`) como meia-noite UTC, ou `null`. */
export function parseDateKey(value: string): Date | null {
  const m = DATE_KEY.exec(value);
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.toISOString().slice(0, 10) === value ? date : null;
}

export type RequestField = "serviceKey" | "description" | "desiredBy" | "attachments";

export interface RequestDraft {
  readonly serviceKey: string;
  readonly description: string;
  /** `AAAA-MM-DD` ou vazio. */
  readonly desiredBy: string | null;
  readonly projectId: string | null;
  readonly attachments: readonly { readonly name: string; readonly sizeBytes: number }[];
}

export interface ValidRequest {
  readonly serviceKey: CoreServiceKey;
  readonly description: string;
  readonly desiredBy: Date | null;
  readonly projectId: string | null;
}

export type RequestValidation =
  | { readonly ok: true; readonly value: ValidRequest }
  | { readonly ok: false; readonly errors: Partial<Record<RequestField, string>> };

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** Valida o pedido com o dia de hoje em Luanda. As mensagens são as do formulário. */
export function validateServiceRequest(draft: RequestDraft, now: Date): RequestValidation {
  const errors: Partial<Record<RequestField, string>> = {};
  if (!isCoreServiceKey(draft.serviceKey)) errors.serviceKey = "Escolha um dos serviços.";

  const description = normalizeRequestText(draft.description);
  if (description.length < REQUEST_DESCRIPTION_MIN) errors.description = `Descreva o que precisa (pelo menos ${REQUEST_DESCRIPTION_MIN} caracteres).`;
  else if (description.length > REQUEST_DESCRIPTION_MAX) errors.description = `A descrição tem mais de ${REQUEST_DESCRIPTION_MAX} caracteres.`;

  let desiredBy: Date | null = null;
  const desired = draft.desiredBy?.trim() ?? "";
  if (desired !== "") {
    const parsed = parseDateKey(desired);
    const today = parseDateKey(luandaDateKey(now))!;
    const days = parsed ? Math.round((parsed.getTime() - today.getTime()) / 86_400_000) : NaN;
    if (!parsed) errors.desiredBy = "Indique uma data válida.";
    else if (days < 0) errors.desiredBy = "O prazo desejado não pode ser no passado.";
    else if (days > REQUEST_DESIRED_MAX_DAYS) errors.desiredBy = "Indique um prazo até um ano a partir de hoje.";
    else desiredBy = parsed;
  }

  const files = draft.attachments;
  if (files.length > 0) {
    const allowed: readonly string[] = REQUEST_ATTACHMENTS.extensions;
    if (draft.projectId === null) errors.attachments = "Para juntar ficheiros, escolha o projecto a que o pedido diz respeito.";
    else if (files.length > REQUEST_ATTACHMENTS.maxFiles) errors.attachments = `Pode juntar até ${REQUEST_ATTACHMENTS.maxFiles} ficheiros.`;
    else if (files.some((f) => !allowed.includes(extensionOf(f.name)))) errors.attachments = "Tipo de ficheiro não aceite. Use PDF, imagem, vídeo MP4/MOV ou ZIP.";
    else if (files.some((f) => !(f.sizeBytes > 0) || f.sizeBytes > REQUEST_ATTACHMENTS.maxBytes)) errors.attachments = "Cada ficheiro pode ter até 50 MB.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { serviceKey: draft.serviceKey as CoreServiceKey, description, desiredBy, projectId: draft.projectId } };
}
