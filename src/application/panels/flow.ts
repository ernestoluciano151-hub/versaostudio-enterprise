// Fluxo automático entre painéis e Mapa de Fluxo (ADR-037, Fase 8).
//   - «Proposta ganha → Passar para Produção» (F1, F2): o Comercial passa um negócio ganho seu a projecto.
//   - Mudar a fase de um projecto à mão (F3): um passo, com `project:update` em toda a organização; ao chegar a
//     Entrega, o Gestor financeiro recebe «pronto a facturar» (F5).
//   - «Prontos a facturar» no painel financeiro (F5) e o Mapa de Fluxo (F6, sem valores).
// A passagem automática a Edição (F3) e o histórico (F4) faz-os a base (migração 015). As regras repetem-se na base.
import { z } from "zod";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import type { ProjectStatus } from "@/domain/panels/command";
import { PIPELINE_STAGES } from "@/domain/panels/command";
import { PROJECT_TYPES, type ProjectType, type StageCause, stageIndex, stageStep } from "@/domain/panels/flow";
import { luandaDay } from "@/domain/panels/work";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";
import { type BusinessResult, CONFLICT, FORBIDDEN, type FormInput, ID, NOT_FOUND, all, can, invalid, limited, noTags } from "./business-common";

// ── Portas ────────────────────────────────────────────────────────────────────────────────────

/** Um negócio ganho do Comercial, ainda sem projecto. */
export interface WonLead {
  readonly id: string;
  readonly name: string;
  readonly company: string | null;
  readonly closedAt: Date | null;
  /** O cliente já convertido, se houver. */
  readonly client: string | null;
  /** O pedido tem e-mail (senão, sem cliente, o formulário pede-o). */
  readonly hasEmail: boolean;
}

export interface LeadForProject {
  readonly id: string;
  readonly name: string;
  readonly company: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly status: string;
  readonly ownerId: string | null;
  readonly convertedClientId: string | null;
  readonly projectId: string | null;
}

export interface NewProjectFromLead {
  readonly lead: LeadForProject;
  readonly name: string;
  readonly type: ProjectType;
  readonly targetDate: Date | null;
  /** Só quando o negócio ainda não tem cliente: o e-mail do cliente (o do pedido ou o escrito no formulário). */
  readonly clientEmail: string | null;
  readonly year: number;
}

export type StartOutcome =
  | { readonly projectId: string; readonly code: string; readonly clientCreated: boolean; readonly notified: number }
  | "conflict"
  /** O e-mail é de um cliente eliminado: não se reaproveita nem se cria outro igual. */
  | "client_deleted";

export interface ProjectStageFacts {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly status: ProjectStatus;
}

export interface ReadyToInvoiceRow {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly client: string | null;
  /** Quando passou a Entrega (do histórico; antes da Fase 8, null). */
  readonly deliveredAt: Date | null;
}

export interface FlowTransition {
  readonly at: Date;
  readonly from: ProjectStatus | null;
  readonly to: ProjectStatus;
  readonly cause: StageCause;
  readonly actor: string | null;
}

export interface FlowProject {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly client: string | null;
  readonly status: ProjectStatus;
  readonly targetDate: Date | null;
  readonly transitions: readonly FlowTransition[];
}

export interface FlowCounts {
  /** Negócios ganhos ainda sem projecto. */
  readonly wonToProduce: number;
  readonly briefing: number;
  /** Projectos de Briefing a Revisão. */
  readonly activeProjects: number;
  readonly openShoots: number;
  readonly openEdits: number;
  readonly readyForContent: number;
  readonly readyToInvoice: number;
  readonly pendingApprovals: number;
}

export interface FlowFacts {
  readonly project: FlowProject | null;
  readonly projectOptions: readonly { id: string; label: string }[];
  readonly people: Readonly<Partial<Record<StaffRole, readonly string[]>>>;
  readonly counts: FlowCounts;
}

