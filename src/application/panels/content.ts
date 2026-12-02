// Painel do Gestor de conteúdo (ADR-036 N6). As publicações passam pelas etapas Ideia → Copy → Design/Vídeo →
// Aprovação → Aprovada → Agendada → Publicada, com as mesmas regras na guarda post_guard (migração 014). Nada se
// publica nas redes: «Publicada» é o registo de que se publicou, e as métricas escrevem-se à mão. Os pedidos de
// peças vão a um Produtor (`content:request`), que decide quem as faz. Sem valores financeiros.
import { z } from "zod";
import type { Actor } from "@/domain/identity/authorization";
import {
  CONTENT_LIMITS, METRIC_FIELDS, POST_FORMATS, type PostFormat, type PostMetrics, type PostStatus, SOCIAL_PLATFORMS, type SocialPlatform,
  engagementPct, isPostStatus, monthKey, parseCount, parseHashtags, parseMonth, postIsDraft, postIsOpen, postTransitionPermission, postTransitions,
  sumMetrics, topHashtags, monthDateOf, PLATFORM_LABEL,
} from "@/domain/panels/business";
import { fromLuandaLocal } from "@/domain/panels/production";
import { luandaDay } from "@/domain/panels/work";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";
import { type WorkDeps, reportToOwner } from "./work";
import {
  type BusinessResult, type Option, type WriteOutcome, CONFLICT, FORBIDDEN, ID, NOT_FOUND, all, can, invalid, limited, noTags,
  type FormInput,
} from "./business-common";

// ── Portas ────────────────────────────────────────────────────────────────────────────────────

export interface ReadyPiece {
  readonly id: string;
  readonly title: string;
  readonly format: string;
  readonly project: string;
  readonly client: { id: string; name: string } | null;
  readonly sentToContentAt: Date;
}

export interface PostRow extends PostMetrics {
  readonly id: string;
  readonly status: PostStatus;
  readonly platform: SocialPlatform;
  readonly format: PostFormat;
  readonly caption: string;
  readonly hashtags: readonly string[];
  readonly client: { id: string; name: string } | null;
  readonly scheduledFor: Date | null;
  readonly publishedAt: Date | null;
  readonly externalUrl: string | null;
  readonly piece: string | null;
  readonly createdBy: string;
  readonly updatedAt: Date;
  /** Pedidos de peça abertos a partir desta publicação. */
  readonly openRequests: number;
}

export interface PostFacts {
  readonly id: string;
  readonly status: PostStatus;
  readonly platform: SocialPlatform;
  readonly client: string | null;
  readonly scheduledFor: Date | null;
}

export interface NewPost {
  readonly clientId: string | null;
  readonly platform: SocialPlatform;
  readonly format: PostFormat;
  readonly caption: string;
  readonly hashtags: readonly string[];
}

export interface ContentStore {
  readyPieces(actor: Actor, take: number): Promise<ReadyPiece[]>;
  /** `from`/`to`: pela data de agendamento ou de publicação. */
  posts(actor: Actor, q: { statuses: readonly PostStatus[]; from?: Date; to?: Date; clientId?: string | null; platform?: SocialPlatform | null; take: number }): Promise<PostRow[]>;
  /** Clientes que o gestor de conteúdo vê: os das peças enviadas e das publicações (todos, com `client:read` ✅; o 🔒 não alarga). */
  clientOptions(actor: Actor, allClients: boolean): Promise<Option[]>;
  producers(actor: Actor): Promise<Option[]>;
  pieceFacts(actor: Actor, editJobId: string): Promise<{ id: string; title: string; clientId: string | null; ready: boolean } | null>;
  postFacts(actor: Actor, id: string): Promise<PostFacts | null>;
  createIdea(actor: Actor, p: NewPost, request: StorageRequestContext): Promise<{ id: string }>;
  schedulePiece(actor: Actor, p: NewPost & { editJobId: string; scheduledFor: Date; pieceTitle: string }, request: StorageRequestContext): Promise<{ id: string } | "conflict">;
  advancePost(actor: Actor, post: PostFacts, to: PostStatus, extra: { scheduledFor: Date | null; externalUrl: string | null }, request: StorageRequestContext): Promise<WriteOutcome>;
  updatePostText(actor: Actor, post: PostFacts, p: Omit<NewPost, "clientId">, request: StorageRequestContext): Promise<WriteOutcome>;
  setMetrics(actor: Actor, post: PostFacts, m: PostMetrics, externalUrl: string | null, request: StorageRequestContext): Promise<WriteOutcome>;
  requestPiece(actor: Actor, r: { post: PostFacts; producerId: string; title: string; description: string | null; dueAt: Date | null }, request: StorageRequestContext): Promise<{ id: string; notified: number }>;
}

