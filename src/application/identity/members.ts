// Gestão da equipa (ADR-014 §2.7–2.8). Cada acção: requirePermission → regras anti-escalada →
// escrita com contexto da organização → AuditLog (e AuthEvent quando mexe em acessos).
import { type Actor, ForbiddenError, assertCanAssignRole, assertCanManageMember, requirePermission } from "@/domain/identity/authorization";
import { INVITATION_TTL_SECONDS, invitationStatus, normalizeEmail } from "@/domain/identity/auth-policies";
import { PASSWORD_MESSAGES, checkPassword } from "@/domain/identity/password-policy";
import { STAFF_ROLES, type StaffRole } from "@/domain/identity/permissions";
import type { Result } from "./errors";
import { LIMITS, ipKey } from "./limits";
import { LastOwnerError } from "./ports";
import type {
  AttemptStore, AuthEventLog, AuthGateway, Clock, IdentityStore, InvitationRow, MemberRow, PasswordHasher, RequestContext, TokenFactory,
} from "./ports";

export interface MembersDeps {
  readonly store: IdentityStore;
  readonly events: AuthEventLog;
  readonly gateway: AuthGateway;
  readonly tokens: TokenFactory;
  readonly hasher: PasswordHasher;
  readonly attempts: AttemptStore;
  readonly clock: Clock;
}

/** Link de definição de senha emitido por um responsável: válido 60 min (ADR-014 §2.8). */
export const ISSUED_PASSWORD_LINK_SECONDS = 3600;

function isStaffRole(value: string): value is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(value);
}

async function guarded<T>(work: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ForbiddenError) return { ok: false, code: "forbidden" };
    if (error instanceof LastOwnerError) return { ok: false, code: "conflict", message: error.message };
    throw error;
  }
}

export async function listTeam(deps: MembersDeps, actor: Actor): Promise<{ members: MemberRow[]; invitations: InvitationRow[] }> {
  requirePermission(actor, "user:read");
  const [members, invitations] = await Promise.all([
    deps.store.listMembers(actor),
    deps.store.listPendingInvitations(actor, deps.clock.now()),
  ]);
  return { members, invitations };
}

export function inviteMember(deps: MembersDeps, actor: Actor, input: { email: string; role: string }, request: RequestContext): Promise<Result<{ token: string; expiresAt: Date }>> {
  return guarded(async (): Promise<Result<{ token: string; expiresAt: Date }>> => {
    requirePermission(actor, "user:invite");
    const email = normalizeEmail(input.email);
    if (!email) return { ok: false, code: "invalid_input", message: "Indique um e-mail válido." };
    if (!isStaffRole(input.role)) return { ok: false, code: "invalid_input", message: "Escolha um papel da equipa." };
    assertCanAssignRole(actor, input.role);

    const members = await deps.store.listMembers(actor);
    if (members.some((m) => m.email === email && m.isActive)) return { ok: false, code: "conflict", message: "Esta pessoa já é membro activo da equipa." };
    const pending = await deps.store.listPendingInvitations(actor, deps.clock.now());
    if (pending.some((i) => i.email === email)) return { ok: false, code: "conflict", message: "Já existe um convite pendente para este e-mail. Revogue-o antes de enviar outro." };

    const { token, hash } = deps.tokens.create();
    const expiresAt = new Date(deps.clock.now().getTime() + INVITATION_TTL_SECONDS * 1000);
    await deps.store.createInvitation(actor, { email, role: input.role, tokenHash: hash, expiresAt },
      { action: "invitation.create", entityType: "Invitation", entityId: "", severity: input.role === "OWNER" || input.role === "ADMIN" ? "WARNING" : "NOTICE", after: { email, role: input.role, expiresAt } }, request);
    return { ok: true, token, expiresAt };
  });
}

export function revokeInvitation(deps: MembersDeps, actor: Actor, invitationId: string, request: RequestContext): Promise<Result> {
  return guarded(async (): Promise<Result> => {
    requirePermission(actor, "user:invite");
    if (typeof invitationId !== "string" || !ID.test(invitationId)) return { ok: false, code: "not_found" };
    const revoked = await deps.store.revokeInvitation(actor, invitationId, deps.clock.now(), { action: "invitation.revoke", entityType: "Invitation", severity: "NOTICE" }, request);
    return revoked ? { ok: true } : { ok: false, code: "not_found" };
  });
}

