// Fases de um projecto como o cliente as vê (ADR-042 Fase 4): Briefing → Proposta → Produção → Edição →
// Revisão → Entrega. O estado interno do projecto (ProjectStatus) tem mais valores; aqui decide-se a que fase
// do cliente cada um corresponde, a percentagem e o que conta como «activo». Funções puras.

export const PROJECT_STATUSES = [
  "BRIEFING", "PRE_PRODUCTION", "PRODUCTION", "POST_PRODUCTION", "CLIENT_REVIEW",
  "DELIVERED", "LIVE", "MAINTENANCE", "CLOSED", "CANCELLED",
] as const;
export type ProjectStatusValue = (typeof PROJECT_STATUSES)[number];

export type PortalPhaseKey = "briefing" | "proposta" | "producao" | "edicao" | "revisao" | "entrega";

export const PORTAL_PHASES: readonly { readonly key: PortalPhaseKey; readonly label: string }[] = [
  { key: "briefing", label: "Briefing" },
  { key: "proposta", label: "Proposta" },
  { key: "producao", label: "Produção" },
  { key: "edicao", label: "Edição" },
  { key: "revisao", label: "Revisão" },
  { key: "entrega", label: "Entrega" },
];

// A pré-produção (planeamento, orçamento, guião) é a fase «Proposta» do cliente. Um site no ar ou em
// manutenção já foi entregue. Um projecto cancelado não aparece no portal.
const PHASE_OF: Readonly<Record<ProjectStatusValue, PortalPhaseKey | null>> = {
  BRIEFING: "briefing",
  PRE_PRODUCTION: "proposta",
  PRODUCTION: "producao",
  POST_PRODUCTION: "edicao",
  CLIENT_REVIEW: "revisao",
  DELIVERED: "entrega",
  LIVE: "entrega",
  MAINTENANCE: "entrega",
  CLOSED: "entrega",
  CANCELLED: null,
};

/** A fase do cliente, ou `null` para um projecto que o cliente não vê (cancelado). */
export function portalPhaseOf(status: ProjectStatusValue): PortalPhaseKey | null {
  return PHASE_OF[status];
}

export function phaseIndex(phase: PortalPhaseKey): number {
  return PORTAL_PHASES.findIndex((p) => p.key === phase);
}

export function phaseLabel(phase: PortalPhaseKey): string {
  return PORTAL_PHASES[phaseIndex(phase)]!.label;
}

/** O cliente vê todos os projectos menos os cancelados. */
export function isVisibleToClient(status: ProjectStatusValue): boolean {
  return PHASE_OF[status] !== null;
}

/** Activo = ainda não entregue (do briefing à revisão). */
export function isActiveProject(status: ProjectStatusValue): boolean {
  const phase = PHASE_OF[status];
  return phase !== null && phase !== "entrega";
}

/**
 * Percentagem (0–100). Entregue → 100. Com etapas definidas pela equipa, a proporção das concluídas, sem chegar
 * a 100 antes da entrega. Sem etapas, a posição da fase (Briefing 0, Proposta 20 … Revisão 80).
 */
export function projectProgress(status: ProjectStatusValue, milestones: { readonly total: number; readonly done: number }): number {
  const phase = PHASE_OF[status];
  if (phase === null) return 0;
  if (phase === "entrega") return 100;
  const total = Math.max(0, Math.trunc(milestones.total));
  const done = Math.min(total, Math.max(0, Math.trunc(milestones.done)));
  if (total > 0) return Math.min(95, Math.round((done / total) * 100));
  return Math.round((phaseIndex(phase) / (PORTAL_PHASES.length - 1)) * 100);
}

export type ProjectTypeValue =
  | "AUDIOVISUAL_PRODUCTION" | "PHOTOGRAPHY" | "PODCAST" | "MARKETING_CAMPAIGN" | "BRANDING" | "WEBSITE"
  | "LANDING_PAGE" | "ECOMMERCE" | "SAAS_APPLICATION" | "MOBILE_APP" | "INTEGRATION" | "MAINTENANCE";

/** Tipo de projecto em linguagem de cliente. */
export const PROJECT_TYPE_LABELS: Readonly<Record<ProjectTypeValue, string>> = {
  AUDIOVISUAL_PRODUCTION: "Produção audiovisual",
  PHOTOGRAPHY: "Fotografia",
  PODCAST: "Podcast",
  MARKETING_CAMPAIGN: "Marketing digital",
  BRANDING: "Identidade de marca",
  WEBSITE: "Website",
  LANDING_PAGE: "Página de campanha",
  ECOMMERCE: "Loja online",
  SAAS_APPLICATION: "Aplicação web",
  MOBILE_APP: "Aplicação móvel",
  INTEGRATION: "Ligação entre plataformas",
  MAINTENANCE: "Acompanhamento",
};
