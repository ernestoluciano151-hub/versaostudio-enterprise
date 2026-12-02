// Pedido de orçamento sem sessão (SP-3, ADR-032). O único caminho anónimo de escrita na base: a organização vem
// da configuração (nunca do pedido), o lead e o AuditLog entram juntos num contexto de sistema, e cada pedido
// passa por limite por IP, campo-armadilha, tempo mínimo, Turnstile (quando ligado) e Zod.
import { z } from "zod";
import {
  BUDGET_RANGE_KEYS, LEAD_LIMITS, MAX_FILL_MS, MIN_FILL_MS, PRIVACY_VERSION, QUOTE_SERVICE_KEYS, type BudgetRangeKey, isPhone, isTaxId,
  normalizeTaxId, serviceLabel,
} from "@/domain/content/quote";
import type { RateLimiter } from "@/application/storage/ports";

export interface LeadDraft {
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
  readonly company: string | null;
  /** NIF da empresa ou pessoal, normalizado (ADR-042 D5). Opcional. */
  readonly taxId: string | null;
  readonly serviceKey: string;
  readonly serviceLabel: string;
  readonly package: string | null;
  /** Faixa de orçamento escolhida (BUDGET_RANGES), nunca um valor livre. Opcional. */
  readonly budget: BudgetRangeKey | null;
  readonly message: string;
  readonly utmSource: string | null;
  readonly utmMedium: string | null;
  readonly utmCampaign: string | null;
  readonly utmTerm: string | null;
  readonly utmContent: string | null;
  readonly referrer: string | null;
  readonly landingPage: string | null;
}

export interface LeadRequestMeta {
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly privacyVersion: string;
}

export interface PublicLeadStore {
  /** Lead e AuditLog («lead.create», SYSTEM) na mesma transacção, na organização do site. */
  create(draft: LeadDraft, meta: LeadRequestMeta): Promise<{ id: string }>;
}

export interface ChallengeVerifier {
  readonly enabled: boolean;
  verify(token: string, ip: string | null): Promise<boolean>;
}

export interface LeadNotifier {
  notify(lead: LeadDraft & { id: string }): Promise<void>;
}

/** Marca uma chave como usada; `false` se já estava (pedido repetido). */
export interface OnceStore {
  claim(key: string, ttlSeconds: number): Promise<boolean>;
}

export interface SubmitLeadDeps {
  /** `null` quando o site não tem organização configurada: o formulário diz para usar o WhatsApp. */
  readonly store: PublicLeadStore | null;
  readonly limiter: RateLimiter;
  readonly once: OnceStore;
  readonly challenge: ChallengeVerifier;
  readonly notifier: LeadNotifier | null;
  readonly now: () => number;
  readonly log: (event: string, detail?: Record<string, string | number | boolean>) => void;
}

export const LEAD_RATE = {
  /** Pedidos por IP. Um cliente real manda um, talvez dois. */
  perIp: { max: 5, windowSeconds: 3600 },
  /** Avisos por e-mail, no total: um ataque não enche a caixa da equipa (proposta §3). */
  notify: { max: 30, windowSeconds: 3600 },
} as const;

export type SubmitLeadResult =
  | { readonly status: "ok" }
  | { readonly status: "invalid"; readonly fieldErrors: Readonly<Record<string, string>> }
  | { readonly status: "limited"; readonly retryAfterSeconds: number }
  | { readonly status: "challenge" }
  | { readonly status: "unavailable" };

const text = (max: number) => z.string().trim().max(max, `Até ${max} caracteres.`);
const optional = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => (v ? v : null));
// Sem HTML: o texto vai para o backoffice e para o e-mail; não há razão para «<» ou «>» num pedido.
const noTags = (v: string) => !/[<>]/.test(v);

