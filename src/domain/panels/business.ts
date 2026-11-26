// Painéis de negócio (ADR-036, Fase 7): Gestor financeiro, Comercial e Gestor de conteúdo. Puro: etapas dos
// pipelines (as mesmas que as guardas da migração 014 impõem), contas do fluxo de caixa, comissão, conversão,
// hashtags e taxa de interacção. Sem base de dados, sem rede, sem Next.

// ── Negócios (pipeline do Comercial) ──────────────────────────────────────────────────────────

export const LEAD_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON", "LOST"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const OPEN_LEAD_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION"] as const satisfies readonly LeadStatus[];
export const CLOSED_LEAD_STATUSES = ["WON", "LOST"] as const satisfies readonly LeadStatus[];
/** Em proposta ou em negociação: o «volume negociado». */
export const NEGOTIATED_LEAD_STATUSES = ["PROPOSAL_SENT", "NEGOTIATION"] as const satisfies readonly LeadStatus[];

export const LEAD_STATUS_LABEL: Readonly<Record<LeadStatus, string>> = {
  NEW: "Lead", CONTACTED: "Contacto", QUALIFIED: "Qualificado", PROPOSAL_SENT: "Proposta", NEGOTIATION: "Negociação", WON: "Ganho", LOST: "Perdido",
};

export const isLeadStatus = (v: unknown): v is LeadStatus => typeof v === "string" && (LEAD_STATUSES as readonly string[]).includes(v);
export const leadIsOpen = (s: LeadStatus) => (OPEN_LEAD_STATUSES as readonly LeadStatus[]).includes(s);

/** Para onde um negócio pode ir: qualquer outra etapa (volta atrás enquanto aberto; fechado reabre numa aberta). */
export function leadStageTargets(from: LeadStatus): LeadStatus[] {
  return LEAD_STATUSES.filter((s) => s !== from && (leadIsOpen(from) || leadIsOpen(s)));
}

/** Ganhos ÷ (ganhos + perdidos), em %; sem negócios fechados, null. */
export function conversionPct(won: number, lost: number): number | null {
  const closed = won + lost;
  return closed === 0 ? null : Math.round((won * 1000) / closed) / 10;
}

/** Comissão = base × pontos base ÷ 10 000, arredondada para baixo (nunca a favor de ninguém por arredondamento). */
export function commissionMinor(baseMinor: bigint, bps: number): bigint {
  if (baseMinor <= 0n || bps <= 0) return 0n;
  return (baseMinor * BigInt(Math.trunc(bps))) / 10_000n;
}

/** Realizado ÷ meta, em % inteiro (pode passar de 100); sem meta, null. */
export function targetPct(targetMinor: bigint | null, achievedMinor: bigint): number | null {
  if (targetMinor === null || targetMinor <= 0n) return null;
  return Number((achievedMinor * 100n) / targetMinor);
}

/** «5» ou «2,5» (%) → pontos base (0–10000); mal escrito → null. */
export function parsePercentBps(value: string): number | null {
  const m = /^(\d{1,3})(?:[,.](\d{1,2}))?$/.exec(value.trim().replace(/\s|%/g, ""));
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
  return bps <= 10_000 ? bps : null;
}

export const formatBps = (bps: number) => `${(bps / 100).toLocaleString("pt-AO", { maximumFractionDigits: 2 })} %`;

// ── Meses (metas) ─────────────────────────────────────────────────────────────────────────────

const LUANDA_OFFSET_MS = 60 * 60_000;
const DAY_MS = 86_400_000;

/** O mês de Luanda de `now`, como data sem hora (dia 1, 00:00 UTC): é o que a coluna `month` (DATE) guarda. */
export function monthDateOf(now: Date): Date {
  const local = new Date(now.getTime() + LUANDA_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1));
}

/** «2026-11» → dia 1 desse mês (DATE); fora de 2020–2100 ou mal escrito → null. */
export function parseMonth(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (y < 2020 || y > 2100 || mo < 1 || mo > 12) return null;
  return new Date(Date.UTC(y, mo - 1, 1));
}

export const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

// ── Publicações (pipeline do Gestor de conteúdo) ──────────────────────────────────────────────

