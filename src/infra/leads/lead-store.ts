import "server-only";
import type { LeadReader, LeadRow } from "@/application/leads/list-leads";
import type { LeadDraft, LeadRequestMeta, PublicLeadStore } from "@/application/leads/submit-public-lead";
import type { Actor } from "@/domain/identity/authorization";
import { withTenant } from "@/infra/db/tenant";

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
          message: draft.message,
          serviceInterest: draft.package ? `${draft.serviceLabel} · ${draft.package}` : draft.serviceLabel,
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
          after: { origin: "site", service: draft.serviceKey, consent: true, privacyVersion: meta.privacyVersion },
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
          id: true, createdAt: true, name: true, phone: true, email: true, company: true, serviceInterest: true, message: true,
          status: true, utmSource: true, utmCampaign: true, referrer: true, landingPage: true,
        },
      }),
    );
  }
}