export interface ContentDeps {
  readonly store: ContentStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

// ── Vistas ────────────────────────────────────────────────────────────────────────────────────

export const CONTENT_VIEW_LABEL = {
  pipeline: "Pipeline", calendario: "Calendário", metricas: "Métricas", ideias: "Ideias", relatorio: "Relatório mensal",
  // ADR-040: o papel junta o fotógrafo e o colaborador; as sessões atribuídas e o equipamento entram aqui.
  sessoes: "Sessões", equipamento: "Equipamento", trabalho: "O meu trabalho",
} as const;
export type ContentView = keyof typeof CONTENT_VIEW_LABEL;
export const CONTENT_VIEWS = Object.keys(CONTENT_VIEW_LABEL) as ContentView[];
export function parseContentView(value: unknown): ContentView {
  return typeof value === "string" && Object.hasOwn(CONTENT_VIEW_LABEL, value) ? (value as ContentView) : "pipeline";
}

const DAY_MS = 86_400_000;
const PIPELINE: readonly PostStatus[] = ["DRAFT", "IDEA", "COPY", "DESIGN", "PENDING_APPROVAL", "APPROVED", "SCHEDULED"];

// ── Leituras ──────────────────────────────────────────────────────────────────────────────────

export interface ContentPipeline {
  readonly ready: readonly ReadyPiece[] | null;
  readonly posts: readonly PostRow[];
  readonly recentlyPublished: readonly PostRow[];
  readonly clients: readonly Option[];
  readonly producers: readonly Option[] | null;
  readonly can: { create: boolean; approve: boolean; publish: boolean; request: boolean };
}

export async function loadContentPipeline(deps: ContentDeps, actor: Actor): Promise<ContentPipeline | null> {
  if (!can(actor, "post:read")) return null;
  const now = deps.clock.now();
  const create = all(actor, "post:create");
  const request = all(actor, "content:request");
  return {
    ready: create && all(actor, "post:approve") ? await deps.store.readyPieces(actor, 30) : null,
    posts: await deps.store.posts(actor, { statuses: PIPELINE, take: 150 }),
    recentlyPublished: await deps.store.posts(actor, { statuses: ["PUBLISHED"], from: new Date(now.getTime() - 14 * DAY_MS), take: 30 }),
    clients: create ? await deps.store.clientOptions(actor, all(actor, "client:read")) : [],
    producers: request ? await deps.store.producers(actor) : null,
    can: { create, approve: all(actor, "post:approve"), publish: all(actor, "post:publish"), request },
  };
}

export interface CalendarFilter {
  readonly month: Date;
  readonly clientId: string | null;
  readonly platform: SocialPlatform | null;
}

export function parseCalendarFilter(raw: { mes?: string; cliente?: string; rede?: string }, now: Date): CalendarFilter {
  return {
    month: (raw.mes ? parseMonth(raw.mes) : null) ?? monthDateOf(now),
    clientId: raw.cliente && ID.test(raw.cliente) ? raw.cliente : null,
    platform: raw.rede && (SOCIAL_PLATFORMS as readonly string[]).includes(raw.rede) ? (raw.rede as SocialPlatform) : null,
  };
}

/** Do dia 1 (DATE) ao dia 1 do mês seguinte, como instantes de Luanda. */
function monthRange(month: Date): { from: Date; to: Date } {
  const next = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1));
  return { from: new Date(month.getTime() - 3_600_000), to: new Date(next.getTime() - 3_600_000) };
}