export interface FlowStore {
  wonWithoutProject(actor: Actor, ownerId: string, take: number): Promise<WonLead[]>;
  leadForProject(actor: Actor, leadId: string): Promise<LeadForProject | null>;
  startProduction(actor: Actor, p: NewProjectFromLead, request: StorageRequestContext): Promise<StartOutcome>;
  projectStageFacts(actor: Actor, projectId: string): Promise<ProjectStageFacts | null>;
  /** Muda a fase só se ainda é `project.status`; ao chegar a Entrega, avisa o financeiro. */
  moveStage(actor: Actor, project: ProjectStageFacts, to: ProjectStatus, request: StorageRequestContext): Promise<{ notified: number } | "conflict">;
  readyToInvoice(actor: Actor, take: number): Promise<ReadyToInvoiceRow[]>;
  /** O projecto escolhido (ou, sem escolha, o último a mudar de fase), as opções, as pessoas por papel e os números. */
  flow(actor: Actor, projectId: string | null): Promise<FlowFacts>;
}

export interface FlowDeps {
  readonly store: FlowStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

// ── «Proposta ganha → Passar para Produção» ───────────────────────────────────────────────────

/** Quem trabalha negócios e pode criar projectos (SALES, OWNER, ADMIN; rbac.md). */
const startsProduction = (actor: Actor) => can(actor, "lead:read") && can(actor, "lead:update") && all(actor, "project:create");

export async function loadWonToProduce(deps: FlowDeps, actor: Actor): Promise<WonLead[] | null> {
  if (!startsProduction(actor)) return null;
  return deps.store.wonWithoutProject(actor, actor.userId, 30);
}

export const startProductionSchema = z.object({
  name: z.string().trim().min(3, "Dê um nome ao projecto (pelo menos 3 caracteres).").max(120, "Até 120 caracteres.").refine(noTags, "Sem os sinais < e >."),
  type: z.enum(PROJECT_TYPES, { error: "Escolha o tipo de projecto." }),
  target: z.string().trim().refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida."),
  email: z.string().trim().max(254, "E-mail demasiado longo.").refine((v) => v === "" || z.email().safeParse(v).success, "E-mail inválido."),
});

/** «2026-11-30» → o fim desse dia em Luanda (23:59); vazio → null; mal escrita → undefined. */
function endOfLuandaDay(value: string): Date | null | undefined {
  if (!value) return null;
  const d = new Date(`${value}T22:59:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? undefined : d;
}

export async function startProduction(
  deps: FlowDeps, actor: Actor, leadId: string, raw: FormInput<typeof startProductionSchema>, request: StorageRequestContext,
): Promise<BusinessResult<{ projectId: string; code: string; clientCreated: boolean }>> {
  if (!startsProduction(actor)) return FORBIDDEN;
  if (!ID.test(leadId)) return NOT_FOUND;
  const parsed = startProductionSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const now = deps.clock.now();
  const targetDate = endOfLuandaDay(parsed.data.target);
  if (targetDate === undefined) return invalid("Data inválida.");
  if (targetDate && targetDate < luandaDay(now).start) return invalid("O prazo não pode ser no passado.");
  const blocked = await limited(deps.limiter, actor, "flow", "write");
  if (blocked) return blocked;
  const lead = await deps.store.leadForProject(actor, leadId);
  // No painel pessoal só se passa à produção um negócio seu.
  if (!lead || lead.ownerId !== actor.userId) return NOT_FOUND;
  if (lead.status !== "WON" || lead.projectId !== null) return CONFLICT;
  let clientEmail: string | null = null;
  if (!lead.convertedClientId) {
    clientEmail = (lead.email ?? (parsed.data.email || null))?.toLowerCase() ?? null;
    if (!clientEmail) return invalid("O pedido não tem e-mail: indique o e-mail do cliente.");
    if (!all(actor, "client:create")) return FORBIDDEN;
  }
  const r = await deps.store.startProduction(actor, {
    lead, name: parsed.data.name, type: parsed.data.type, targetDate, clientEmail, year: Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Luanda", year: "numeric" }).format(now)),
  }, request);
  if (r === "conflict") return CONFLICT;
  if (r === "client_deleted") return invalid("Esse e-mail é de um cliente eliminado. Use outro e-mail.");
  return { ok: true, projectId: r.projectId, code: r.code, clientCreated: r.clientCreated };
}

// ── Fase do projecto, à mão ───────────────────────────────────────────────────────────────────

/** Quem muda as fases: `project:update` em toda a organização (OWNER, ADMIN, PRODUCER). */
export const movesStages = (actor: Actor) => all(actor, "project:update") && can(actor, "production:read");

export async function moveProjectStage(
  deps: FlowDeps, actor: Actor, projectId: string, rawDirection: string, request: StorageRequestContext,
): Promise<BusinessResult<{ to: ProjectStatus; notified: number }>> {
  if (!movesStages(actor)) return FORBIDDEN;
  if (rawDirection !== "next" && rawDirection !== "back") return invalid("Escolha avançar ou voltar.");
  if (!ID.test(projectId)) return NOT_FOUND;
  const blocked = await limited(deps.limiter, actor, "flow", "write");
  if (blocked) return blocked;
  const project = await deps.store.projectStageFacts(actor, projectId);
  if (!project) return NOT_FOUND;
  const to = stageStep(project.status, rawDirection);
  if (!to) return CONFLICT;
  const r = await deps.store.moveStage(actor, project, to, request);
  return r === "conflict" ? CONFLICT : { ok: true, to, notified: r.notified };
}

// ── Prontos a facturar ────────────────────────────────────────────────────────────────────────

/** Quem lê facturas de toda a organização (OWNER, FINANCE_MANAGER). */
export async function loadReadyToInvoice(deps: FlowDeps, actor: Actor): Promise<ReadyToInvoiceRow[] | null> {
  if (!all(actor, "invoice:read")) return null;
  return deps.store.readyToInvoice(actor, 30);
}

// ── Mapa de Fluxo ─────────────────────────────────────────────────────────────────────────────

export type StageState = "done" | "current" | "next";

export interface FlowStageView {
  readonly status: ProjectStatus;
  readonly label: string;
  readonly state: StageState;
  /** A última entrada nesta fase (do histórico). */
  readonly enteredAt: Date | null;
  readonly by: string | null;
}

export interface FlowMap extends Omit<FlowFacts, "project"> {
  readonly project: (FlowProject & { readonly stages: readonly FlowStageView[]; readonly outsidePipeline: boolean }) | null;
}

/** As seis fases de um projecto: feitas, a actual e as que faltam, com quem e quando entrou em cada uma. */
export function flowStages(project: Pick<FlowProject, "status" | "transitions">): FlowStageView[] {
  const current = stageIndex(project.status);
  return PIPELINE_STAGES.map((s, i) => {
    const last = [...project.transitions].reverse().find((t) => t.to === s.status) ?? null;
    const state: StageState = current === null ? "next" : i < current ? "done" : i === current ? "current" : "next";
    return { status: s.status, label: s.label, state, enteredAt: state === "next" ? null : last?.at ?? null, by: state === "next" ? null : last?.actor ?? null };
  });
}

/** Só quem supervisiona (OWNER, ADMIN). Sem valores, para ninguém. */
export async function loadFlowMap(deps: FlowDeps, actor: Actor, rawProjectId: string | undefined): Promise<FlowMap | null> {
  if (!all(actor, "panel:supervise")) return null;
  const projectId = rawProjectId && ID.test(rawProjectId) ? rawProjectId : null;
  const facts = await deps.store.flow(actor, projectId);
  return {
    ...facts,
    project: facts.project
      ? { ...facts.project, stages: flowStages(facts.project), outsidePipeline: stageIndex(facts.project.status) === null }
      : null,
  };
}