export const POST_STATUSES = ["DRAFT", "IDEA", "COPY", "DESIGN", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "PUBLISHED", "FAILED", "ARCHIVED"] as const;
export type PostStatus = (typeof POST_STATUSES)[number];
/** As etapas por ordem. DRAFT (esquema inicial) conta como Ideia. */
export const POST_FLOW = ["IDEA", "COPY", "DESIGN", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "PUBLISHED"] as const satisfies readonly PostStatus[];
export const POST_STATUS_LABEL: Readonly<Record<PostStatus, string>> = {
  DRAFT: "Ideia", IDEA: "Ideia", COPY: "Copy", DESIGN: "Design/Vídeo", PENDING_APPROVAL: "Aprovação", APPROVED: "Aprovada",
  SCHEDULED: "Agendada", PUBLISHED: "Publicada", FAILED: "Falhou", ARCHIVED: "Arquivada",
};

export const isPostStatus = (v: unknown): v is PostStatus => typeof v === "string" && (POST_STATUSES as readonly string[]).includes(v);

/** 1 a 7 pela ordem de POST_FLOW; FAILED e ARCHIVED, null. */
export function postRank(s: PostStatus): number | null {
  if (s === "DRAFT") return 1;
  const i = (POST_FLOW as readonly PostStatus[]).indexOf(s);
  return i < 0 ? null : i + 1;
}

/** Antes da aprovação: o texto e a rede ainda mudam. */
export const postIsDraft = (s: PostStatus) => (postRank(s) ?? 99) <= 4;
export const postIsOpen = (s: PostStatus) => s !== "PUBLISHED" && s !== "ARCHIVED" && s !== "FAILED";

/**
 * Para onde a publicação pode ir (o mesmo que a guarda post_guard): o passo seguinte; recuar enquanto não foi
 * aprovada; de agendada voltar a aprovada; arquivar.
 */
export function postTransitions(s: PostStatus): PostStatus[] {
  if (s === "ARCHIVED") return [];
  const rank = postRank(s);
  const out: PostStatus[] = [];
  if (rank !== null && rank < POST_FLOW.length) out.push(POST_FLOW[rank]!);
  if (rank !== null && rank <= 4) for (let r = rank - 1; r >= 1; r--) out.push(POST_FLOW[r - 1]!);
  if (s === "SCHEDULED") out.push("APPROVED");
  out.push("ARCHIVED");
  return out;
}

/** A permissão que cada passo exige (além de `post:read`). */
export function postTransitionPermission(to: PostStatus): "post:create" | "post:approve" | "post:publish" {
  if (to === "APPROVED") return "post:approve";
  if (to === "SCHEDULED" || to === "PUBLISHED") return "post:publish";
  return "post:create";
}

export const SOCIAL_PLATFORMS = ["INSTAGRAM", "FACEBOOK", "TIKTOK", "LINKEDIN", "YOUTUBE", "WHATSAPP_STATUS", "X"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];
export const PLATFORM_LABEL: Readonly<Record<SocialPlatform, string>> = {
  INSTAGRAM: "Instagram", FACEBOOK: "Facebook", TIKTOK: "TikTok", LINKEDIN: "LinkedIn", YOUTUBE: "YouTube", WHATSAPP_STATUS: "Estado do WhatsApp", X: "X",
};
export const POST_FORMATS = ["IMAGE", "CAROUSEL", "REEL", "STORY", "VIDEO", "TEXT", "LIVE"] as const;
export type PostFormat = (typeof POST_FORMATS)[number];
export const FORMAT_LABEL: Readonly<Record<PostFormat, string>> = {
  IMAGE: "Imagem", CAROUSEL: "Carrossel", REEL: "Reel", STORY: "Story", VIDEO: "Vídeo", TEXT: "Texto", LIVE: "Directo",
};

export const CONTENT_LIMITS = { caption: 2200, hashtags: 30, hashtag: 50, requestTitle: 200, requestDescription: 2000 } as const;

/**
 * «#luanda moda, #Verão» → ["#luanda", "#moda", "#verão"]: minúsculas, sem repetidas, letras, números e _.
 * Uma etiqueta mal escrita ou a mais devolve a mensagem.
 */
