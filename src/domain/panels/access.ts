// Painéis da equipa (ADR-034, D1 e Fase 3; ADR-040: cinco papéis): um painel por papel em /admin/painel/<papel>. Cada membro abre o
// seu; quem tem panel:supervise (OWNER, ADMIN) abre o de outro membro em supervisão, só de leitura. Os valores
// financeiros dependem sempre de quem vê, nunca de quem é visto: o ADMIN em supervisão não os vê (D2). O painel do
// titular fica fora da supervisão: é ele quem supervisiona todos (ADR-039).
// Puro: a página e o caso de uso só executam a decisão.
import { scopeOf, type Actor } from "@/domain/identity/authorization";
import { STAFF_ROLES, type StaffRole } from "@/domain/identity/permissions";

export const PANEL_SLUG = {
  OWNER: "titular",
  ADMIN: "admin",
  FINANCE_MANAGER: "financeiro",
  PRODUCER: "produtor",
  CONTENT_MANAGER: "conteudo",
} as const satisfies Record<StaffRole, string>;

/** Endereços dos painéis dos papéis retirados (ADR-040 D4): redireccionam para o painel do papel unificado. */
export const RETIRED_PANEL_SLUG: Readonly<Record<string, StaffRole>> = {
  fotografo: "CONTENT_MANAGER",
  colaborador: "CONTENT_MANAGER",
  videografo: "PRODUCER",
  editor: "PRODUCER",
  comercial: "FINANCE_MANAGER",
};

export type PanelSlug = (typeof PANEL_SLUG)[StaffRole];

/** Nome do painel na página e nos títulos. */
export const PANEL_TITLE: Record<StaffRole, string> = {
  OWNER: "Centro de Comando",
  ADMIN: "Painel do Administrador",
  FINANCE_MANAGER: "Painel financeiro e comercial",
  PRODUCER: "Painel de produção e vídeo",
  CONTENT_MANAGER: "Painel de fotografia e conteúdo",
};

const ROLE_BY_SLUG = new Map<string, StaffRole>(Object.entries(PANEL_SLUG).map(([role, slug]) => [slug, role as StaffRole]));

export function roleOfPanel(slug: string): StaffRole | null {
  return ROLE_BY_SLUG.get(slug) ?? null;
}

export const PANEL_BASE = "/admin/painel";

/** Mapa de Fluxo (ADR-034 D1, ADR-037 F6): Titular e Administrador. Fica fora dos papéis: «fluxo» não é um painel de papel. */
export const FLOW_PATH = `${PANEL_BASE}/fluxo`;

export function panelPath(role: StaffRole, memberUserId?: string): string {
  const path = `${PANEL_BASE}/${PANEL_SLUG[role]}`;
  return memberUserId ? `${path}?membro=${encodeURIComponent(memberUserId)}` : path;
}

/** O painel do titular não é supervisionado por ninguém (ADR-039): só ele o abre. */
export function isSupervisable(role: string): boolean {
  return role !== "OWNER";
}

/** Identificadores de utilizador (cuid ou uuid). Outro formato nem chega à base. */
export const MEMBER_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * ADR-040: endereço de um painel retirado (`fotografo`, `colaborador`, `videografo`, `editor`, `comercial`) no
 * painel do papel unificado, com o `?membro=` tal como veio no pedido. Decide-se antes de ler o membro, por isso
 * o destino é igual exista ele ou não. `null` se o endereço não é de um painel retirado.
 */
export function legacyPanelPath(slug: string, memberParam: string | undefined): string | null {
  const unified = Object.hasOwn(RETIRED_PANEL_SLUG, slug) ? RETIRED_PANEL_SLUG[slug] : undefined;
  return unified ? panelPath(unified, memberParam) : null;
}

export interface PanelMember {
  readonly userId: string;
  readonly role: StaffRole;
  readonly isActive: boolean;
}

export type PanelAccess =
  /** O próprio painel. */
  | { readonly kind: "own"; readonly role: StaffRole; readonly showFinance: boolean }
  /** O painel de outro membro, só de leitura. */
  | { readonly kind: "supervise"; readonly role: StaffRole; readonly subjectUserId: string; readonly showFinance: boolean }
  /** Supervisor num painel de papel sem membro escolhido: escolhe quem quer ver. */
  | { readonly kind: "choose"; readonly role: StaffRole }
  | { readonly kind: "redirect"; readonly to: string }
  | { readonly kind: "forbidden" }
  | { readonly kind: "not_found" };

/**
 * @param member `undefined` quando o endereço não pede um membro; `null` quando pede um que não existe
 *   nesta organização (ou com um identificador inválido).
 */
export function decidePanelAccess(
  viewer: Pick<Actor, "userId" | "role" | "grants">,
  slug: string,
  member: PanelMember | null | undefined,
): PanelAccess {
  const role = roleOfPanel(slug);
  if (!role) {
    // Endereço antigo (ADR-040): vai para o painel do papel unificado. O membro pedido segue tal como veio
    // (legacyPanelPath), nunca o encontrado: o destino não pode revelar quem existe.
    const legacy = legacyPanelPath(slug, undefined);
    return legacy ? { kind: "redirect", to: legacy } : { kind: "not_found" };
  }
  if (!(STAFF_ROLES as readonly string[]).includes(viewer.role)) return { kind: "forbidden" };
  const viewerRole = viewer.role as StaffRole;
  const supervisor = scopeOf(viewer, "panel:supervise") !== null;
  // Valores: «all» vê tudo; «own» (por concessão) vê os seus, por isso só no próprio painel.
  const finance = scopeOf(viewer, "finance:amounts");

  if (member === undefined) {
    if (role === viewerRole) return { kind: "own", role, showFinance: finance !== null };
    return supervisor && isSupervisable(role) ? { kind: "choose", role } : { kind: "forbidden" };
  }
  // Sem supervisão, pedir um membro é sempre 403, exista ele ou não (não revela quem existe).
  if (member?.userId === viewer.userId) return { kind: "redirect", to: panelPath(viewerRole) };
  if (!supervisor) return { kind: "forbidden" };
  if (!member || !member.isActive) return { kind: "not_found" };
  if (!isSupervisable(member.role)) return { kind: "forbidden" };
  if (member.role !== role) return { kind: "redirect", to: panelPath(member.role, member.userId) };
  return { kind: "supervise", role, subjectUserId: member.userId, showFinance: finance === "all" };
}
