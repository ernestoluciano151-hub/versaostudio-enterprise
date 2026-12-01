// Respostas do cliente no portal (ADR-042 Fase 5): aprovar ou pedir alterações a uma proposta ou a uma versão em
// revisão, e notas por timecode. Sem base nem rede. A base repete o que consegue (migração 022: comentário
// obrigatório para pedir alterações, de 1 a 2000 caracteres).
import { normalizeMessageBody } from "./messages";

export const RESPONSE_COMMENT_MIN = 5;
export const RESPONSE_COMMENT_MAX = 2000;
export const NOTE_MAX = 500;

export type ResponseDecision = "approve" | "changes";

export interface ValidResponse {
  readonly decision: ResponseDecision;
  /** Obrigatório para pedir alterações; opcional ao aprovar (`null` sem texto). */
  readonly comment: string | null;
}

export type ResponseValidation = { readonly ok: true; readonly value: ValidResponse } | { readonly ok: false; readonly error: string };

export function isResponseDecision(value: unknown): value is ResponseDecision {
  return value === "approve" || value === "changes";
}

/** Pedir alterações exige dizer quais; aprovar aceita um comentário opcional. */
export function validateResponse(decision: unknown, comment: unknown): ResponseValidation {
  if (!isResponseDecision(decision)) return { ok: false, error: "Escolha aprovar ou pedir alterações." };
  const text = typeof comment === "string" ? normalizeMessageBody(comment) : "";
  if (text.length > RESPONSE_COMMENT_MAX) return { ok: false, error: `O comentário tem mais de ${RESPONSE_COMMENT_MAX} caracteres.` };
  if (decision === "changes") {
    if (text.length === 0) return { ok: false, error: "Diga que alterações pretende. O comentário é obrigatório." };
    if (text.length < RESPONSE_COMMENT_MIN) return { ok: false, error: "Descreva as alterações com um pouco mais de detalhe." };
  }
  return { ok: true, value: { decision, comment: text.length > 0 ? text : null } };
}

export interface ValidNote {
  readonly timecodeMs: number;
  readonly text: string;
}

export type NoteValidation = { readonly ok: true; readonly value: ValidNote } | { readonly ok: false; readonly error: string };

/** Nota num momento do vídeo: o timecode cabe na duração (quando se sabe) e o texto tem de 1 a 500 caracteres. */
export function validateTimecodeNote(timecodeMs: unknown, text: unknown, durationSec: number | null): NoteValidation {
  if (typeof timecodeMs !== "number" || !Number.isInteger(timecodeMs) || timecodeMs < 0) return { ok: false, error: "Momento do vídeo inválido." };
  if (durationSec !== null && timecodeMs > durationSec * 1000) return { ok: false, error: "O momento indicado passa do fim do vídeo." };
  const body = typeof text === "string" ? normalizeMessageBody(text) : "";
  if (body.length === 0) return { ok: false, error: "Escreva a nota." };
  if (body.length > NOTE_MAX) return { ok: false, error: `A nota tem mais de ${NOTE_MAX} caracteres.` };
  return { ok: true, value: { timecodeMs, text: body } };
}

/** `01:23` ou `1:02:03`. */
export function formatTimecode(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
