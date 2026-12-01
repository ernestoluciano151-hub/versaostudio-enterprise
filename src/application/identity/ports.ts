// Portas da identidade (ADR-011 §2.4): a aplicação descreve o que precisa; a infra implementa
// (src/infra/identity). Nada aqui conhece Better Auth, Prisma ou Redis.
import type { Actor } from "@/domain/identity/authorization";
import type { Permission, Role, StaffRole } from "@/domain/identity/permissions";

/** Dados do pedido HTTP, lidos no servidor. O IP vem só de X-Real-IP (escrito pelo Nginx). */
export interface RequestContext {
  readonly headers: Headers;
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export type AuthEventType =
  | "LOGIN_SUCCESS" | "LOGIN_FAILED" | "LOGOUT" | "LOGOUT_ALL" | "MFA_VERIFIED" | "MFA_FAILED" | "MFA_ENABLED"
  | "MFA_DISABLED" | "BACKUP_CODE_USED" | "PASSWORD_RESET_REQUESTED" | "PASSWORD_RESET" | "PASSWORD_CHANGED"
  | "ACCOUNT_LOCKED" | "SESSION_REVOKED" | "ROLE_CHANGED" | "ACCESS_DENIED"
  // Código de acesso por e-mail da Área do Cliente (ADR-036 Fase 3).
  | "MAGIC_LINK_SENT" | "MAGIC_LINK_USED";

export interface AuthEventInput {
  readonly type: AuthEventType;
  readonly success: boolean;
  readonly userId?: string | null;
  readonly email?: string | null;
  readonly method?: "PASSWORD" | "TOTP" | "BACKUP_CODE" | "MAGIC_LINK" | null;
  /** Código curto (ex.: "locked", "invalid_credentials"). Nunca senhas, códigos ou tokens. */
  readonly reason?: string | null;
}

export interface AuthEventLog {
  record(event: AuthEventInput, request: Pick<RequestContext, "ip" | "userAgent"> | null): Promise<void>;
}

/** Contadores no Redis: limites por janela e bloqueios. */
export interface AttemptStore {
  /** Conta uma tentativa na janela fixa; `allowed` é falso a partir da tentativa max+1. */
  hit(key: string, max: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
  /** Segundos de bloqueio que faltam (0 = livre). */
  lockedFor(key: string): Promise<number>;
  /** Soma uma falha (com validade) e devolve o total. */
  addFailure(key: string, ttlSeconds: number): Promise<number>;
  lock(key: string, seconds: number): Promise<void>;
  clear(key: string): Promise<void>;
}

export interface SessionInfo {
  readonly sessionId: string;
  readonly userId: string;
  readonly createdAt: Date;
  readonly activeOrganizationId: string | null;
  readonly user: { readonly email: string; readonly name: string; readonly twoFactorEnabled: boolean; readonly deletedAt: Date | null };
}

export interface SessionSummary {
  readonly id: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly current: boolean;
}

/**
 * Resultado do segundo passo. `locked`: a biblioteca bloqueou a conta (5 códigos errados seguidos,
 * em qualquer desafio) e recusa até o código certo durante `retryAfterSeconds`.
 */
export type SecondFactorOutcome =
  | { readonly status: "verified"; readonly userId: string }
  | { readonly status: "invalid" }
  | { readonly status: "locked"; readonly retryAfterSeconds: number };

/** A biblioteca de autenticação (Better Auth), vista pela aplicação. */
export interface AuthGateway {
  signInWithPassword(email: string, password: string, headers: Headers): Promise<{ status: "signed_in"; userId: string } | { status: "mfa_required" } | { status: "invalid" }>;
  verifySecondFactor(kind: "totp" | "backup", code: string, headers: Headers): Promise<SecondFactorOutcome>;
  /** refresh: false lê a sessão sem a prolongar (perguntas automáticas não contam como actividade, ADR-038). */
  getSession(headers: Headers, options?: { readonly refresh?: boolean }): Promise<SessionInfo | null>;
  signOut(headers: Headers): Promise<void>;
  startMfaEnrollment(password: string, headers: Headers): Promise<{ totpUri: string; backupCodes: string[] } | null>;
  confirmMfaEnrollment(code: string, headers: Headers): Promise<boolean>;
  changePassword(current: string, next: string, headers: Headers): Promise<boolean>;
  resetPassword(token: string, newPassword: string): Promise<{ userId: string } | null>;
  createPasswordResetToken(userId: string, ttlSeconds: number): Promise<string>;
  listSessions(headers: Headers): Promise<SessionSummary[]>;
  revokeOtherSessions(headers: Headers): Promise<void>;
}

export interface MembershipView {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly role: Role;
  readonly isActive: boolean;
  readonly grantedPermissions: readonly Permission[];
}

export interface MemberRow {
  readonly membershipId: string;
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly role: StaffRole;
  readonly isActive: boolean;
  readonly twoFactorEnabled: boolean;
  readonly lastLoginAt: Date | null;
}

export interface InvitationRow {
  readonly id: string;
  readonly email: string;
  readonly role: StaffRole;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

export interface InvitationLookup {
  readonly id: string;
  readonly organizationId: string;
  readonly organizationName: string;
  readonly email: string;
  readonly role: Role;
  readonly expiresAt: Date;
  readonly acceptedAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface AuditEntry {
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly severity: "INFO" | "NOTICE" | "WARNING" | "CRITICAL";
  readonly before?: unknown;
  readonly after?: unknown;
  readonly reason?: string | null;
}

/** Dados de identidade e equipa (Postgres; as escritas de equipa correm com contexto de organização). */
export interface IdentityStore {
  findUserByEmail(email: string): Promise<{ id: string; deletedAt: Date | null } | null>;
  memberships(userId: string): Promise<MembershipView[]>;
  setActiveOrganization(sessionId: string, organizationId: string | null): Promise<void>;
  touchLastLogin(userId: string): Promise<void>;

