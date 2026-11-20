// Regras puras da biblioteca de ficheiros (fase 7, ST-7.1 a ST-7.3; ADR-021). Sem base, sem rede.
import { safeFileName } from "./download-name";
import { extensionOf } from "./file-type";

/** Decisão D1 (20/11): um ficheiro eliminado restaura-se durante 30 dias; depois sai do R2. */
export const RESTORE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function purgeDateFor(deletedAt: Date): Date {
  return new Date(deletedAt.getTime() + RESTORE_DAYS * DAY_MS);
}

/** Tamanho da página da biblioteca. */
export const LIBRARY_PAGE_SIZE = 50;

/** Tipos de ficheiro, como na base (enum FileKind). */
export const FILE_KINDS = ["VIDEO", "PHOTO", "AUDIO", "DOCUMENT", "DESIGN_SOURCE", "ARCHIVE", "OTHER"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const FILE_KIND_LABELS: Record<FileKind, string> = {
  VIDEO: "Vídeo", PHOTO: "Fotografia", AUDIO: "Áudio", DOCUMENT: "Documento", DESIGN_SOURCE: "Design", ARCHIVE: "Arquivo comprimido", OTHER: "Outro",
};

export type RenameProblem = "empty" | "too_long" | "extension_changed";

/**
 * O nome novo de um ficheiro. É só metadado (a chave no R2 não muda), passa pelo mesmo safeFileName
 * do envio e mantém a extensão original: o tipo foi confirmado pelo servidor na conclusão e o
 * download usa-o. Devolve o nome limpo ou o problema.
 */
export function renamedFileName(current: string, requested: string): { ok: true; name: string } | { ok: false; problem: RenameProblem } {
  const trimmed = requested.trim();
  if (trimmed === "") return { ok: false, problem: "empty" };
  if ([...trimmed].length > 180) return { ok: false, problem: "too_long" };
  const name = safeFileName(trimmed);
  if (extensionOf(name) !== extensionOf(current)) return { ok: false, problem: "extension_changed" };
  return { ok: true, name };
}

/** A confirmação da eliminação definitiva: o nome exacto do ficheiro (espaços nas pontas não contam). */
export function purgeConfirmed(fileName: string, typed: string): boolean {
  return typed.trim() === fileName.trim() && typed.trim() !== "";
}

export type CategoryNameProblem = "empty" | "too_long";

/** Nome de uma categoria: 1 a 80 caracteres visíveis (CHECK FileCategory_name). */
export function categoryName(raw: string): { ok: true; name: string } | { ok: false; problem: CategoryNameProblem } {
  const name = raw.replace(/\s+/g, " ").trim();
  if (name === "") return { ok: false, problem: "empty" };
  if ([...name].length > 80) return { ok: false, problem: "too_long" };
  return { ok: true, name };
}

/** Identificador curto da categoria (CHECK FileCategory_slug): minúsculas, números e hífenes, até 64. */
export function categorySlug(name: string): string {
  const slug = name
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 64).replace(/-+$/g, "");
  return slug === "" ? "categoria" : slug;
}

// ── Paginação por cursor (uploadedAt desc, id desc) ─────────────────────────────────────────────

export interface LibraryCursor {
  readonly uploadedAt: Date;
  readonly id: string;
}

export function encodeCursor(c: LibraryCursor): string {
  return Buffer.from(`${c.uploadedAt.toISOString()}|${c.id}`, "utf8").toString("base64url");
}

/** null para um cursor inválido (a página volta ao início, nunca falha). */
export function decodeCursor(raw: string | null | undefined): LibraryCursor | null {
  if (!raw || raw.length > 200) return null;
  let text: string;
  try {
    text = Buffer.from(raw, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([A-Za-z0-9_-]{8,64})$/.exec(text);
  if (!match) return null;
  const uploadedAt = new Date(match[1]!);
  return Number.isNaN(uploadedAt.getTime()) ? null : { uploadedAt, id: match[2]! };
}

/** Texto da pesquisa para ILIKE: os caracteres especiais (%, _ e \) ficam literais. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
