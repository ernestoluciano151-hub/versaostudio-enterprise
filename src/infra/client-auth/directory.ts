import "server-only";
import type {
  ActivateInvitationInput, ClientAccount, ClientDirectory, ClientInvitationLookup, ClientPortalLink,
} from "@/application/client-auth/ports";
import { InvitationNotPendingError } from "@/application/client-auth/ports";
import type { RequestContext } from "@/application/identity/ports";
import type { Actor } from "@/domain/identity/authorization";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { withTenant } from "@/infra/db/tenant";

// Contas, ligações e convites do portal no Postgres (ADR-036 Fase 3). User, Account e Session não têm RLS
// (ADR-013 §2.1); Membership, ClientUser, Client e ClientInvitation têm, por isso antes de haver contexto só se
// lêem pelas funções SECURITY DEFINER (app_user_memberships, app_client_portal_links, app_find_client_invitation)
// e as escritas correm em withTenant. Filtro por organização explícito em cada query (CLAUDE.md regra 8).

type LinkRow = { organizationId: string; clientId: string; clientName: string; isPrimary: boolean };
type InvitationRow = {
  id: string; organizationId: string; clientId: string; clientName: string; clientHasTaxId: boolean; clientActive: boolean;
  email: string; expiresAt: Date; acceptedAt: Date | null; revokedAt: Date | null;
};