export function parseHashtags(text: string): { ok: true; tags: string[] } | { ok: false; message: string } {
  const parts = text.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean);
  const tags: string[] = [];
  for (const p of parts) {
    const t = `#${p.replace(/^#+/, "").toLocaleLowerCase("pt")}`;
    if (!/^#[\p{L}\p{N}_]{1,50}$/u.test(t)) return { ok: false, message: `Hashtag inválida: «${p.slice(0, 30)}». Só letras, números e _ (até ${CONTENT_LIMITS.hashtag}).` };
    if (!tags.includes(t)) tags.push(t);
  }
  if (tags.length > CONTENT_LIMITS.hashtags) return { ok: false, message: `Até ${CONTENT_LIMITS.hashtags} hashtags.` };
  return { ok: true, tags };
}

/** As mais usadas, por ordem (empate: alfabética). */
export function topHashtags(posts: readonly { hashtags: readonly string[] }[], take: number): { tag: string; count: number }[] {
  const n = new Map<string, number>();
  for (const p of posts) for (const t of new Set(p.hashtags)) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, take);
}

/** Interacções ÷ alcance, em % com uma casa; sem alcance, null. */
export function engagementPct(engagements: number, reach: number): number | null {
  return reach > 0 ? Math.round((engagements * 1000) / reach) / 10 : null;
}

export interface PostMetrics {
  readonly impressions: number;
  readonly reach: number;
  readonly engagements: number;
  readonly clicks: number;
  readonly saves: number;
  readonly shares: number;
}
export const METRIC_FIELDS = ["reach", "impressions", "engagements", "clicks", "saves", "shares"] as const satisfies readonly (keyof PostMetrics)[];
export const METRIC_LABEL: Readonly<Record<keyof PostMetrics, string>> = {
  reach: "Alcance", impressions: "Impressões", engagements: "Interacções", clicks: "Cliques", saves: "Guardados", shares: "Partilhas",
};

export function sumMetrics(rows: readonly PostMetrics[]): PostMetrics {
  const z = { impressions: 0, reach: 0, engagements: 0, clicks: 0, saves: 0, shares: 0 };
  for (const r of rows) for (const k of METRIC_FIELDS) z[k] += r[k];
  return z;
}

/** Um número inteiro ≥ 0 escrito à mão (com espaços ou pontos de milhar); vazio = 0; mal escrito → null. */
export function parseCount(value: string): number | null {
  const v = value.trim().replace(/[\s .]/g, "");
  if (v === "") return 0;
  if (!/^\d{1,10}$/.test(v)) return null;
  const n = Number(v);
  return n <= 2_000_000_000 ? n : null;
}

// ── Finanças ──────────────────────────────────────────────────────────────────────────────────

export const PAYABLE_KINDS = ["SUPPLIER", "FREELANCER", "SALARY"] as const;
export type PayableKind = (typeof PAYABLE_KINDS)[number];
export const PAYABLE_KIND_LABEL: Readonly<Record<PayableKind, string>> = { SUPPLIER: "Fornecedor", FREELANCER: "Freelancer", SALARY: "Salário" };
export const PAYABLE_STATUSES = ["OPEN", "PAID", "CANCELLED"] as const;
export type PayableStatus = (typeof PAYABLE_STATUSES)[number];
export const PAYABLE_STATUS_LABEL: Readonly<Record<PayableStatus, string>> = { OPEN: "Por pagar", PAID: "Paga", CANCELLED: "Cancelada" };
export const PAYABLE_LIMITS = { payee: 200, description: 500, aheadDays: 730, backDays: 365 } as const;

export const INVOICE_STATUS_LABEL: Readonly<Record<string, string>> = {
  DRAFT: "Rascunho", ISSUED: "Emitida", PARTIALLY_PAID: "Paga em parte", PAID: "Paga", OVERDUE: "Vencida", VOID: "Anulada",
};
export const INVOICE_TYPE_LABEL: Readonly<Record<string, string>> = {
  PROFORMA: "Pró-forma", INVOICE: "Factura", RECEIPT: "Recibo", CREDIT_NOTE: "Nota de crédito",
};