  listMembers(actor: Actor): Promise<MemberRow[]>;
  listPendingInvitations(actor: Actor, now: Date): Promise<InvitationRow[]>;
  findMember(actor: Actor, membershipId: string): Promise<MemberRow | null>;
  createInvitation(actor: Actor, input: { email: string; role: StaffRole; tokenHash: string; expiresAt: Date }, audit: AuditEntry, request: RequestContext): Promise<string>;
  revokeInvitation(actor: Actor, invitationId: string, now: Date, audit: Omit<AuditEntry, "entityId">, request: RequestContext): Promise<boolean>;
  findInvitationByTokenHash(tokenHash: string): Promise<InvitationLookup | null>;
  /** Utilizador (se novo) + conta com o hash + membership + convite aceite, numa transacção. */
  acceptInvitation(input: { invitationId: string; organizationId: string; email: string; role: StaffRole; name: string; passwordHash: string | null; existingUserId: string | null; now: Date }): Promise<{ userId: string }>;
  changeRole(actor: Actor, membershipId: string, role: StaffRole, audit: Omit<AuditEntry, "entityId">, request: RequestContext): Promise<void>;
  deactivateMember(actor: Actor, membershipId: string, audit: Omit<AuditEntry, "entityId">, request: RequestContext): Promise<void>;
  /** Apaga TwoFactor, desliga o 2FA e as sessões do utilizador (reposição do MFA por um OWNER). */
  resetMemberMfa(actor: Actor, membershipId: string, audit: Omit<AuditEntry, "entityId">, request: RequestContext): Promise<void>;
  revokeUserSessions(actor: Actor, userId: string, audit: AuditEntry, request: RequestContext): Promise<number>;
  audit(actor: Actor, entry: AuditEntry, request: RequestContext): Promise<void>;
}

/** Hash de senhas (argon2id) para as contas criadas pelos convites. */
export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(hash: string, password: string): Promise<boolean>;
  credentialHash(userId: string): Promise<string | null>;
}

export interface TokenFactory {
  /** Token aleatório de 32 bytes (base64url) e o seu SHA-256 (o que fica na base). */
  create(): { token: string; hash: string };
  hash(token: string): string;
}

export interface EmailSender {
  /** false quando não há fornecedor configurado (Resend pendente): o chamador diz-o ao utilizador. */
  readonly configured: boolean;
  sendPasswordReset(to: string, link: string): Promise<void>;
}

export interface Clock {
  now(): Date;
}

/** A base recusou deixar a organização sem OWNER activo (ADR-013 §3). */
export class LastOwnerError extends Error {
  constructor() {
    super("A organização tem de manter pelo menos um OWNER activo.");
    this.name = "LastOwnerError";
  }
}