const requestMeta = (request: RequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

export class PrismaClientDirectory implements ClientDirectory {
  constructor(private readonly prisma: () => PrismaClient) {}

  private async hasMembership(userId: string): Promise<boolean> {
    const rows = await this.prisma().$queryRaw<{ organizationId: string }[]>`SELECT "organizationId" FROM app_user_memberships(${userId})`;
    return rows.length > 0;
  }

  private async links(userId: string): Promise<ClientPortalLink[]> {
    return this.prisma().$queryRaw<LinkRow[]>`SELECT * FROM app_client_portal_links(${userId})`;
  }

  private async account(where: { email: string } | { id: string }): Promise<ClientAccount | null> {
    const user = await this.prisma().user.findUnique({ where, select: { id: true, email: true, name: true, deletedAt: true, twoFactorEnabled: true } });
    if (!user) return null;
    const [isStaff, links] = await Promise.all([this.hasMembership(user.id), this.links(user.id)]);
    return {
      userId: user.id, email: user.email, name: user.name, deletedAt: user.deletedAt, twoFactorEnabled: user.twoFactorEnabled === true,
      isStaff, hasPortalAccess: links.length > 0,
    };
  }

  accountByEmail(email: string) {
    return this.account({ email });
  }

  accountById(userId: string) {
    if (typeof userId !== "string" || userId.length === 0) return Promise.resolve(null);
    return this.account({ id: userId });
  }

  async portalAccess(userId: string) {
    const [isStaff, links] = await Promise.all([this.hasMembership(userId), this.links(userId)]);
    return { isStaff, links };
  }

  async emailInUse(email: string): Promise<boolean> {
    return (await this.prisma().user.count({ where: { email } })) > 0;
  }

  async touchLastLogin(userId: string): Promise<void> {
    await this.prisma().user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  }

  async findInvitation(codeHash: string): Promise<ClientInvitationLookup | null> {
    if (!/^[0-9a-f]{64}$/.test(codeHash)) return null;
    const rows = await this.prisma().$queryRaw<InvitationRow[]>`SELECT * FROM app_find_client_invitation(${codeHash})`;
    return rows[0] ?? null;
  }

  activateInvitation(input: ActivateInvitationInput, request: RequestContext): Promise<{ userId: string }> {
    // Sem actor ainda: contexto de sistema da organização do convite (userId null, ADR-013 §2.2).
    return withTenant({ organizationId: input.organizationId, userId: null }, async (tx) => {
      // O e-mail foi indicado pela equipa a um contacto que ela conhece, e o código chegou por ela: a conta nasce
      // com o e-mail dado como confirmado. Sem isto, a primeira entrada por código apagaria a senha (Better Auth).
      const user = await tx.user.create({ data: { name: input.name, email: input.email, emailVerified: true }, select: { id: true } });
      await tx.account.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: input.passwordHash } });

      // Marca o convite com as condições na própria escrita: dois pedidos em paralelo não o aceitam duas vezes.
      const claimed = await tx.clientInvitation.updateMany({
        where: { id: input.invitationId, organizationId: input.organizationId, clientId: input.clientId, acceptedAt: null, revokedAt: null, expiresAt: { gt: input.now } },
        data: { acceptedAt: input.now, acceptedUserId: user.id, termsVersion: input.termsVersion, privacyVersion: input.privacyVersion },
      });
      if (claimed.count !== 1) throw new InvitationNotPendingError();

      const client = await tx.client.findFirst({ where: { id: input.clientId, organizationId: input.organizationId, deletedAt: null }, select: { id: true } });
      if (!client) throw new InvitationNotPendingError();
      const others = await tx.clientUser.count({ where: { organizationId: input.organizationId, clientId: input.clientId } });
      const link = await tx.clientUser.create({
        data: { organizationId: input.organizationId, clientId: input.clientId, userId: user.id, isPrimary: others === 0 },
        select: { id: true },
      });

      const meta = requestMeta(request);
      await tx.auditLog.create({
        data: {
          organizationId: input.organizationId, actorId: user.id, actorType: "USER", action: "client.portal_access_activated",
          entityType: "ClientUser", entityId: link.id, severity: "NOTICE",
          after: { invitationId: input.invitationId, clientId: input.clientId, termsVersion: input.termsVersion, privacyVersion: input.privacyVersion },
          ...meta,
        },
      });

      // NIF declarado: só preenche um vazio, nunca substitui o que a equipa registou. O valor fica na Client, não
      // no registo de auditoria.
      if (input.taxId) {
        const { count } = await tx.client.updateMany({ where: { id: input.clientId, organizationId: input.organizationId, taxId: null }, data: { taxId: input.taxId } });
        if (count === 1) {
          await tx.auditLog.create({
            data: {
              organizationId: input.organizationId, actorId: user.id, actorType: "USER", action: "client.tax_id_declared",
              entityType: "Client", entityId: input.clientId, severity: "NOTICE", after: { source: "portal_invite", invitationId: input.invitationId },
              ...meta,
            },
          });
        }
      }
      return { userId: user.id };
    });
  }

  async createInvitation(actor: Actor, input: { clientId: string; email: string; codeHash: string; expiresAt: Date }, request: RequestContext) {
    try {
      return await this.insertInvitation(actor, input, request);
    } catch (error) {
      // ClientInvitation_one_open (migração 019): dois convites em paralelo para a mesma empresa e e-mail.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "busy" as const;
      throw error;
    }
  }

  private insertInvitation(actor: Actor, input: { clientId: string; email: string; codeHash: string; expiresAt: Date }, request: RequestContext) {
    return withTenant({ organizationId: actor.organizationId, userId: actor.userId }, async (tx) => {
      if (typeof input.clientId !== "string" || input.clientId.length === 0) return null;
      const client = await tx.client.findFirst({
        where: { id: input.clientId, organizationId: actor.organizationId, deletedAt: null }, select: { id: true, name: true, legalName: true },
      });
      if (!client) return null;
      const meta = requestMeta(request);
      // Só um convite em aberto por empresa e e-mail (migração 019): o anterior, mesmo expirado, fica revogado.
      const open = await tx.clientInvitation.findMany({
        where: { organizationId: actor.organizationId, clientId: client.id, email: input.email, acceptedAt: null, revokedAt: null },
        select: { id: true },
      });
      for (const previous of open) {
        await tx.clientInvitation.updateMany({
          where: { id: previous.id, organizationId: actor.organizationId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() },
        });
        await tx.auditLog.create({
          data: {
            organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action: "client.portal_invite_revoked",
            entityType: "ClientInvitation", entityId: previous.id, severity: "NOTICE", after: { clientId: client.id, reason: "replaced" }, ...meta,
          },
        });
      }
      const invitation = await tx.clientInvitation.create({
        data: { organizationId: actor.organizationId, clientId: client.id, email: input.email, codeHash: input.codeHash, expiresAt: input.expiresAt, createdById: actor.userId },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action: "client.portal_invite_created",
          entityType: "ClientInvitation", entityId: invitation.id, severity: "NOTICE",
          after: { clientId: client.id, expiresAt: input.expiresAt.toISOString(), replaced: open.length }, ...meta,
        },
      });
      return { id: invitation.id, clientName: client.legalName ?? client.name };
    });
  }
}
