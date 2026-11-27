import "server-only";
import type { PanelMemberRow, PanelRequestContext, PanelStore } from "@/application/panels/open-panel";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import { withTenant } from "@/infra/db/tenant";

// Painéis da equipa (ADR-034, Fase 3). Tudo com o contexto do actor (RLS) e o filtro da organização em cada
// consulta. O AuditLog da supervisão leva quem viu, quem foi visto e o painel; nada do conteúdo.

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const memberSelect = { role: true, isActive: true, user: { select: { id: true, name: true, deletedAt: true } } } as const;

type Row = { role: string; isActive: boolean; user: { id: string; name: string; deletedAt: Date | null } };
const toRow = (m: Row): PanelMemberRow => ({ userId: m.user.id, name: m.user.name, role: m.role as StaffRole, isActive: m.isActive && m.user.deletedAt === null });

export class PrismaPanelStore implements PanelStore {
  findMember(actor: Actor, userId: string): Promise<PanelMemberRow | null> {
    return withTenant(ctx(actor), async (tx) => {
      const m = await tx.membership.findFirst({
        where: { organizationId: actor.organizationId, userId, role: { not: "CLIENT" } },
        select: memberSelect,
      });
      return m ? toRow(m) : null;
    });
  }

  listActiveMembers(actor: Actor, role: StaffRole): Promise<PanelMemberRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.membership.findMany({
        where: { organizationId: actor.organizationId, role, isActive: true, user: { deletedAt: null } },
        select: memberSelect,
        orderBy: { user: { name: "asc" } },
        take: 100,
      });
      return rows.map(toRow);
    });
  }

  recordSupervision(actor: Actor, subject: PanelMemberRow, panel: string, since: Date, request: PanelRequestContext): Promise<boolean> {
    return withTenant(ctx(actor), async (tx) => {
      const recent = await tx.auditLog.findFirst({
        where: { organizationId: actor.organizationId, actorId: actor.userId, action: "panel.supervise", entityType: "User", entityId: subject.userId, at: { gte: since } },
        select: { id: true },
      });
      if (recent) return false;
      await tx.auditLog.create({
        data: {
          organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action: "panel.supervise",
          entityType: "User", entityId: subject.userId, severity: "NOTICE", after: { panel, subjectRole: subject.role },
          ip: request.ip?.slice(0, 64) ?? null, userAgent: request.userAgent?.slice(0, 512) ?? null,
        },
      });
      return true;
    });
  }
}

export function panelDeps() {
  return { panels: new PrismaPanelStore(), clock: { now: () => new Date() } };
}
