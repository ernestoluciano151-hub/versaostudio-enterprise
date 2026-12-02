// Fluxo automático entre painéis e Mapa de Fluxo (ADR-037, Fase 8). Puro: sem base nem relógio. As mesmas regras
// estão na base (migração 015: project_guard, project_stage_rank); aqui servem para mostrar só o que é possível e
// para os casos de uso recusarem cedo.
import type { StaffRole } from "@/domain/identity/permissions";
import { PIPELINE_STAGES, type ProjectStatus } from "./command";

export type PipelineStatus = (typeof PIPELINE_STAGES)[number]["status"];

const RANK = new Map<string, number>(PIPELINE_STAGES.map((s, i) => [s.status, i]));

export function isPipelineStatus(status: string): status is PipelineStatus {
  return RANK.has(status);
}

/** Posição nas seis fases (0 = Briefing … 5 = Entrega); fora do pipeline, null. */
export function stageIndex(status: string): number | null {
  return RANK.get(status) ?? null;
}

/** A fase seguinte ou a anterior, um passo de cada vez (como a base exige). Fora do pipeline, ou nas pontas, null. */
export function stageStep(status: string, direction: "next" | "back"): PipelineStatus | null {
  const i = stageIndex(status);
  if (i === null) return null;
  return PIPELINE_STAGES[direction === "next" ? i + 1 : i - 1]?.status ?? null;
}

/** Nome de cada estado do projecto no ecrã (as seis fases com os nomes do prompt; os outros com os seus). */
export const PROJECT_STATUS_LABEL: Readonly<Record<ProjectStatus, string>> = {
  BRIEFING: "Briefing", PRE_PRODUCTION: "Pré-produção", PRODUCTION: "Captação", POST_PRODUCTION: "Edição", CLIENT_REVIEW: "Revisão",
  DELIVERED: "Entrega", LIVE: "No ar", MAINTENANCE: "Manutenção", CLOSED: "Fechado", CANCELLED: "Cancelado",
};

export const STAGE_CAUSES = ["CREATED", "LEAD_WON", "MANUAL", "EDIT_SENT"] as const;
export type StageCause = (typeof STAGE_CAUSES)[number];
export const STAGE_CAUSE_LABEL: Readonly<Record<StageCause, string>> = {
  CREATED: "Criado",
  LEAD_WON: "Negócio ganho passado à produção",
  MANUAL: "Mudança de fase",
  EDIT_SENT: "Automático: sessão enviada para edição",
};

// ── Tipos de projecto ─────────────────────────────────────────────────────────────────────────

export const PROJECT_TYPES = [
  "AUDIOVISUAL_PRODUCTION", "PHOTOGRAPHY", "PODCAST", "MARKETING_CAMPAIGN", "BRANDING", "WEBSITE", "LANDING_PAGE", "ECOMMERCE",
  "SAAS_APPLICATION", "MOBILE_APP", "INTEGRATION", "MAINTENANCE",
] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];
export const PROJECT_TYPE_LABEL: Readonly<Record<ProjectType, string>> = {
  AUDIOVISUAL_PRODUCTION: "Produção audiovisual", PHOTOGRAPHY: "Fotografia", PODCAST: "Podcast", MARKETING_CAMPAIGN: "Campanha de marketing",
  BRANDING: "Branding", WEBSITE: "Website", LANDING_PAGE: "Landing page", ECOMMERCE: "Loja online", SAAS_APPLICATION: "Aplicação SaaS",
  MOBILE_APP: "Aplicação móvel", INTEGRATION: "Integração", MAINTENANCE: "Manutenção",
};

// ── Código do projecto ────────────────────────────────────────────────────────────────────────

const STOP_WORDS = new Set(["DE", "DA", "DO", "DAS", "DOS", "E", "LDA", "SA", "SARL", "LIMITADA"]);

/**
 * Base do código a partir do nome do cliente: as iniciais (2 ou mais palavras com significado, até 5) ou as 5
 * primeiras letras de uma só palavra; só A–Z e 0–9, sem acentos. Sem nada aproveitável, «PRJ».
 */