/** O que a página do convite mostra antes de aceitar (organização, e-mail, papel). */
export async function previewInvitation(deps: MembersDeps, token: string): Promise<Result<{ organizationName: string; email: string; role: StaffRole; existingAccount: boolean }>> {
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return { ok: false, code: "invalid_token" };
  const invitation = await deps.store.findInvitationByTokenHash(deps.tokens.hash(token));
  if (!invitation || invitationStatus(invitation, deps.clock.now()) !== "pending" || !isStaffRole(invitation.role)) return { ok: false, code: "invalid_token" };
  const user = await deps.store.findUserByEmail(invitation.email);
  if (user?.deletedAt) return { ok: false, code: "invalid_token" };
  return { ok: true, organizationName: invitation.organizationName, email: invitation.email, role: invitation.role, existingAccount: !!user };
}

/**
 * Aceitar um convite. Conta nova: nome + senha (política). Conta existente: a senha actual prova
 * que é a mesma pessoa. Tudo numa transacção; o 2FA configura-se no primeiro acesso.
 */
export async function acceptInvitation(deps: MembersDeps, input: { token: string; name: string; password: string }, request: RequestContext): Promise<Result> {
  const rate = await deps.attempts.hit(`rl:token:ip:${ipKey(request.ip)}`, LIMITS.tokenUsePerIp.max, LIMITS.tokenUsePerIp.windowSeconds);
  if (!rate.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: rate.retryAfterSeconds };
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(input.token)) return { ok: false, code: "invalid_token" };
  const invitation = await deps.store.findInvitationByTokenHash(deps.tokens.hash(input.token));
  const now = deps.clock.now();
  if (!invitation || invitationStatus(invitation, now) !== "pending" || !isStaffRole(invitation.role)) return { ok: false, code: "invalid_token" };

  const existing = await deps.store.findUserByEmail(invitation.email);
  if (existing?.deletedAt) return { ok: false, code: "invalid_token" };

  let passwordHash: string | null = null;
  const name = input.name.trim().replace(/\s+/g, " ");
  if (existing) {
    const stored = await deps.hasher.credentialHash(existing.id);
    if (!stored || !(await deps.hasher.verify(stored, input.password))) return { ok: false, code: "invalid_credentials" };
  } else {
    if (name.length < 2 || name.length > 120) return { ok: false, code: "invalid_input", message: "Indique o seu nome (2 a 120 caracteres)." };
    const problem = checkPassword(input.password, { email: invitation.email });
    if (problem) return { ok: false, code: "weak_password", message: PASSWORD_MESSAGES[problem] };
    passwordHash = await deps.hasher.hash(input.password);
  }

  try {
    const { userId } = await deps.store.acceptInvitation({
      invitationId: invitation.id, organizationId: invitation.organizationId, email: invitation.email, role: invitation.role,
      name, passwordHash, existingUserId: existing?.id ?? null, now,
    });
    await deps.events.record({ type: "ROLE_CHANGED", success: true, userId, email: invitation.email, reason: `invitation_accepted:${invitation.role}` }, request);
    return { ok: true };
  } catch (error) {
    // Dois pedidos com o mesmo convite: o segundo encontra-o já aceite (ou o membro já existe).
    if (error instanceof Error && /invitation_not_pending|unique|duplicate/i.test(error.message)) return { ok: false, code: "invalid_token" };
    throw error;
  }
}

/** Ids vindos de formulários: só o formato de um id da base (cuid/uuid). */
const ID = /^[A-Za-z0-9_-]{8,64}$/;

async function loadTarget(deps: MembersDeps, actor: Actor, membershipId: string): Promise<MemberRow | null> {
  if (typeof membershipId !== "string" || !ID.test(membershipId)) return null;
  const target = await deps.store.findMember(actor, membershipId);
  if (!target) return null;
  assertCanManageMember(actor, target);
  return target;
}

