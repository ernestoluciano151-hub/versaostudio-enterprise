import "server-only";
import type { DeletionApproval } from "@/application/governance/deletions";
import type { LeadReader, LeadRow } from "@/application/leads/list-leads";
import type { LeadAdminStore, LeadFacts, ManualLeadDraft } from "@/application/leads/manage-leads";
import type { LeadDraft, LeadRequestMeta, PublicLeadStore } from "@/application/leads/submit-public-lead";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import { manualSource } from "@/domain/leads/manual-lead";
import { withTenant } from "@/infra/db/tenant";
import { DeletionNotAuthorized, authorizeDeletion } from "@/infra/governance/deletion-store";

// Leads (SP-3, ADR-032 §2.1). A escrita anónima abre o contexto da organização do site (configuração, nunca o
// pedido) sem utilizador: a base valida a organização e a RLS impõe-na. O AuditLog guarda o consentimento e a
// versão da política, sem os dados pessoais (esses ficam só no Lead).
export class PrismaLeadStore implements PublicLeadStore, LeadReader {
  constructor(private readonly siteOrganizationId: string | null) {}

  async create(draft: LeadDraft, meta: LeadRequestMeta): Promise<{ id: string }> {
    const organizationId = this.siteOrganizationId;
    if (!organizationId) throw new Error("lead: organização do site não configurada");
    return withTenant({ organizationId, userId: null }, async (tx) => {
      const lead = await tx.lead.create({
        data: {
          organizationId,
          name: draft.name,
          phone: draft.phone,
          email: draft.email,
          company: draft.company,
          taxId: draft.taxId,
          message: draft.message,
          serviceInterest: draft.package ? `${draft.serviceLabel} · ${draft.package}` : draft.serviceLabel,
          budgetRange: draft.budget,
          utmSource: draft.utmSource,
          utmMedium: draft.utmMedium,
          utmCampaign: draft.utmCampaign,
          utmTerm: draft.utmTerm,
          utmContent: draft.utmContent,
          referrer: draft.referrer,
          landingPage: draft.landingPage,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId,
          actorType: "SYSTEM",
          action: "lead.create",
          entityType: "Lead",
          entityId: lead.id,
          after: { origin: "site", service: draft.serviceKey, budget: draft.budget, consent: true, privacyVersion: meta.privacyVersion },
          ip: meta.ip?.slice(0, 64) ?? null,
          userAgent: meta.userAgent?.slice(0, 512) ?? null,
        },
      });
      return lead;
    });
  }

  latest(actor: Actor, limit: number): Promise<readonly LeadRow[]> {
    return withTenant({ organizationId: actor.organizationId, userId: actor.userId }, (tx) =>
      tx.lead.findMany({
        where: { organizationId: actor.organizationId, deletedAt: null },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
        select: {
          id: true, createdAt: true, name: true, phone: true, email: true, company: true, taxId: true, serviceInterest: true,
          budgetRange: true, message: true,
          status: true, utmSource: true, utmCampaign: true, referrer: true, landingPage: true, owner: { select: { name: true } },
        },
      }).then((rows) => rows.map(({ owner, ...r }) => ({ ...r, ownerName: owner?.name ?? null }))),
    );
  }
}

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (request: StorageRequestContext) => ({ ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null });

class Conflict extends Error {}

// Pedidos no backoffice (ADR-033). Registar: quem regista fica como responsável (ownerId) e a origem em utmSource.
// Eliminar: a linha sai da base; fica o AuditLog, sem o nome nem os contactos da pessoa.
export class PrismaLeadAdminStore implements LeadAdminStore {
  createManual(actor: Actor, draft: ManualLeadDraft, privacyVersion: string, request: StorageRequestContext): Promise<{ id: string }> {
    return withTenant(ctx(actor), async (tx) => {
      const lead = await tx.lead.create({
        data: {
          organizationId: actor.organizationId, name: draft.name, phone: draft.phone, email: draft.email, company: draft.company,
          message: draft.message, serviceInterest: draft.package ? `${draft.serviceLabel} · ${draft.package}` : draft.serviceLabel,
          utmSource: manualSource(draft.channel), ownerId: actor.userId,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action: "lead.create", entityType: "Lead", entityId: lead.id,
          after: { origin: "backoffice", channel: draft.channel, service: draft.serviceKey, consent: true, privacyVersion }, ...requestFields(request),
        },
      });
      return lead;
    });
  }

  find(actor: Actor, id: string): Promise<LeadFacts | null> {
    return withTenant(ctx(actor), async (tx) => {
      const l = await tx.lead.findFirst({
        where: { organizationId: actor.organizationId, id },
        select: { id: true, name: true, convertedClientId: true, _count: { select: { proposals: true, conversions: true } } },
      });
      return l ? { id: l.id, name: l.name, linked: l.convertedClientId !== null || l._count.proposals > 0 || l._count.conversions > 0 } : null;
    });
  }

  remove(actor: Actor, id: string, approval: DeletionApproval, request: StorageRequestContext): Promise<"ok" | "not_found" | "linked" | "conflict"> {
    type Result = "ok" | "not_found" | "linked" | "conflict";
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx): Promise<Result> => {
      const l = await tx.lead.findFirst({
        where: { organizationId: org, id },
        select: { status: true, utmSource: true, convertedClientId: true, _count: { select: { proposals: true, conversions: true } } },
      });
      if (!l) return "not_found";
      if (l.convertedClientId !== null || l._count.proposals > 0 || l._count.conversions > 0) return "linked";
      const authorization = await authorizeDeletion(tx, actor, "LEAD", id, approval, request);
      const { count } = await tx.lead.deleteMany({ where: { organizationId: org, id, convertedClientId: null } });
      if (count !== 1) throw new Conflict();
      await tx.auditLog.create({
        data: {
          organizationId: org, actorId: actor.userId, actorType: "USER", action: "lead.delete", entityType: "Lead", entityId: id, severity: "CRITICAL",
          before: { status: l.status, origin: l.utmSource?.startsWith("backoffice:") ? "backoffice" : "site" },
          after: { authorization, reason: approval.reason.reason }, ...requestFields(request),
        },
      });
      return "ok";
    }).catch((error: unknown): Result => {
      if (error instanceof Conflict || error instanceof DeletionNotAuthorized) return "conflict";
      throw error;
    });
  }
}
