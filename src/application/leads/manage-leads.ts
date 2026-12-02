// Pedidos de orçamento no backoffice (ADR-033): registar quem chega por outro caminho (D1) e eliminar com
// autorização prévia (D2 a D4). Cada caso de uso autoriza com a matriz (lead:create, lead:delete) e passa pelo
// limite por utilizador; a base volta a impor a organização (RLS) e quem elimina (trigger Lead_delete_guard).
import { z } from "zod";
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import { LEAD_LIMITS, PRIVACY_VERSION, BACKOFFICE_SERVICE_KEYS, isPhone, serviceLabel } from "@/domain/content/quote";
import { MANUAL_LEAD_CHANNEL_KEYS, type ManualLeadChannel } from "@/domain/leads/manual-lead";
import { type RawDeletionReason, nameConfirmed } from "@/domain/governance/deletion";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";
import {
  type DeletionApproval, type DeletionRequestStore, deletionMode, readReason, requestDeletion,
} from "@/application/governance/deletions";

export interface ManualLeadDraft {
  readonly name: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly company: string | null;
  readonly serviceKey: string;
  readonly serviceLabel: string;
  readonly package: string | null;
  readonly message: string | null;
  readonly channel: ManualLeadChannel;
}

export interface LeadFacts {
  readonly id: string;
  readonly name: string;
  /** Proposta, conversão ou cliente associado: os dados seguem a conservação da facturação (D4). */
  readonly linked: boolean;
}

export interface LeadAdminStore {
  /** Lead e AuditLog («lead.create», USER, sem dados pessoais) na mesma transacção. */
  createManual(actor: Actor, draft: ManualLeadDraft, privacyVersion: string, request: StorageRequestContext): Promise<{ id: string }>;
  find(actor: Actor, id: string): Promise<LeadFacts | null>;
  /** Apaga a linha, com a autorização registada antes na mesma transacção. */
  remove(actor: Actor, id: string, approval: DeletionApproval, request: StorageRequestContext): Promise<"ok" | "not_found" | "linked" | "conflict">;
}

export interface LeadAdminDeps {
  readonly store: LeadAdminStore;
  readonly deletions: DeletionRequestStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

export const LEAD_ADMIN_RATE_LIMIT = { max: 30, windowSeconds: 60 } as const;

export type LeadAdminFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "invalid"; readonly fieldErrors: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "linked" }
  | { readonly ok: false; readonly code: "confirmation_mismatch" }
  | { readonly ok: false; readonly code: "invalid_reason"; readonly message: string }
  | { readonly ok: false; readonly code: "already_requested" }
  | { readonly ok: false; readonly code: "conflict" }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number };

export type LeadAdminResult<T = object> = ({ readonly ok: true } & T) | LeadAdminFailure;

async function limited(deps: LeadAdminDeps, actor: Actor): Promise<LeadAdminFailure | null> {
  const hit = await deps.limiter.hit(`leads:admin:${actor.userId}`, LEAD_ADMIN_RATE_LIMIT.max, LEAD_ADMIN_RATE_LIMIT.windowSeconds);
  return hit.allowed ? null : { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };
}

// ── Registar (D1) ───────────────────────────────────────────────────────────────────────────────

const noTags = (v: string) => !/[<>]/.test(v);
const optional = (max: number) => z.string().trim().max(max, `Até ${max} caracteres.`).optional().transform((v) => (v ? v : null));

