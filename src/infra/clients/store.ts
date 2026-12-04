import "server-only";
import type {
  ClientDetail, ClientListRow, ClientsStore, InvitationMail, InvitationMailer, NewClientDraft,
} from "@/application/clients/manage-clients";
import type { RequestContext } from "@/application/identity/ports";
import { luandaDate } from "@/domain/clients/clients";
import type { Actor } from "@/domain/identity/authorization";
import { Prisma } from "@/generated/prisma/client";
import { withTenant } from "@/infra/db/tenant";
import { clientInvitationMessage } from "@/infra/client-auth/email";
import type { ResendEmailSender } from "@/infra/email/resend";

// Clientes e convites no backoffice (ADR-041). Tudo em withTenant com a organização do actor (RLS) e o filtro de
// organização explícito em cada consulta (CLAUDE.md regra 8). O AuditLog não leva dados pessoais (nome, e-mail,
// NIF): esses ficam só na Client.

const requestMeta = (request: RequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

export class PrismaClientsStore implements ClientsStore {
  list(actor: Actor, q: string | null, limit: number): Promise<readonly ClientListRow[]> {
    return withTenant({ organizationId: actor.organizationId, userId: actor.userId }, async (tx) => {
      const search = q
        ? { OR: [
            { name: { contains: q, mode: "insensitive" as const } },
            { legalName: { contains: q, mode: "insensitive" as const } },
            { email: { contains: q, mode: "insensitive" as const } },
            { taxId: { contains: q.replace(/[\s.-]/g, "").toUpperCase() } },
          ] }
        : {};
      const rows = await tx.client.findMany({
        where: { organizationId: actor.organizationId, deletedAt: null, ...search },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: limit,
        select: {
          id: true, name: true, legalName: true, type: true, taxId: true, email: true, phone: true, createdAt: true,
          _count: { select: { users: true, portalInvites: { where: { acceptedAt: null, revokedAt: null } } } },
        },
      });
      return rows.map((r) => ({
        id: r.id, name: r.legalName ?? r.name, type: r.type, taxId: r.taxId, email: r.email, phone: r.phone, createdAt: r.createdAt,
        portalUsers: r._count.users, openInvitations: r._count.portalInvites,
      }));
    });
  }

  read(actor: Actor, clientId: string): Promise<ClientDetail | null> {
    return withTenant({ organizationId: actor.organizationId, userId: actor.userId }, async (tx) => {
      const client = await tx.client.findFirst({
        where: { id: clientId, organizationId: actor.organizationId, deletedAt: null },
        select: {
          id: true, name: true, legalName: true, type: true, taxId: true, email: true, phone: true, whatsapp: true, createdAt: true,
          accountManager: { select: { userId: true } },
          users: { where: { organizationId: actor.organizationId }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }], select: { isPrimary: true, user: { select: { name: true, email: true, lastLoginAt: true } } } },
          portalInvites: {
            where: { organizationId: actor.organizationId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 50,
            select: { id: true, email: true, createdAt: true, expiresAt: true, acceptedAt: true, revokedAt: true, createdById: true },
          },
        },
      });
      if (!client) return null;
      // Nomes de quem criou cada convite e do gestor de conta (User não tem RLS; os ids vêm de linhas já filtradas).
      const ids = [...new Set([client.accountManager?.userId, ...client.portalInvites.map((i) => i.createdById)].filter((v): v is string => !!v))];
      const names = new Map((await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return {
        id: client.id, name: client.name, legalName: client.legalName, type: client.type, taxId: client.taxId, email: client.email,
        phone: client.phone, whatsapp: client.whatsapp, createdAt: client.createdAt,
        accountManagerName: client.accountManager ? names.get(client.accountManager.userId) ?? null : null,
        portalUsers: client.users.map((u) => ({ name: u.user.name, email: u.user.email, isPrimary: u.isPrimary, lastLoginAt: u.user.lastLoginAt })),
        invitations: client.portalInvites.map((i) => ({
          id: i.id, email: i.email, createdAt: i.createdAt, expiresAt: i.expiresAt, acceptedAt: i.acceptedAt, revokedAt: i.revokedAt,
          createdByName: i.createdById ? names.get(i.createdById) ?? null : null,
        })),
      };
    });
  }

  async create(actor: Actor, draft: NewClientDraft, request: RequestContext): Promise<{ readonly id: string } | "email_taken"> {
    try {
      return await withTenant({ organizationId: actor.organizationId, userId: actor.userId }, async (tx) => {
        const client = await tx.client.create({
          data: {
            organizationId: actor.organizationId, type: draft.type, name: draft.name, legalName: draft.legalName, taxId: draft.taxId,
            email: draft.email, phone: draft.phone, whatsapp: draft.whatsapp,
          },
          select: { id: true },
        });
        await tx.auditLog.create({
          data: {
            organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action: "client.created",
            entityType: "Client", entityId: client.id, severity: "INFO",
            after: { origin: "backoffice", type: draft.type, hasTaxId: draft.taxId !== null }, ...requestMeta(request),
          },
        });
        return client;
      });
    } catch (error) {
      // Client_organizationId_email_key: um e-mail por cliente em cada organização.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "email_taken";
      throw error;
    }
  }

  revokeInvitation(actor: Actor, invitationId: string, request: RequestContext): Promise<"ok" | "not_found" | "not_open"> {
    return withTenant({ organizationId: actor.organizationId, userId: actor.userId }, async (tx) => {
      const invitation = await tx.clientInvitation.findFirst({
        where: { id: invitationId, organizationId: actor.organizationId }, select: { id: true, clientId: true, acceptedAt: true, revokedAt: true },
      });
      if (!invitation) return "not_found";
      // A condição vai na própria escrita: uma activação em paralelo ganha ou perde, nunca as duas.
      const { count } = await tx.clientInvitation.updateMany({
        where: { id: invitation.id, organizationId: actor.organizationId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() },
      });
      if (count !== 1) return "not_open";
      await tx.auditLog.create({
        data: {
          organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action: "client.portal_invite_revoked",
          entityType: "ClientInvitation", entityId: invitation.id, severity: "NOTICE", after: { clientId: invitation.clientId, reason: "revoked" },
          ...requestMeta(request),
        },
      });
      return "ok";
    });
  }
}

/** O e-mail do convite pelo Resend (ADR-020). O código e o link não vão para os registos. */
export class ResendInvitationMailer implements InvitationMailer {
  readonly configured = true;
  constructor(private readonly resend: ResendEmailSender) {}

  send(to: string, mail: InvitationMail): Promise<void> {
    return this.resend.send(to, clientInvitationMessage({ companyName: mail.companyName, code: mail.code, link: mail.link, manualLink: mail.manualLink, validUntil: luandaDate(mail.expiresAt) }));
  }
}

export const disabledInvitationMailer: InvitationMailer = {
  configured: false,
  send: async () => {
    throw new Error("Envio de e-mail não configurado.");
  },
};