/** Calendário editorial: agendadas e publicadas do mês, por dia (Luanda), com filtro por cliente e rede. */
export async function loadEditorialCalendar(deps: ContentDeps, actor: Actor, f: CalendarFilter) {
  if (!can(actor, "post:read")) return null;
  const { from, to } = monthRange(f.month);
  const posts = await deps.store.posts(actor, { statuses: ["SCHEDULED", "PUBLISHED"], from, to, clientId: f.clientId, platform: f.platform, take: 400 });
  const days = new Map<string, PostRow[]>();
  for (const p of posts) {
    const at = (p.status === "PUBLISHED" ? p.publishedAt : p.scheduledFor) ?? p.updatedAt;
    const key = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(at);
    days.set(key, [...(days.get(key) ?? []), p]);
  }
  return {
    filter: f,
    monthKey: monthKey(f.month),
    days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, items]) => ({
      day,
      items: items.sort((a, b) => ((a.publishedAt ?? a.scheduledFor)?.getTime() ?? 0) - ((b.publishedAt ?? b.scheduledFor)?.getTime() ?? 0)),
    })),
    total: posts.length,
    clients: await deps.store.clientOptions(actor, all(actor, "client:read")),
  };
}

/** Publicadas dos últimos 60 dias, para escrever as métricas à mão. */
export async function loadPublished(deps: ContentDeps, actor: Actor) {
  if (!can(actor, "post:read")) return null;
  const now = deps.clock.now();
  const rows = await deps.store.posts(actor, { statuses: ["PUBLISHED"], from: new Date(now.getTime() - 60 * DAY_MS), take: 100 });
  return { rows, canEdit: all(actor, "post:publish") };
}

/** Banco de ideias e hashtags mais usadas por cliente (das publicações dos últimos 6 meses). */
export async function loadIdeas(deps: ContentDeps, actor: Actor) {
  if (!can(actor, "post:read")) return null;
  const now = deps.clock.now();
  const ideas = await deps.store.posts(actor, { statuses: ["DRAFT", "IDEA"], take: 100 });
  const used = await deps.store.posts(actor, { statuses: ["APPROVED", "SCHEDULED", "PUBLISHED"], from: new Date(now.getTime() - 183 * DAY_MS), take: 500 });
  const byClient = new Map<string, { name: string; posts: PostRow[] }>();
  for (const p of used) {
    const key = p.client?.id ?? "";
    const entry = byClient.get(key) ?? { name: p.client?.name ?? "Sem cliente", posts: [] };
    entry.posts.push(p);
    byClient.set(key, entry);
  }
  const hashtags = [...byClient.values()].map((c) => ({ client: c.name, tags: topHashtags(c.posts, 12) })).filter((c) => c.tags.length > 0).sort((a, b) => a.client.localeCompare(b.client));
  return { ideas, hashtags, canCreate: all(actor, "post:create") };
}

export interface MonthlyReport {
  readonly month: Date;
  readonly monthKey: string;
  readonly clients: readonly {
    readonly client: string;
    readonly posts: readonly PostRow[];
    readonly totals: PostMetrics;
    readonly engagementPct: number | null;
    readonly byPlatform: readonly { platform: SocialPlatform; count: number }[];
  }[];
  readonly totals: PostMetrics & { readonly count: number; readonly engagementPct: number | null };
}

