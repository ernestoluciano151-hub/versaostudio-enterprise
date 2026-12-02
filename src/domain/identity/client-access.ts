// Regras do acesso do cliente à Área do Cliente (ADR-042 Fase 3), sem I/O.
import { checkPassword, PASSWORD_MIN } from "./password-policy";

// ── Sessão ───────────────────────────────────────────────────────────────────────────────────
/**
 * Limite absoluto da sessão do cliente. A inactividade é a mesma da equipa (8 h, renovada com o uso,
 * a cargo da biblioteca). Sem «Lembrar este dispositivo» o cookie acaba ao fechar o browser e a sessão
 * dura no máximo 24 h (a biblioteca não a renova).
 */
export const CLIENT_SESSION_ABSOLUTE_SECONDS = 30 * 24 * 3600;

// ── Convite ──────────────────────────────────────────────────────────────────────────────────
/** 7 dias, como os convites da equipa. */
export const CLIENT_INVITATION_TTL_SECONDS = 7 * 24 * 3600;

/** Sem 0/O, 1/I/L: o código passa por WhatsApp ou telefone e é escrito à mão. 31 símbolos. */
export const INVITE_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const INVITE_CODE_LENGTH = 12;

/** Três grupos de 4 separados por hífen: «K7PQ-M2XD-9RTA». */
export function formatInviteCode(raw: string): string {
  return raw.match(/.{1,4}/g)?.join("-") ?? raw;
}

/** Forma canónica do que a pessoa escreveu (maiúsculas, sem espaços nem hífenes), ou null se não é um código. */
export function normalizeInviteCode(input: string): string | null {
  const value = input.normalize("NFKC").toUpperCase().replace(/[\s-]+/g, "");
  if (value.length !== INVITE_CODE_LENGTH) return null;
  for (const ch of value) if (!INVITE_CODE_ALPHABET.includes(ch)) return null;
  return value;
}

// ── Códigos por e-mail ───────────────────────────────────────────────────────────────────────
/** Código de acesso ou de verificação: 6 dígitos (espaços ignorados). */
export function normalizeAccessCode(input: string): string | null {
  const value = input.replace(/\s+/g, "");
  return /^\d{6}$/.test(value) ? value : null;
}

/** Minutos de validade do código de acesso (sem palavra-passe) e do código do segundo passo. */
export const ACCESS_CODE_TTL_SECONDS = 10 * 60;
export const SECOND_FACTOR_CODE_TTL_SECONDS = 10 * 60;
/** Tempo mínimo entre dois «Reenviar código». */
export const RESEND_COOLDOWN_SECONDS = 60;

// ── Nome ─────────────────────────────────────────────────────────────────────────────────────
export function normalizePersonName(input: string): string | null {
  const name = input.normalize("NFKC").replace(/\s+/g, " ").trim();
  return name.length >= 2 && name.length <= 120 && /\p{L}/u.test(name) ? name : null;
}

// ── Indicador de força ───────────────────────────────────────────────────────────────────────
export type PasswordStrength = { readonly score: 0 | 1 | 2 | 3 | 4; readonly label: string };

/**
 * Só para o indicador no ecrã. Quem decide é o checkPassword (o mesmo da equipa), no servidor: uma senha
 * que ele recusa nunca passa de «Fraca».
 */
export function passwordStrength(password: string, email?: string): PasswordStrength {
  if (password.length === 0) return { score: 0, label: "Por preencher" };
  if (checkPassword(password, email ? { email } : {})) return { score: 1, label: "Fraca" };
  const length = [...password].length;
  const kinds = [/\p{Ll}/u, /\p{Lu}/u, /\p{N}/u, /[^\p{L}\p{N}]/u].filter((r) => r.test(password)).length;
  const words = password.trim().split(/\s+/).length;
  if (length >= 20 || (length >= 16 && (kinds >= 3 || words >= 3))) return { score: 4, label: "Forte" };
  if (length >= PASSWORD_MIN + 2 || kinds >= 3) return { score: 3, label: "Boa" };
  return { score: 2, label: "Razoável" };
}
