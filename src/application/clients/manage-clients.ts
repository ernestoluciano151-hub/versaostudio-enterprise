// Clientes no backoffice e convites para a Área do Cliente (docs/roadmap/convites-clientes-proposta.md, ADR-041).
// Ver a lista e a ficha: client:read com âmbito total. Criar: client:create. Convidar e revogar: client:update com
// âmbito total (D2 com os papéis unificados do ADR-040: Titular, Administrador, Financeiro e comercial). Quem autoriza é o caso de uso; a base
// volta a impor a organização (RLS) e as regras do convite (migrações 021 e 019).
import { z } from "zod";
import { createClientInvitation } from "@/application/client-auth/invitation";
import type { ClientAuthDeps } from "@/application/client-auth/ports";
import type { RequestContext } from "@/application/identity/ports";
import type { RateLimiter } from "@/application/storage/ports";
import {
  CLIENT_LIMITS, CLIENT_LIST_LIMIT, CLIENT_TYPE_KEYS, type ClientTypeKey, type InvitationView, activationLink, activationLinkWithCode, inviteMessage,
} from "@/domain/clients/clients";
import { isPhone, isTaxId, normalizeTaxId } from "@/domain/content/quote";
import { ForbiddenError, scopeOf, type Actor } from "@/domain/identity/authorization";
import { invitationStatus, normalizeEmail } from "@/domain/identity/auth-policies";

// ── Portas ──────────────────────────────────────────────────────────────────────────────────────

export interface ClientListRow {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly taxId: string | null;
  readonly email: string;
  readonly phone: string | null;
  /** Pessoas com acesso à Área do Cliente desta empresa. */
  readonly portalUsers: number;
  /** Convites nem aceites nem revogados (podem já ter expirado). */
  readonly openInvitations: number;
  readonly createdAt: Date;
}

export interface ClientInvitationRow {
  readonly id: string;
  readonly email: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly acceptedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly createdByName: string | null;
}

export interface ClientPortalUser {
  readonly name: string;
  readonly email: string;
  readonly isPrimary: boolean;
  readonly lastLoginAt: Date | null;
}

export interface ClientDetail {
  readonly id: string;
  readonly name: string;
  readonly legalName: string | null;
  readonly type: string;
  readonly taxId: string | null;
  readonly email: string;
  readonly phone: string | null;
  readonly whatsapp: string | null;
  readonly createdAt: Date;
  readonly accountManagerName: string | null;
  readonly portalUsers: readonly ClientPortalUser[];
  /** Os mais recentes primeiro. */
  readonly invitations: readonly ClientInvitationRow[];
}

export interface NewClientDraft {
  readonly type: ClientTypeKey;
  readonly name: string;
  readonly legalName: string | null;
  readonly taxId: string | null;
  readonly email: string;
  readonly phone: string | null;
  readonly whatsapp: string | null;
}

export interface ClientsStore {
  /** Pesquisa por nome, nome legal, e-mail ou NIF (sem distinguir maiúsculas); sem `q`, os mais recentes. */
  list(actor: Actor, q: string | null, limit: number): Promise<readonly ClientListRow[]>;
  read(actor: Actor, clientId: string): Promise<ClientDetail | null>;
  /** Client e AuditLog («client.created», sem dados pessoais) na mesma transacção. */
  create(actor: Actor, draft: NewClientDraft, request: RequestContext): Promise<{ readonly id: string } | "email_taken">;
  /** Revoga um convite em aberto (nem aceite nem revogado; pode ter expirado), com AuditLog. */
  revokeInvitation(actor: Actor, invitationId: string, request: RequestContext): Promise<"ok" | "not_found" | "not_open">;
}

export interface InvitationMail {
  readonly companyName: string;
  readonly code: string;
  readonly expiresAt: Date;
  /** O link do botão: a activação com o código no fragmento (ADR-047). */
  readonly link: string;
  /** O mesmo link sem o código, para quem o escreve à mão noutro aparelho. */
  readonly manualLink: string;
  readonly text: string;
}

/** E-mail do convite (D3). Sem configuração, o ecrã diz que só a mensagem para o WhatsApp está disponível. */
export interface InvitationMailer {
  readonly configured: boolean;
  send(to: string, mail: InvitationMail): Promise<void>;
}

export interface ClientsDeps {
  readonly store: ClientsStore;
  readonly limiter: RateLimiter;
  readonly invitations: Pick<ClientAuthDeps, "codes" | "clock" | "directory">;
  readonly mailer: InvitationMailer;
  /** APP_URL: o endereço que a mensagem leva. */
  readonly siteUrl: string;
}