export const leadSchema = z.object({
  name: text(LEAD_LIMITS.name).min(2, "Escreva o seu nome.").refine(noTags, "Sem os sinais < e >."),
  phone: text(LEAD_LIMITS.phone).refine(isPhone, "Escreva um telefone com indicativo, por exemplo +244 923 000 000."),
  email: z.string().trim().max(LEAD_LIMITS.email).optional().transform((v) => (v ? v.toLowerCase() : null))
    .refine((v) => v === null || z.email().safeParse(v).success, "Este e-mail não parece certo."),
  company: optional(LEAD_LIMITS.company).refine((v) => v === null || noTags(v), "Sem os sinais < e >."),
  taxId: optional(LEAD_LIMITS.taxId).refine((v) => v === null || isTaxId(v), "O NIF tem 10 dígitos (empresa) ou o formato do bilhete, por exemplo 004567890LA042.")
    .transform((v) => (v === null ? null : normalizeTaxId(v))),
  service: z.enum(QUOTE_SERVICE_KEYS, { error: "Escolha um serviço." }),
  package: optional(LEAD_LIMITS.package).refine((v) => v === null || noTags(v), "Sem os sinais < e >."),
  budget: z.union([z.enum(BUDGET_RANGE_KEYS), z.literal("")], { error: "Escolha uma das faixas de orçamento." }).optional()
    .transform((v) => (v ? v : null)),
  message: text(LEAD_LIMITS.message).min(LEAD_LIMITS.messageMin, "Conte-nos um pouco mais (pelo menos 10 caracteres).").refine(noTags, "Sem os sinais < e >."),
  consent: z.literal("sim", { error: "Precisamos da sua autorização para responder ao pedido." }),
  utm_source: optional(LEAD_LIMITS.tracking),
  utm_medium: optional(LEAD_LIMITS.tracking),
  utm_campaign: optional(LEAD_LIMITS.tracking),
  utm_term: optional(LEAD_LIMITS.tracking),
  utm_content: optional(LEAD_LIMITS.tracking),
  referrer: optional(LEAD_LIMITS.tracking),
  landing: optional(LEAD_LIMITS.tracking),
});

export type RawLeadForm = Record<string, string | undefined>;

/** Chave do formulário (idempotência): gerada no browser ao abrir a página. */
const FORM_KEY = /^[A-Za-z0-9_-]{16,64}$/;

export async function submitPublicLead(deps: SubmitLeadDeps, raw: RawLeadForm, meta: Omit<LeadRequestMeta, "privacyVersion">): Promise<SubmitLeadResult> {
  if (!deps.store) return { status: "unavailable" };

  const rate = await deps.limiter.hit(`lead:ip:${meta.ip ?? "sem-ip"}`, LEAD_RATE.perIp.max, LEAD_RATE.perIp.windowSeconds);
  if (!rate.allowed) {
    deps.log("lead.limited");
    return { status: "limited", retryAfterSeconds: rate.retryAfterSeconds };
  }

  // Robôs: o campo-armadilha preenchido ou um formulário enviado depressa demais. Responde-se «ok» para não
  // ensinar o robô a contornar, e não se grava nada.
  const started = Number(raw.started);
  const elapsed = deps.now() - started;
  if ((raw.website ?? "") !== "" || !Number.isFinite(started) || elapsed < MIN_FILL_MS || elapsed > MAX_FILL_MS) {
    deps.log("lead.discarded", { reason: (raw.website ?? "") !== "" ? "trap" : "timing" });
    return { status: "ok" };
  }

  const parsed = leadSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? "form");
      fieldErrors[field] ??= issue.message;
    }
    return { status: "invalid", fieldErrors };
  }

  if (deps.challenge.enabled) {
    const token = raw["cf-turnstile-response"] ?? "";
    if (token.length === 0 || token.length > 2048 || !(await deps.challenge.verify(token, meta.ip))) {
      deps.log("lead.challenge_failed");
      return { status: "challenge" };
    }
  }

  // Duplo clique ou reenvio do mesmo formulário: um só lead.
  const formKey = raw.formKey ?? "";
  if (FORM_KEY.test(formKey) && !(await deps.once.claim(`lead:form:${formKey}`, 86_400))) {
    return { status: "ok" };
  }

  const v = parsed.data;
  const draft: LeadDraft = {
    name: v.name,
    phone: v.phone,
    email: v.email,
    company: v.company,
    taxId: v.taxId,
    serviceKey: v.service,
    serviceLabel: serviceLabel(v.service) ?? v.service,
    package: v.package,
    budget: v.budget,
    message: v.message,
    utmSource: v.utm_source,
    utmMedium: v.utm_medium,
    utmCampaign: v.utm_campaign,
    utmTerm: v.utm_term,
    utmContent: v.utm_content,
    referrer: v.referrer,
    landingPage: v.landing,
  };
  const { id } = await deps.store.create(draft, { ...meta, privacyVersion: PRIVACY_VERSION });
  deps.log("lead.created", { service: v.service });

  // O aviso é um extra: o lead já está gravado e aparece no backoffice mesmo que o e-mail falhe.
  if (deps.notifier) {
    try {
      const cap = await deps.limiter.hit("lead:notify", LEAD_RATE.notify.max, LEAD_RATE.notify.windowSeconds);
      if (cap.allowed) await deps.notifier.notify({ ...draft, id });
      else deps.log("lead.notify_capped");
    } catch (error) {
      deps.log("lead.notify_failed", { error: error instanceof Error ? error.message.slice(0, 60) : "unknown" });
    }
  }
  return { status: "ok" };
}
