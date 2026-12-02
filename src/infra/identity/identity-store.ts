import "server-only";
import type {
  AuditEntry, IdentityStore, InvitationLookup, InvitationRow, MemberRow, MembershipView, RequestContext,
} from "@/application/identity/ports";
import { LastOwnerError } from "@/application/identity/ports";
import type { Actor } from "@/domain/identity/authorization";
import { activeRole, isPermission, type Role, type StaffRole } from "@/domain/identity/permissions";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { type TenantClient, withTenant } from "@/infra/db/tenant";

// Identidade e equipa no Postgres. As tabelas de identidade (User, Session, Account, TwoFactor)
// não têm RLS (ADR-013 §2.1); Membership, Invitation e AuditLog têm, por isso as escritas de
// equipa correm em withTenant com o actor. Filtro por organização explícito em cada query
// (CLAUDE.md regra 8): a RLS é a segunda barreira.

// role: o valor da base, que ainda pode ser um papel retirado (ADR-040 D3); só os activos dão acesso.
type MembershipRow = { organizationId: string; organizationName: string; role: string; isActive: boolean; grantedPermissions: string[] };
type InvitationFn = { id: string; organizationId: string; organizationName: string; email: string; role: Role; expiresAt: Date; acceptedAt: Date | null; revokedAt: Date | null };

const memberSelect = {
  id: true, role: true, isActive: true,
  user: { select: { id: true, name: true, email: true, twoFactorEnabled: true, lastLoginAt: true } },
} as const;

function toMember(m: Prisma.MembershipGetPayload<{ select: typeof memberSelect }>): MemberRow {
  return {
    membershipId: m.id, userId: m.user.id, name: m.user.name, email: m.user.email, role: m.role as StaffRole,
    isActive: m.isActive, twoFactorEnabled: m.user.twoFactorEnabled === true, lastLoginAt: m.user.lastLoginAt,
  };
}

function ctx(actor: Actor) {
  return { organizationId: actor.organizationId, userId: actor.userId };
}

function auditData(actor: Actor, entry: AuditEntry, request: RequestContext): Prisma.AuditLogUncheckedCreateInput {
  return {
    organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action: entry.action,
    entityType: entry.entityType, entityId: entry.entityId, severity: entry.severity,
    before: entry.before === undefined ? undefined : (JSON.parse(JSON.stringify(entry.before)) as Prisma.InputJsonValue),
    after: entry.after === undefined ? undefined : (JSON.parse(JSON.stringify(entry.after)) as Prisma.InputJsonValue),
    reason: entry.reason ?? null, ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null,
  };
}

/** A regra do OWNER é diferida: o erro chega no commit, com a constraint organization_active_owner. */
async function ownerRule<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Error && /organization_active_owner|pelo menos um OWNER/.test(`${error.message} ${String((error as { cause?: unknown }).cause ?? "")}`)) throw new LastOwnerError();
    throw error;
  }
}

async function findMemberIn(tx: TenantClient, organizationId: string, membershipId: string) {
  // Um id vazio ou ausente nunca chega à query: no Prisma, `id: undefined` é «sem filtro».
  if (typeof membershipId !== "string" || membershipId.length === 0) return null;
  return tx.membership.findFirst({ where: { id: membershipId, organizationId, role: { not: "CLIENT" } }, select: memberSelect });
}

export class PrismaIdentityStore implements IdentityStore {
  constructor(private readonly prisma: () => PrismaClient) {}

  async findUserByEmail(email: string) {
    return this.prisma().user.findUnique({ where: { email }, select: { id: true, deletedAt: true } });
  }

  async memberships(userId: string): Promise<MembershipView[]> {
    const rows = await this.prisma().$queryRaw<MembershipRow[]>`SELECT * FROM app_user_memberships(${userId})`;
    return rows.flatMap((r) => {
      const role = activeRole(r.role);
      return role ? [{ ...r, role, grantedPermissions: r.grantedPermissions.filter(isPermission) }] : [];
    });
  }

  async setActiveOrganization(sessionId: string, organizationId: string | null): Promise<void> {
    await this.prisma().session.update({ where: { id: sessionId }, data: { activeOrganizationId: organizationId } });
  }

  async touchLastLogin(userId: string): Promise<void> {
    await this.prisma().user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  }