export function changeMemberRole(deps: MembersDeps, actor: Actor, input: { membershipId: string; role: string }, request: RequestContext): Promise<Result> {
  return guarded(async (): Promise<Result> => {
    requirePermission(actor, "user:change_role");
    if (!isStaffRole(input.role)) return { ok: false, code: "invalid_input", message: "Escolha um papel da equipa." };
    const target = await loadTarget(deps, actor, input.membershipId);
    if (!target) return { ok: false, code: "not_found" };
    assertCanAssignRole(actor, input.role);
    if (target.role === input.role) return { ok: true };
    await deps.store.changeRole(actor, input.membershipId, input.role,
      { action: "membership.change_role", entityType: "Membership", severity: "CRITICAL", before: { role: target.role }, after: { role: input.role } }, request);
    await deps.events.record({ type: "ROLE_CHANGED", success: true, userId: target.userId, reason: `${target.role}->${input.role}` }, request);
    return { ok: true };
  });
}

export function deactivateMember(deps: MembersDeps, actor: Actor, membershipId: string, request: RequestContext): Promise<Result> {
  return guarded(async (): Promise<Result> => {
    requirePermission(actor, "user:deactivate");
    const target = await loadTarget(deps, actor, membershipId);
    if (!target) return { ok: false, code: "not_found" };
    if (!target.isActive) return { ok: true };
    await deps.store.deactivateMember(actor, membershipId, { action: "membership.deactivate", entityType: "Membership", severity: "WARNING", before: { isActive: true }, after: { isActive: false } }, request);
    await deps.events.record({ type: "SESSION_REVOKED", success: true, userId: target.userId, reason: "membership_deactivated" }, request);
    return { ok: true };
  });
}

export function issuePasswordLink(deps: MembersDeps, actor: Actor, membershipId: string, request: RequestContext): Promise<Result<{ token: string; expiresAt: Date }>> {
  return guarded(async (): Promise<Result<{ token: string; expiresAt: Date }>> => {
    requirePermission(actor, "user:update");
    const target = await loadTarget(deps, actor, membershipId);
    if (!target || !target.isActive) return { ok: false, code: "not_found" };
    const token = await deps.gateway.createPasswordResetToken(target.userId, ISSUED_PASSWORD_LINK_SECONDS);
    const expiresAt = new Date(deps.clock.now().getTime() + ISSUED_PASSWORD_LINK_SECONDS * 1000);
    await deps.store.audit(actor, { action: "user.issue_password_link", entityType: "User", entityId: target.userId, severity: "WARNING", after: { expiresAt } }, request);
    await deps.events.record({ type: "PASSWORD_RESET_REQUESTED", success: true, userId: target.userId, reason: "issued_by_admin" }, request);
    return { ok: true, token, expiresAt };
  });
}

export function resetMemberMfa(deps: MembersDeps, actor: Actor, membershipId: string, request: RequestContext): Promise<Result> {
  return guarded(async (): Promise<Result> => {
    requirePermission(actor, "user:reset_mfa");
    const target = await loadTarget(deps, actor, membershipId);
    if (!target) return { ok: false, code: "not_found" };
    await deps.store.resetMemberMfa(actor, membershipId, { action: "user.reset_mfa", entityType: "User", severity: "CRITICAL" }, request);
    await deps.events.record({ type: "MFA_DISABLED", success: true, userId: target.userId, reason: "reset_by_owner" }, request);
    return { ok: true };
  });
}

export function revokeMemberSessions(deps: MembersDeps, actor: Actor, membershipId: string, request: RequestContext): Promise<Result<{ revoked: number }>> {
  return guarded(async (): Promise<Result<{ revoked: number }>> => {
    requirePermission(actor, "session:revoke_any");
    const target = await loadTarget(deps, actor, membershipId);
    if (!target) return { ok: false, code: "not_found" };
    const revoked = await deps.store.revokeUserSessions(actor, target.userId, { action: "session.revoke_all", entityType: "User", entityId: target.userId, severity: "WARNING" }, request);
    await deps.events.record({ type: "SESSION_REVOKED", success: true, userId: target.userId, reason: `revoked_by_admin:${revoked}` }, request);
    return { ok: true, revoked };
  });
}