/** Uma factura em aberto passou o prazo (ou está marcada como vencida). */
export function invoiceIsOverdue(inv: { status: string; dueAt: Date | null; dueMinor: bigint }, now: Date): boolean {
  if (inv.dueMinor <= 0n || inv.status === "VOID" || inv.status === "DRAFT" || inv.status === "PAID") return false;
  return inv.status === "OVERDUE" || (inv.dueAt !== null && inv.dueAt < now);
}

export interface CashWeek {
  readonly start: Date; // início (inclusive), 00:00 de Luanda
  readonly end: Date; // fim (exclusivo)
  readonly inflowMinor: bigint;
  readonly outflowMinor: bigint;
}

export const CASHFLOW_WEEKS = 13; // ≈ 90 dias

/**
 * Fluxo de caixa previsto: `weeks` semanas a partir do início de hoje (Luanda), entradas (facturas por pagar, pela
 * data de vencimento) e saídas (contas a pagar abertas, pela data de vencimento). O que já venceu entra na
 * primeira semana: é dinheiro que se espera receber ou pagar já. Fora da janela, fica de fora. Uma só moeda.
 */
export function cashflowWeeks(
  inflows: readonly { at: Date; amountMinor: bigint }[],
  outflows: readonly { at: Date; amountMinor: bigint }[],
  todayStart: Date,
  weeks = CASHFLOW_WEEKS,
): CashWeek[] {
  const out = Array.from({ length: weeks }, (_, i) => ({
    start: new Date(todayStart.getTime() + i * 7 * DAY_MS),
    end: new Date(todayStart.getTime() + (i + 1) * 7 * DAY_MS),
    inflowMinor: 0n,
    outflowMinor: 0n,
  }));
  const place = (at: Date) => {
    if (at < todayStart) return 0;
    const i = Math.floor((at.getTime() - todayStart.getTime()) / (7 * DAY_MS));
    return i < weeks ? i : -1;
  };
  for (const f of inflows) {
    const i = place(f.at);
    if (i >= 0) out[i]!.inflowMinor += f.amountMinor;
  }
  for (const f of outflows) {
    const i = place(f.at);
    if (i >= 0) out[i]!.outflowMinor += f.amountMinor;
  }
  return out;
}

export const cashflowNet = (w: readonly CashWeek[]) => w.reduce((n, x) => n + x.inflowMinor - x.outflowMinor, 0n);

/** A data sem hora (DATE, 00:00 UTC) de um dia de Luanda → o início desse dia em Luanda. */
export const luandaStartOfDate = (d: Date) => new Date(d.getTime() - LUANDA_OFFSET_MS);

export interface ProfitRow {
  readonly key: string;
  readonly label: string;
  readonly currency: string;
  readonly invoicedMinor: bigint;
  readonly expensesMinor: bigint;
  readonly payablesMinor: bigint;
}

/** Resultado = facturado − despesas − contas pagas; margem em % do facturado (sem facturado, null). */
export function profit(row: ProfitRow): { resultMinor: bigint; marginPct: number | null } {
  const resultMinor = row.invoicedMinor - row.expensesMinor - row.payablesMinor;
  return { resultMinor, marginPct: row.invoicedMinor > 0n ? Number((resultMinor * 1000n) / row.invoicedMinor) / 10 : null };
}

/** O relatório financeiro para o titular, em texto (vai num reporte, que só o titular lê). */
export function financeReportText(r: {
  monthLabel: string;
  lines: readonly { label: string; value: string }[];
  cashflow: { inflow: string; outflow: string; net: string };
  note: string | null;
}): string {
  const body = [
    `Relatório financeiro: ${r.monthLabel}`,
    ...r.lines.map((l) => `• ${l.label}: ${l.value}`),
    `Fluxo previsto a 90 dias: entradas ${r.cashflow.inflow}; saídas ${r.cashflow.outflow}; saldo ${r.cashflow.net}.`,
    "Previsto pelas facturas por receber e pelas contas a pagar registadas; não é o saldo bancário.",
  ];
  if (r.note) body.push("", r.note);
  return body.join("\n");
}
