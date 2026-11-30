// Abrir um painel da equipa (ADR-034, Fase 3). A decisão é do domínio (decidePanelAccess); aqui só se lê o
// membro pedido (na organização do actor, com RLS) e se regista a supervisão no AuditLog: uma entrada por quem
// vê e por quem é visto em cada meia hora, para a actualização automática da Fase 9 não encher o registo.
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import { MEMBER_ID, decidePanelAccess, legacyPanelPath, type PanelAccess } from "@/domain/panels/access";

export interface PanelMemberRow {
  readonly userId: string;
  readonly name: string;
  readonly role: StaffRole;
  readonly isActive: boolean;
}

export interface PanelRequestContext {
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export interface PanelStore {
  /** O membro da equipa (não cliente) desta organização, ou null. */
  findMember(actor: Actor, userId: string): Promise<PanelMemberRow | null>;
  /** Membros activos com este papel, por nome. */
  listActiveMembers(actor: Actor, role: StaffRole): Promise<PanelMemberRow[]>;
  /**
   * AuditLog `panel.supervise`, a menos que já exista um deste actor sobre este membro desde `since`.
   * Devolve se escreveu.
   */
  recordSupervision(actor: Actor, subject: PanelMemberRow, panel: string, since: Date, request: PanelRequestContext): Promise<boolean>;
}

export interface PanelDeps {
  readonly panels: PanelStore;
  readonly clock: { now(): Date };
}

export const SUPERVISION_AUDIT_WINDOW_MS = 30 * 60_000;

export type PanelView =
  | { readonly kind: "own"; readonly role: StaffRole; readonly showFinance: boolean }
  | { readonly kind: "supervise"; readonly role: StaffRole; readonly subject: PanelMemberRow; readonly showFinance: boolean }
  | { readonly kind: "choose"; readonly role: StaffRole; readonly members: readonly PanelMemberRow[] }
  | Extract<PanelAccess, { kind: "redirect" | "forbidden" | "not_found" }>;

/**
 * @param memberParam o `?membro=` do endereço (undefined quando não vem).
 */
export async function openPanel(deps: PanelDeps, actor: Actor, slug: string, memberParam: string | undefined, request: PanelRequestContext): Promise<PanelView> {
  // Endereço antigo (ADR-040): redirecciona sem ler o membro.
  const legacy = legacyPanelPath(slug, memberParam);
  if (legacy) return { kind: "redirect", to: legacy };
  let member: PanelMemberRow | null | undefined;
  if (memberParam !== undefined) member = MEMBER_ID.test(memberParam) ? await deps.panels.findMember(actor, memberParam) : null;

  const access = decidePanelAccess(actor, slug, member);
  switch (access.kind) {
    case "own":
      return access;
    case "choose":
      return { kind: "choose", role: access.role, members: await deps.panels.listActiveMembers(actor, access.role) };
    case "supervise": {
      const subject = member!;
      const since = new Date(deps.clock.now().getTime() - SUPERVISION_AUDIT_WINDOW_MS);
      await deps.panels.recordSupervision(actor, subject, slug, since, request);
      return { kind: "supervise", role: access.role, subject, showFinance: access.showFinance };
    }
    default:
      return access;
  }
}