export type ClientsFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "invalid"; readonly fieldErrors: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "conflict"; readonly message: string }
  | { readonly ok: false; readonly code: "not_open" }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number };

export type ClientsResult<T = object> = ({ readonly ok: true } & T) | ClientsFailure;

export const CLIENTS_RATE_LIMIT = { max: 30, windowSeconds: 60 } as const;

const FORBIDDEN = { ok: false, code: "forbidden" } as const;

async function limited(deps: Pick<ClientsDeps, "limiter">, actor: Actor): Promise<ClientsFailure | null> {
  const hit = await deps.limiter.hit(`clients:admin:${actor.userId}`, CLIENTS_RATE_LIMIT.max, CLIENTS_RATE_LIMIT.windowSeconds);
  return hit.allowed ? null : { ok: false, code: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds };
}

/** Quem pode ver a lista e a ficha: client:read com âmbito total (os papéis com «own» não vêem clientes alheios). */
export function canBrowseClients(actor: Pick<Actor, "role" | "grants">): boolean {
  return scopeOf(actor, "client:read") === "all";
}

/** Quem convida e revoga (D2). */
export function canInviteClients(actor: Pick<Actor, "role" | "grants">): boolean {
  return scopeOf(actor, "client:update") === "all";
}

export function canCreateClients(actor: Pick<Actor, "role" | "grants">): boolean {
  return scopeOf(actor, "client:create") !== null;
}

// ── Ler ─────────────────────────────────────────────────────────────────────────────────────────

export async function listClients(deps: Pick<ClientsDeps, "store">, actor: Actor, rawQuery: string): Promise<ClientsResult<{ rows: readonly ClientListRow[]; query: string }>> {
  if (!canBrowseClients(actor)) return FORBIDDEN;
  const query = rawQuery.normalize("NFKC").replace(/[\u0000-\u001f]/g, "").trim().slice(0, CLIENT_LIMITS.search);
  const rows = await deps.store.list(actor, query.length > 0 ? query : null, CLIENT_LIST_LIMIT);
  return { ok: true, rows, query };
}

export interface ClientInvitationView extends ClientInvitationRow {
  readonly status: InvitationView;
}

export async function readClient(
  deps: Pick<ClientsDeps, "store" | "invitations">,
  actor: Actor,
  clientId: string,
): Promise<ClientsResult<{ client: ClientDetail; invitations: readonly ClientInvitationView[] }>> {
  if (!canBrowseClients(actor)) return FORBIDDEN;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(clientId)) return { ok: false, code: "not_found" };
  const client = await deps.store.read(actor, clientId);
  if (!client) return { ok: false, code: "not_found" };
  const now = deps.invitations.clock.now();
  return { ok: true, client, invitations: client.invitations.map((i) => ({ ...i, status: invitationStatus(i, now) })) };
}

// ── Criar (D4) ──────────────────────────────────────────────────────────────────────────────────

const noTags = (v: string) => !/[<>]/.test(v);
const optional = (max: number) => z.string().trim().max(max, `Até ${max} caracteres.`).optional().transform((v) => (v ? v : null));

export const newClientSchema = z.object({
  type: z.enum(CLIENT_TYPE_KEYS, { error: "Escolha o tipo de cliente." }),
  name: z.string().trim().max(CLIENT_LIMITS.name, `Até ${CLIENT_LIMITS.name} caracteres.`).min(2, "Escreva o nome do cliente.").refine(noTags, "Sem os sinais < e >."),
  legalName: optional(CLIENT_LIMITS.legalName).refine((v) => v === null || noTags(v), "Sem os sinais < e >."),
  taxId: optional(20).transform((v) => (v === null ? null : normalizeTaxId(v))).refine((v) => v === null || isTaxId(v), "O NIF tem 10 dígitos (empresa) ou o número do bilhete de identidade (9 dígitos, 2 letras e 3 dígitos)."),
  email: z.string().trim().max(CLIENT_LIMITS.email, "E-mail demasiado longo.").transform((v, ctx) => {
    const email = normalizeEmail(v);
    if (!email) {
      ctx.addIssue({ code: "custom", message: "Escreva um e-mail válido." });
      return z.NEVER;
    }
    return email;
  }),
  phone: optional(CLIENT_LIMITS.phone).refine((v) => v === null || isPhone(v), "Escreva um telefone com indicativo, por exemplo +244 923 000 000."),
  whatsapp: optional(CLIENT_LIMITS.phone).refine((v) => v === null || isPhone(v), "Escreva o WhatsApp com indicativo, por exemplo +244 923 000 000."),
  /** A caixa «Enviar já o convite por e-mail» (ADR-047, D1): «on» quando marcada; ausente quando não. */
  invite: z.string().optional().transform((v) => v === "on"),
});