export function projectCodeBase(clientName: string): string {
  const words = clientName
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w));
  if (words.length === 0) return "PRJ";
  const base = words.length >= 2 ? words.map((w) => w[0]).join("").slice(0, 5) : words[0]!.slice(0, 5);
  return base.length >= 2 ? base : `${base}PRJ`.slice(0, 5);
}

/** O código seguinte para esta base e ano: `BASE-AAAA-n`, com n = o maior já usado + 1. */
export function nextProjectCode(base: string, year: number, existing: readonly string[]): string {
  const prefix = `${base}-${year}-`;
  let max = 0;
  for (const code of existing) {
    if (!code.startsWith(prefix)) continue;
    const n = Number(code.slice(prefix.length));
    if (Number.isSafeInteger(n) && n > max) max = n;
  }
  return `${prefix}${max + 1}`;
}

// ── Mapa de Fluxo ─────────────────────────────────────────────────────────────────────────────

export type FlowRole = "SALES" | "PRODUCER" | "CAPTURE" | "EDITOR" | "CONTENT_MANAGER" | "FINANCE_MANAGER";

export interface FlowStep {
  readonly key: FlowRole;
  readonly number: string;
  readonly title: string;
  /** O que recebe. */
  readonly input: string;
  /** O que faz. */
  readonly action: string;
  /** O que entrega e a quem; o que é automático diz-o. */
  readonly handoff: string;
  readonly automatic: boolean;
}

/** Os cinco passos do prompt (ADR-037 §1), com a captação como passo próprio do diagrama. Textos fixos, sem dados. */
export const FLOW_STEPS: readonly FlowStep[] = [
  {
    key: "SALES", number: "01", title: "Comercial", automatic: true,
    input: "Pedidos, contactos e propostas.",
    action: "Trabalha o negócio até Ganho e passa-o à produção.",
    handoff: "Ganho → projecto em Briefing; o Produtor e o Titular são avisados.",
  },
  {
    key: "PRODUCER", number: "02", title: "Produção", automatic: false,
    input: "O projecto novo, em Briefing.",
    action: "Folha de produção, equipa, equipamento e tarefas; muda as fases à mão.",
    handoff: "Sessões e tarefas → quem está na equipa da sessão é avisado.",
  },
  {
    key: "CAPTURE", number: "03", title: "Captação", automatic: true,
    input: "As sessões e as tarefas atribuídas.",
    action: "Capta, selecciona e faz o backup no armazenamento.",
    handoff: "Enviar para edição → o projecto passa a Edição; quem edita é avisado.",
  },
  {
    key: "EDITOR", number: "04", title: "Pós-produção", automatic: false,
    input: "O material da sessão, na fila de edição.",
    action: "Versões, comentários por timecode, revisão interna e do cliente.",
    handoff: "Versão aprovada enviada → a Fotografia e conteúdo recebe a peça pronta a agendar.",
  },
  {
    key: "CONTENT_MANAGER", number: "05", title: "Conteúdo", automatic: false,
    input: "As peças aprovadas.",
    action: "Agenda, publica e regista as métricas.",
    handoff: "Publicação nas redes; relatório mensal ao Titular.",
  },
  {
    key: "FINANCE_MANAGER", number: "06", title: "Financeiro", automatic: true,
    input: "Os projectos em Entrega.",
    action: "Factura, recebe e acompanha a rentabilidade.",
    handoff: "Entrega → «pronto a facturar» (VN INVOICE por ligar).",
  },
];

/**
 * O papel do painel que «Abrir painel» abre em cada passo (ADR-040 D5): o comercial é o financeiro; a captação abre
 * o da produção e vídeo e o da fotografia e conteúdo; a pós-produção é da produção e vídeo.
 */
export const FLOW_STEP_PANELS: Readonly<Record<FlowRole, readonly StaffRole[]>> = {
  SALES: ["FINANCE_MANAGER"],
  PRODUCER: ["PRODUCER"],
  CAPTURE: ["PRODUCER", "CONTENT_MANAGER"],
  EDITOR: ["PRODUCER"],
  CONTENT_MANAGER: ["CONTENT_MANAGER"],
  FINANCE_MANAGER: ["FINANCE_MANAGER"],
};