  listMembers(actor: Actor): Promise<MemberRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.membership.findMany({ where: { organizationId: actor.organizationId, role: { not: "CLIENT" } }, select: memberSelect, orderBy: { createdAt: "asc" } });
      return rows.map(toMember);
    });
  }

  listPendingInvitations(actor: Actor, now: Date): Promise<InvitationRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.invitation.findMany({
        where: { organizationId: actor.organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        select: { id: true, email: true, role: true, expiresAt: true, createdAt: true }, orderBy: { createdAt: "desc" },
      });
      return rows.map((r) => ({ ...r, role: r.role as StaffRole }));
    });
  }

  findMember(actor: Actor, membershipId: string): Promise<MemberRow | null> {
    return withTenant(ctx(actor), async (tx) => {
      const row = await findMemberIn(tx, actor.organizationId, membershipId);
      return row ? toMember(row) : null;
    });
  }

  createInvitation(actor: Actor, input: { email: string; role: StaffRole; tokenHash: string; expiresAt: Date }, audit: AuditEntry, request: RequestContext): Promise<string> {
    return withTenant(ctx(actor), async (tx) => {
      const invitation = await tx.invitation.create({
        data: { organizationId: actor.organizationId, email: input.email, role: input.role, tokenHash: input.tokenHash, expiresAt: input.expiresAt, invitedById: actor.userId },
        select: { id: true },
      });
      await tx.auditLog.create({ data: auditData(actor, { ...audit, entityId: invitation.id }, request) });
      return invitation.id;
    });
  }

  revokeInvitation(actor: Actor, invitationId: string, now: Date, audit: Omit<AuditEntry, "entityId">, request: RequestContext): Promise<boolean> {
    return withTenant(ctx(actor), async (tx) => {
      if (typeof invitationId !== "string" || invitationId.length === 0) return false;
      const { count } = await tx.invitation.updateMany({
        where: { id: invitationId, organizationId: actor.organizationId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      if (count > 0) await tx.auditLog.create({ data: auditData(actor, { ...audit, entityId: invitationId }, request) });
      return count > 0;
    });
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<InvitationLookup | null> {
    const rows = await this.prisma().$queryRaw<InvitationFn[]>`SELECT * FROM app_find_invitation(${tokenHash})`;
    return rows[0] ?? null;
  }

  acceptInvitation(input: { invitationId: string; organizationId: string; email: string; role: StaffRole; name: string; passwordHash: string | null; existingUserId: string | null; now: Date }) {
    // Sem actor ainda: contexto de sistema da organização do convite (userId null, ADR-013 §2.2).
    return ownerRule(() => withTenant({ organizationId: input.organizationId, userId: null }, async (tx) => {
      // Marca o convite primeiro, com as condições na própria escrita: dois pedidos em paralelo
      // não aceitam o mesmo convite duas vezes.
      const claimed = await tx.invitation.updateMany({
        where: { id: input.invitationId, organizationId: input.organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: input.now } },
        data: { acceptedAt: input.now },
      });
      if (claimed.count !== 1) throw new Error("invitation_not_pending");

      let userId = input.existingUserId;
      if (!userId) {
        if (!input.passwordHash) throw new Error("password_required");
        const user = await tx.user.create({ data: { name: input.name, email: input.email, emailVerified: false }, select: { id: true } });
        userId = user.id;
        await tx.account.create({ data: { userId, accountId: userId, providerId: "credential", password: input.passwordHash } });
      }

      const existing = await tx.membership.findFirst({ where: { organizationId: input.organizationId, userId }, select: { id: true } });
      const membership = existing
        ? await tx.membership.update({ where: { id: existing.id }, data: { role: input.role, isActive: true, grantedPermissions: [] }, select: { id: true } })
        : await tx.membership.create({ data: { organizationId: input.organizationId, userId, role: input.role }, select: { id: true } });

      await tx.auditLog.create({
        data: {
          organizationId: input.organizationId, actorId: userId, actorType: "USER", action: "invitation.accept",
          entityType: "Membership", entityId: membership.id, severity: input.role === "OWNER" || input.role === "ADMIN" ? "WARNING" : "NOTICE",
          after: { invitationId: input.invitationId, role: input.role, reactivated: !!existing },
        },
      });
      return { userId };
    }));
  }

  changeRole(actor: Actor, membershipId: string, role: StaffRole, audit: Omit<AuditEntry, "entityId">, request: RequestContext): Promise<void> {
    return ownerRule(() => withTenant(ctx(actor), async (tx) => {
      const target = await findMemberIn(tx, actor.organizationId, membershipId);
      if (!target) throw new Error("membership_not_found");
      await tx.membership.update({ where: { id: membershipId }, data: { role } });
      // Efeito imediato: as sessões do membro acabam na mesma transacção (ADR-014 §2.7).
      await tx.session.deleteMany({ where: { userId: target.user.id } });
      await tx.auditLog.create({ data: auditData(actor, { ...audit, entityId: membershipId }, request) });
    }));
  }

  deactivateMember(actor: Actor, membershipId: string, audit: Omit<AuditEntry, "entityId">, request: RequestContext): Promise<void> {
    return ownerRule(() => withTenant(ctx(actor), async (tx) => {
      const target = await findMemberIn(tx, actor.organizationId, membershipId);
      if (!target) throw new Error("membership_not_found");
      await tx.membership.update({ where: { id: membershipId }, data: { isActive: false } });
      await tx.session.deleteMany({ where: { userId: target.user.id } });
      await tx.auditLog.create({ data: auditData(actor, { ...audit, entityId: membershipId }, request) });
    }));
  }

  resetMemberMfa(actor: Actor, membershipId: string, audit: Omit<AuditEntry, "entityId">, request: RequestContext): Promise<void> {
    return withTenant(ctx(actor), async (tx) => {
      const target = await findMemberIn(tx, actor.organizationId, membershipId);
      if (!target) throw new Error("membership_not_found");
      await tx.twoFactor.deleteMany({ where: { userId: target.user.id } });
      await tx.user.update({ where: { id: target.user.id }, data: { twoFactorEnabled: false } });
      await tx.session.deleteMany({ where: { userId: target.user.id } });
      await tx.auditLog.create({ data: auditData(actor, { ...audit, entityId: target.user.id }, request) });
    });
  }

  revokeUserSessions(actor: Actor, userId: string, audit: AuditEntry, request: RequestContext): Promise<number> {
    return withTenant(ctx(actor), async (tx) => {
      const { count } = await tx.session.deleteMany({ where: { userId } });
      await tx.auditLog.create({ data: auditData(actor, { ...audit, after: { revoked: count } }, request) });
      return count;
    });
  }

  audit(actor: Actor, entry: AuditEntry, request: RequestContext): Promise<void> {
    return withTenant(ctx(actor), async (tx) => {
      await tx.auditLog.create({ data: auditData(actor, entry, request) });
    });
  }
}