/** Relatório mensal: as publicadas do mês, por cliente, com as métricas somadas. */
export async function loadMonthlyReport(deps: ContentDeps, actor: Actor, rawMonth: string | undefined, clientId: string | null): Promise<MonthlyReport | null> {
  if (!can(actor, "post:read")) return null;
  const month = (rawMonth ? parseMonth(rawMonth) : null) ?? monthDateOf(deps.clock.now());
  const { from, to } = monthRange(month);
  const posts = await deps.store.posts(actor, { statuses: ["PUBLISHED"], from, to, clientId, take: 500 });
  const groups = new Map<string, PostRow[]>();
  for (const p of posts) groups.set(p.client?.name ?? "Sem cliente", [...(groups.get(p.client?.name ?? "Sem cliente") ?? []), p]);
  const totals = sumMetrics(posts);
  return {
    month,
    monthKey: monthKey(month),
    clients: [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([client, rows]) => {
      const t = sumMetrics(rows);
      const platforms = new Map<SocialPlatform, number>();
      for (const r of rows) platforms.set(r.platform, (platforms.get(r.platform) ?? 0) + 1);
      return {
        client, posts: rows, totals: t, engagementPct: engagementPct(t.engagements, t.reach),
        byPlatform: [...platforms].map(([platform, count]) => ({ platform, count })).sort((a, b) => b.count - a.count),
      };
    }),
    totals: { ...totals, count: posts.length, engagementPct: engagementPct(totals.engagements, totals.reach) },
  };
}

// ── Escritas ──────────────────────────────────────────────────────────────────────────────────

const captionField = z.string().trim().min(3, "Escreva o texto (pelo menos 3 caracteres).").max(CONTENT_LIMITS.caption, `Até ${CONTENT_LIMITS.caption} caracteres.`).refine(noTags, "Sem os sinais < e >.");

export const postSchema = z.object({
  clientId: z.string().trim().refine((v) => v === "" || ID.test(v), "Escolha o cliente da lista.").transform((v) => (v ? v : null)),
  platform: z.enum(SOCIAL_PLATFORMS, { error: "Escolha a rede." }),
  format: z.enum(POST_FORMATS, { error: "Escolha o formato." }),
  caption: captionField,
  hashtags: z.string().max(2000),
});

async function postBody(deps: ContentDeps, actor: Actor, raw: FormInput<typeof postSchema>): Promise<NewPost | BusinessResult<never>> {
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const tags = parseHashtags(parsed.data.hashtags);
  if (!tags.ok) return invalid(tags.message);
  if (parsed.data.clientId) {
    const clients = await deps.store.clientOptions(actor, all(actor, "client:read"));
    if (!clients.some((c) => c.id === parsed.data.clientId)) return invalid("Escolha o cliente da lista.");
  }
  return { clientId: parsed.data.clientId, platform: parsed.data.platform, format: parsed.data.format, caption: parsed.data.caption, hashtags: tags.tags };
}

const isFailure = (v: unknown): v is BusinessResult<never> => typeof v === "object" && v !== null && "ok" in v;

export async function createIdea(deps: ContentDeps, actor: Actor, raw: FormInput<typeof postSchema>, request: StorageRequestContext): Promise<BusinessResult<{ id: string }>> {
  if (!all(actor, "post:create")) return FORBIDDEN;
  const blocked = await limited(deps.limiter, actor, "content", "write");
  if (blocked) return blocked;
  const body = await postBody(deps, actor, raw);
  if (isFailure(body)) return body;
  return { ok: true, ...(await deps.store.createIdea(actor, body, request)) };
}

/** Agendar uma peça aprovada (Fase 6): nasce já agendada, ligada à peça; quem agenda fica como quem aprovou. */
export async function schedulePiece(
  deps: ContentDeps, actor: Actor, raw: FormInput<typeof postSchema> & { editJobId: string; scheduledFor: string }, request: StorageRequestContext,
): Promise<BusinessResult<{ id: string }>> {
  if (!all(actor, "post:create") || !all(actor, "post:approve") || !all(actor, "post:publish")) return FORBIDDEN;
  if (!ID.test(raw.editJobId)) return NOT_FOUND;
  const at = fromLuandaLocal(raw.scheduledFor);
  if (!at) return invalid("Indique a data e a hora da publicação.");
  if (at <= deps.clock.now()) return invalid("Agende para uma data futura.");
  if (at.getTime() > deps.clock.now().getTime() + 366 * DAY_MS) return invalid("Agende para os próximos 12 meses.");
  const blocked = await limited(deps.limiter, actor, "content", "write");
  if (blocked) return blocked;
  const piece = await deps.store.pieceFacts(actor, raw.editJobId);
  if (!piece) return NOT_FOUND;
  if (!piece.ready) return CONFLICT;
  const body = await postBody(deps, actor, { ...raw, clientId: raw.clientId || piece.clientId || "" });
  if (isFailure(body)) return body;
  const r = await deps.store.schedulePiece(actor, { ...body, editJobId: piece.id, scheduledFor: at, pieceTitle: piece.title }, request);
  return r === "conflict" ? CONFLICT : { ok: true, id: r.id };
}

