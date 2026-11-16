// Regras de autenticação sem I/O (docs/security/authentication.md §4, §8, §11).

// ── Bloqueio progressivo por IP + conta (§8) ─────────────────────────────────────────────────
/** Segundos de bloqueio depois de `failures` falhas consecutivas. 0 = sem bloqueio. */
export function lockoutSeconds(failures: number): number {
  if (failures >= 8) return 3600;
  if (failures === 7) return 900;
  if (failures === 6) return 300;
  if (failures === 5) return 60;
  return 0;
}

/** Durante quanto tempo o contador de falhas se mantém sem novas tentativas. */
export const FAILURE_WINDOW_SECONDS = 24 * 3600;

// ── Sessões (§4) ─────────────────────────────────────────────────────────────────────────────
export const STAFF_SESSION_IDLE_SECONDS = 8 * 3600;
export const STAFF_SESSION_ABSOLUTE_SECONDS = 12 * 3600;
export const SESSION_REFRESH_SECONDS = 3600;

/** A biblioteca só tem expiração por inactividade; o limite absoluto é nosso. */
export function sessionWithinAbsoluteLifetime(createdAt: Date, now: Date, maxSeconds = STAFF_SESSION_ABSOLUTE_SECONDS): boolean {
  return now.getTime() - createdAt.getTime() < maxSeconds * 1000;
}

// ── Convites (§11) ───────────────────────────────────────────────────────────────────────────
export const INVITATION_TTL_SECONDS = 7 * 24 * 3600;

export type InvitationStatus = "pending" | "accepted" | "revoked" | "expired";

export function invitationStatus(
  invitation: { readonly acceptedAt: Date | null; readonly revokedAt: Date | null; readonly expiresAt: Date },
  now: Date,
): InvitationStatus {
  if (invitation.acceptedAt) return "accepted";
  if (invitation.revokedAt) return "revoked";
  if (invitation.expiresAt.getTime() <= now.getTime()) return "expired";
  return "pending";
}

// ── E-mail ───────────────────────────────────────────────────────────────────────────────────
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Forma canónica: sem espaços e em minúsculas (o Better Auth faz o mesmo ao entrar). */
export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}