/** O convite feito ao criar: o mesmo resultado do «Criar convite» da ficha, ou a razão por que não foi feito. */
export type CreatedClientInvite = ({ readonly ok: true } & InviteOutcome) | ClientsFailure;

/**
 * Cria o cliente e, com a caixa marcada (ADR-047), convida logo o e-mail do cliente pelo mesmo `inviteClientContact`
 * da ficha: mesma permissão, mesmo limite, mesmo `AuditLog`. O cliente criado nunca se desfaz por causa do convite;
 * o que falhar no convite vem em `invite`.
 */
export async function createClient(
  deps: ClientsDeps,
  actor: Actor,
  raw: Readonly<Record<string, string>>,
  request: RequestContext,
): Promise<ClientsResult<{ id: string; invite?: CreatedClientInvite }>> {
  if (!canCreateClients(actor)) return FORBIDDEN;
  const parsed = newClientSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      fieldErrors[key] ??= issue.message;
    }
    return { ok: false, code: "invalid", fieldErrors };
  }
  const limit = await limited(deps, actor);
  if (limit) return limit;
  const { invite, ...fields } = parsed.data;
  const draft: NewClientDraft = { ...fields, legalName: fields.type === "INDIVIDUAL" ? null : fields.legalName };
  const created = await deps.store.create(actor, draft, request);
  if (created === "email_taken") return { ok: false, code: "conflict", message: "Já existe um cliente com este e-mail. Procure-o na lista." };
  if (!invite) return { ok: true, id: created.id };
  const outcome = await inviteClientContact(deps, actor, { clientId: created.id, email: draft.email }, request);
  return { ok: true, id: created.id, invite: outcome };
}

// ── Convidar e revogar (D2, D3) ─────────────────────────────────────────────────────────────────

export type EmailOutcome = "sent" | "failed" | "not_configured";

export interface InviteOutcome {
  readonly code: string;
  readonly expiresAt: Date;
  readonly email: string;
  /** A mensagem para copiar para o WhatsApp (e o corpo do e-mail). Mostra-se uma vez; nunca se guarda. */
  readonly message: string;
  readonly emailOutcome: EmailOutcome;
}

export async function inviteClientContact(
  deps: ClientsDeps,
  actor: Actor,
  input: { clientId: string; email: string },
  request: RequestContext,
): Promise<ClientsResult<InviteOutcome>> {
  if (!canInviteClients(actor)) return FORBIDDEN;
  const limit = await limited(deps, actor);
  if (limit) return limit;
  let created: Awaited<ReturnType<typeof createClientInvitation>>;
  try {
    created = await createClientInvitation(deps.invitations, actor, input, request);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN;
    throw error;
  }
  if (!created.ok) {
    if (created.code === "not_found") return { ok: false, code: "not_found" };
    if (created.code === "conflict") return { ok: false, code: "conflict", message: created.message };
    if (created.code === "invalid_input") return { ok: false, code: "invalid", fieldErrors: { email: created.message } };
    return { ok: false, code: "conflict", message: "Não foi possível criar o convite. Tente de novo." };
  }
  const email = normalizeEmail(input.email) ?? input.email;
  const message = inviteMessage({ companyName: created.clientName, siteUrl: deps.siteUrl, code: created.code, expiresAt: created.expiresAt });
  let emailOutcome: EmailOutcome = "not_configured";
  if (deps.mailer.configured) {
    // O convite existe e o código está no ecrã: uma falha do e-mail não o desfaz, só se diz.
    try {
      await deps.mailer.send(email, { companyName: created.clientName, code: created.code, expiresAt: created.expiresAt, link: activationLinkWithCode(deps.siteUrl, created.code), manualLink: activationLink(deps.siteUrl), text: message });
      emailOutcome = "sent";
    } catch (error) {
      console.error(`[clientes] e-mail do convite não enviado: ${error instanceof Error ? error.name : "erro"}`);
      emailOutcome = "failed";
    }
  }
  return { ok: true, code: created.code, expiresAt: created.expiresAt, email, message, emailOutcome };
}

export async function revokeClientInvitation(deps: Pick<ClientsDeps, "store" | "limiter">, actor: Actor, invitationId: string, request: RequestContext): Promise<ClientsResult> {
  if (!canInviteClients(actor)) return FORBIDDEN;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(invitationId)) return { ok: false, code: "not_found" };
  const limit = await limited(deps, actor);
  if (limit) return limit;
  const outcome = await deps.store.revokeInvitation(actor, invitationId, request);
  if (outcome === "ok") return { ok: true };
  return { ok: false, code: outcome };
}