export const manualLeadSchema = z.object({
  name: z.string().trim().max(LEAD_LIMITS.name, `Até ${LEAD_LIMITS.name} caracteres.`).min(2, "Escreva o nome da pessoa.").refine(noTags, "Sem os sinais < e >."),
  phone: optional(LEAD_LIMITS.phone).refine((v) => v === null || isPhone(v), "Escreva um telefone com indicativo, por exemplo +244 923 000 000."),
  email: optional(LEAD_LIMITS.email).transform((v) => (v ? v.toLowerCase() : null))
    .refine((v) => v === null || z.email().safeParse(v).success, "Este e-mail não parece certo."),
  company: optional(LEAD_LIMITS.company).refine((v) => v === null || noTags(v), "Sem os sinais < e >."),
  service: z.enum(BACKOFFICE_SERVICE_KEYS, { error: "Escolha um serviço." }),
  package: optional(LEAD_LIMITS.package).refine((v) => v === null || noTags(v), "Sem os sinais < e >."),
  message: optional(LEAD_LIMITS.message).refine((v) => v === null || noTags(v), "Sem os sinais < e >."),
  channel: z.enum(MANUAL_LEAD_CHANNEL_KEYS, { error: "Diga como a pessoa chegou até nós." }),
  informed: z.literal("sim", { error: "Confirme que a pessoa foi informada de como tratamos os dados." }),
}).refine((v) => v.phone !== null || v.email !== null, { path: ["phone"], message: "Escreva o telefone ou o e-mail (pelo menos um)." });

export type RawManualLead = Record<string, string | undefined>;

export async function createManualLead(deps: LeadAdminDeps, actor: Actor, raw: RawManualLead, request: StorageRequestContext): Promise<LeadAdminResult<{ id: string }>> {
  if (!scopeOf(actor, "lead:create")) return { ok: false, code: "forbidden" };
  const limit = await limited(deps, actor);
  if (limit) return limit;
  const parsed = manualLeadSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
    return { ok: false, code: "invalid", fieldErrors };
  }
  const v = parsed.data;
  const { id } = await deps.store.createManual(actor, {
    name: v.name, phone: v.phone, email: v.email, company: v.company, serviceKey: v.service, serviceLabel: serviceLabel(v.service) ?? v.service,
    package: v.package, message: v.message, channel: v.channel,
  }, PRIVACY_VERSION, request);
  return { ok: true, id };
}

// ── Eliminar (D2 a D4) ──────────────────────────────────────────────────────────────────────────

/**
 * Eliminar um pedido (lead:delete), com o nome da pessoa escrito e o motivo. O OWNER apaga já; os outros criam
 * um pedido de eliminação que o OWNER aprova. Um lead com proposta ou cliente associado não se apaga.
 */
export async function deleteLead(
  deps: LeadAdminDeps, actor: Actor, id: string, typedName: string, rawReason: RawDeletionReason, request: StorageRequestContext,
): Promise<LeadAdminResult<{ requested: boolean }>> {
  const mode = deletionMode(actor, "LEAD");
  if (!mode) return { ok: false, code: "forbidden" };
  const limit = await limited(deps, actor);
  if (limit) return limit;
  const lead = await deps.store.find(actor, id);
  if (!lead) return { ok: false, code: "not_found" };
  if (!nameConfirmed(lead.name, typedName)) return { ok: false, code: "confirmation_mismatch" };
  if (lead.linked) return { ok: false, code: "linked" };
  const reason = readReason(rawReason, deps.clock.now());
  if (!reason.ok) return reason;
  if (mode === "request") {
    const r = await requestDeletion(deps, actor, "LEAD", id, reason.value, request);
    if (r.ok) return { ok: true, requested: true };
    if (r.code === "duplicate") return { ok: false, code: "already_requested" };
    if (r.code === "rate_limited") return { ok: false, code: "rate_limited", retryAfterSeconds: r.retryAfterSeconds ?? 60 };
    return { ok: false, code: "not_found" };
  }
  const r = await runLeadDelete(deps, actor, id, { kind: "direct", reason: reason.value }, request);
  return r.ok ? { ok: true, requested: false } : r;
}

/** A eliminação já autorizada (directa ou aprovação de um pedido). */
export async function runLeadDelete(deps: LeadAdminDeps, actor: Actor, id: string, approval: DeletionApproval, request: StorageRequestContext): Promise<LeadAdminResult> {
  if (!scopeOf(actor, "lead:delete")) return { ok: false, code: "forbidden" };
  const r = await deps.store.remove(actor, id, approval, request);
  return r === "ok" ? { ok: true } : { ok: false, code: r };
}