async function postOf(deps: ContentDeps, actor: Actor, id: string): Promise<PostFacts | null> {
  return ID.test(id) ? deps.store.postFacts(actor, id) : null;
}

/** Mudar de etapa. Agendar leva a data (futura); publicar, opcionalmente, o endereço público. */
export async function advancePost(
  deps: ContentDeps, actor: Actor, id: string, raw: { to: string; scheduledFor: string; externalUrl: string }, request: StorageRequestContext,
): Promise<BusinessResult<{ status: PostStatus }>> {
  if (!can(actor, "post:read")) return FORBIDDEN;
  if (!isPostStatus(raw.to)) return invalid("Escolha uma etapa da lista.");
  const to = raw.to;
  if (!all(actor, postTransitionPermission(to))) return FORBIDDEN;
  let scheduledFor: Date | null = null;
  if (to === "SCHEDULED") {
    scheduledFor = fromLuandaLocal(raw.scheduledFor);
    if (!scheduledFor) return invalid("Indique a data e a hora da publicação.");
    if (scheduledFor <= deps.clock.now()) return invalid("Agende para uma data futura.");
  }
  const url = raw.externalUrl.trim();
  if (url && (to !== "PUBLISHED" || !/^https:\/\/[^\s<>"]{3,490}$/.test(url))) return invalid("O endereço público começa por https:// (até 500 caracteres).");
  const blocked = await limited(deps.limiter, actor, "content", "write");
  if (blocked) return blocked;
  const post = await postOf(deps, actor, id);
  if (!post) return NOT_FOUND;
  if (!postTransitions(post.status).includes(to)) return CONFLICT;
  const r = await deps.store.advancePost(actor, post, to, { scheduledFor: scheduledFor ?? (to === "APPROVED" ? null : post.scheduledFor), externalUrl: url || null }, request);
  return r === "ok" ? { ok: true, status: to } : CONFLICT;
}

/** Rever o texto, a rede e o formato: só antes da aprovação. */
export async function updatePostText(
  deps: ContentDeps, actor: Actor, id: string, raw: Omit<FormInput<typeof postSchema>, "clientId">, request: StorageRequestContext,
): Promise<BusinessResult> {
  if (!all(actor, "post:create")) return FORBIDDEN;
  const blocked = await limited(deps.limiter, actor, "content", "write");
  if (blocked) return blocked;
  const post = await postOf(deps, actor, id);
  if (!post) return NOT_FOUND;
  if (!postIsDraft(post.status)) return CONFLICT;
  const body = await postBody(deps, actor, { ...raw, clientId: "" });
  if (isFailure(body)) return body;
  return (await deps.store.updatePostText(actor, post, { platform: body.platform, format: body.format, caption: body.caption, hashtags: body.hashtags }, request)) === "ok" ? { ok: true } : CONFLICT;
}

export async function setPostMetrics(
  deps: ContentDeps, actor: Actor, id: string, raw: Record<keyof PostMetrics, string> & { externalUrl: string }, request: StorageRequestContext,
): Promise<BusinessResult> {
  if (!all(actor, "post:publish")) return FORBIDDEN;
  const m = {} as Record<keyof PostMetrics, number>;
  for (const k of METRIC_FIELDS) {
    const v = parseCount(raw[k]);
    if (v === null) return invalid("As métricas são números inteiros, de 0 para cima.");
    m[k] = v;
  }
  if (m.reach > m.impressions && m.impressions > 0) return invalid("O alcance não passa das impressões.");
  const url = raw.externalUrl.trim();
  if (url && !/^https:\/\/[^\s<>"]{3,490}$/.test(url)) return invalid("O endereço público começa por https:// (até 500 caracteres).");
  const blocked = await limited(deps.limiter, actor, "content", "write");
  if (blocked) return blocked;
  const post = await postOf(deps, actor, id);
  if (!post) return NOT_FOUND;
  if (post.status !== "PUBLISHED") return CONFLICT;
  return (await deps.store.setMetrics(actor, post, m, url || null, request)) === "ok" ? { ok: true } : CONFLICT;
}

export const pieceRequestSchema = z.object({
  postId: z.string().trim().regex(ID, "Escolha a publicação."),
  producerId: z.string().trim().regex(ID, "Escolha o produtor."),
  title: z.string().trim().min(3, "Escreva o que é preciso (pelo menos 3 caracteres).").max(CONTENT_LIMITS.requestTitle, `Até ${CONTENT_LIMITS.requestTitle} caracteres.`).refine(noTags, "Sem os sinais < e >."),
  description: z.string().trim().max(CONTENT_LIMITS.requestDescription, `Até ${CONTENT_LIMITS.requestDescription} caracteres.`).refine(noTags, "Sem os sinais < e >.").transform((v) => (v ? v : null)),
  due: z.string().trim().refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida."),
});

/** Pedir uma peça ao Produtor, a partir de uma publicação em curso: vira uma tarefa dele (que a pode reatribuir). */
export async function requestPiece(deps: ContentDeps, actor: Actor, raw: FormInput<typeof pieceRequestSchema>, request: StorageRequestContext): Promise<BusinessResult<{ notified: number }>> {
  if (!all(actor, "content:request") || !can(actor, "post:read")) return FORBIDDEN;
  const parsed = pieceRequestSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const d = parsed.data;
  let dueAt: Date | null = null;
  if (d.due) {
    dueAt = fromLuandaLocal(`${d.due}T18:00`);
    if (!dueAt || dueAt.getTime() < luandaDay(deps.clock.now()).start.getTime()) return invalid("O prazo é hoje ou depois.");
  }
  const blocked = await limited(deps.limiter, actor, "content", "write");
  if (blocked) return blocked;
  const post = await postOf(deps, actor, d.postId);
  if (!post) return NOT_FOUND;
  if (!postIsOpen(post.status)) return CONFLICT;
  const producers = await deps.store.producers(actor);
  if (!producers.some((p) => p.id === d.producerId)) return invalid("Escolha um produtor activo da lista.");
  const r = await deps.store.requestPiece(actor, { post, producerId: d.producerId, title: d.title, description: d.description, dueAt }, request);
  return { ok: true, notified: r.notified };
}

/** Envia ao titular o resumo do relatório mensal (sem valores financeiros: não os há aqui). */
export async function sendContentReport(deps: ContentDeps, work: WorkDeps, actor: Actor, rawMonth: string): Promise<BusinessResult<{ notified: number }>> {
  if (!can(actor, "post:read")) return FORBIDDEN;
  const report = await loadMonthlyReport(deps, actor, rawMonth, null);
  if (!report) return FORBIDDEN;
  const fmt = (n: number) => n.toLocaleString("pt-AO");
  const lines = [
    `Relatório de conteúdo: ${report.monthKey}`,
    `• Publicações: ${report.totals.count}; alcance ${fmt(report.totals.reach)}; interacções ${fmt(report.totals.engagements)}; taxa de interacção ${report.totals.engagementPct === null ? "—" : `${report.totals.engagementPct} %`}.`,
    ...report.clients.map((c) => `• ${c.client}: ${c.posts.length} (${c.byPlatform.map((p) => `${PLATFORM_LABEL[p.platform]} ${p.count}`).join(", ")}); alcance ${fmt(c.totals.reach)}; interacções ${fmt(c.totals.engagements)}.`),
    "As métricas foram introduzidas à mão a partir das redes.",
  ];
  const r = await reportToOwner(work, actor, { kind: "UPDATE", urgent: false, message: lines.join("\n").slice(0, 4000), attachmentFileId: null });
  if (!r.ok) return r.code === "invalid" ? invalid(r.message) : r.code === "rate_limited" ? r : FORBIDDEN;
  return { ok: true, notified: r.notified };
}
