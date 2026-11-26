// Painel do Gestor de conteúdo (ADR-036 N6): peças aprovadas prontas a agendar, publicações por etapa (Ideia → Copy →
// Design/Vídeo → Aprovação → Aprovada → Agendada → Publicada), calendário editorial, métricas escritas à mão, banco de
// ideias com as hashtags mais usadas e o relatório mensal. Nada se publica nas redes a partir daqui. Sem valores
// financeiros. Componentes de servidor; formulários em server actions, sem JavaScript obrigatório.
import type { Option } from "@/application/panels/business-common";
import type { ContentPipeline, MonthlyReport, PostRow, ReadyPiece } from "@/application/panels/content";
import {
  CONTENT_LIMITS, FORMAT_LABEL, METRIC_FIELDS, METRIC_LABEL, PLATFORM_LABEL, POST_FORMATS, POST_STATUS_LABEL, type PostStatus, SOCIAL_PLATFORMS,
  type SocialPlatform, engagementPct, postIsDraft, postRank, postIsOpen, postTransitionPermission, postTransitions,
} from "@/domain/panels/business";
import { toLuandaLocal } from "@/domain/panels/production";
import type { FormState } from "../../_lib/form";
import { ActionForm } from "../action-form";
import { Submit } from "../submit";
import { Icon } from "./Icon";
import { control, dueLabel, smallButton } from "./member";
import { DataTable, EmptyState, KpiCard, PanelCard, StatusPill, type Tone } from "./primitives";

type Action = (state: FormState, form: FormData) => Promise<FormState>;
export type PostCan = ContentPipeline["can"];

const LUANDA = "Africa/Luanda";
const dayTime = (d: Date) => new Intl.DateTimeFormat("pt-AO", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: LUANDA }).format(d);
const hourOnly = (d: Date) => new Intl.DateTimeFormat("pt-AO", { hour: "2-digit", minute: "2-digit", timeZone: LUANDA }).format(d);
const dayHeading = (key: string) => new Intl.DateTimeFormat("pt-AO", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`));
const monthLabel = (d: Date) => new Intl.DateTimeFormat("pt-AO", { month: "long", year: "numeric", timeZone: "UTC" }).format(d);
const count = (n: number) => n.toLocaleString("pt-AO");
const fieldLabel = "flex flex-col gap-1 text-body-sm text-on-surface-variant";
const Back = ({ vista }: { vista: string }) => <input type="hidden" name="vista" value={vista} />;

const STATUS_TONE: Record<PostStatus, Tone> = {
  DRAFT: "neutral", IDEA: "neutral", COPY: "accent", DESIGN: "accent", PENDING_APPROVAL: "warning", APPROVED: "success", SCHEDULED: "success",
  PUBLISHED: "success", FAILED: "danger", ARCHIVED: "neutral",
};
const STAGES: readonly { label: string; statuses: readonly PostStatus[] }[] = [
  { label: "Ideia", statuses: ["DRAFT", "IDEA"] },
  { label: "Copy", statuses: ["COPY"] },
  { label: "Design/Vídeo", statuses: ["DESIGN"] },
  { label: "Aprovação", statuses: ["PENDING_APPROVAL"] },
  { label: "Aprovada", statuses: ["APPROVED"] },
  { label: "Agendada", statuses: ["SCHEDULED"] },
];
/** O texto do botão para cada destino: para a frente, o passo; para trás, «Voltar a …». */
const MOVE_LABEL: Partial<Record<PostStatus, string>> = {
  IDEA: "Marcar como ideia", COPY: "Passar a Copy", DESIGN: "Passar a Design/Vídeo", PENDING_APPROVAL: "Pedir aprovação", APPROVED: "Aprovar",
  SCHEDULED: "Agendar", PUBLISHED: "Marcar como publicada", ARCHIVED: "Arquivar",
};
function moveLabel(from: PostStatus, to: PostStatus): string {
  if (from === "SCHEDULED" && to === "APPROVED") return "Desagendar";
  const back = to !== "ARCHIVED" && (postRank(to) ?? 0) < (postRank(from) ?? 0);
  return back ? `Voltar a ${POST_STATUS_LABEL[to]}` : (MOVE_LABEL[to] ?? POST_STATUS_LABEL[to]);
}

function allowed(can: PostCan, to: PostStatus): boolean {
  const p = postTransitionPermission(to);
  return p === "post:create" ? can.create : p === "post:approve" ? can.approve : can.publish;
}

/** Rede, formato e texto: os mesmos campos ao criar, agendar e rever. */
function PostFields({ post, clients }: { post?: PostRow; clients?: readonly Option[] | undefined }) {
  return (
    <>
      {clients ? (
        <label className={fieldLabel}>
          Cliente
          <select name="clientId" defaultValue="" className={control}>
            <option value="">Sem cliente (da casa)</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
      ) : null}
      <label className={fieldLabel}>
        Rede
        <select name="platform" required defaultValue={post?.platform ?? "INSTAGRAM"} className={control}>
          {SOCIAL_PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}
        </select>
      </label>
      <label className={fieldLabel}>
        Formato
        <select name="format" required defaultValue={post?.format ?? "IMAGE"} className={control}>
          {POST_FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
        </select>
      </label>
      <label className={`${fieldLabel} md:col-span-2`}>
        Texto
        <textarea name="caption" required minLength={3} maxLength={CONTENT_LIMITS.caption} rows={3} defaultValue={post?.caption ?? ""} className={control} />
      </label>
      <label className={`${fieldLabel} md:col-span-2`}>
        Hashtags (separadas por espaço; até {CONTENT_LIMITS.hashtags})
        <input name="hashtags" maxLength={2000} autoComplete="off" defaultValue={post?.hashtags.join(" ") ?? ""} placeholder="#luanda #marca" className={control} />
      </label>
    </>
  );
}

// ── Peças prontas ─────────────────────────────────────────────────────────────────────────────

export function ReadyPieces({ pieces, clients, now, action, vista }: { pieces: readonly ReadyPiece[]; clients: readonly Option[]; now: Date; action: Action; vista: string }) {
  return (
    <PanelCard
      title="Peças aprovadas prontas a agendar"
      description="O que a edição enviou como aprovado. Agendar cria a publicação já agendada e ligada à peça."
      action={<StatusPill tone={pieces.length ? "warning" : "success"}>{pieces.length ? `${pieces.length} por agendar` : "Nada pendente"}</StatusPill>}
    >
      {pieces.length === 0 ? (
        <EmptyState icon="video" title="Nenhuma peça por agendar" description="Quando a edição enviar uma versão aprovada, aparece aqui e recebe um aviso." />
      ) : (
        <ul className="flex flex-col gap-3">
          {pieces.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-label-ui text-on-surface">{p.title}</p>
                <StatusPill tone="accent">{p.format}</StatusPill>
              </div>
              <p className="text-xs text-on-surface-variant">{[p.project, p.client?.name].filter(Boolean).join(" · ")} · enviada {dueLabel(p.sentToContentAt, now)}</p>
              <details className="text-body-sm">
                <summary className={`${smallButton} cursor-pointer list-none`}><Icon name="calendar" className="size-4" /> Agendar publicação</summary>
                <ActionForm action={action} className="mt-3 grid gap-3 md:grid-cols-2">
                  <Back vista={vista} />
                  <input type="hidden" name="editJobId" value={p.id} />
                  <PostFields clients={p.client ? undefined : clients} />
                  {p.client ? <input type="hidden" name="clientId" value={p.client.id} /> : null}
                  <label className={fieldLabel}>
                    Data e hora
                    <input type="datetime-local" name="scheduledFor" required min={toLuandaLocal(now)} className={control} />
                  </label>
                  <div className="md:col-span-2"><Submit>Agendar</Submit></div>
                </ActionForm>
              </details>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

export function NewIdeaForm({ clients, action, vista }: { clients: readonly Option[]; action: Action; vista: string }) {
  return (
    <details className="group w-full rounded-xl border border-primary/40 bg-surface-low/80 open:p-4 sm:open:p-5">
      <summary className="btn-prestige inline-flex min-h-11 cursor-pointer list-none items-center gap-2 px-5 py-2.5 text-sm font-semibold group-open:mb-4">
        <Icon name="tasks" className="size-4" /> Nova ideia
      </summary>
      <ActionForm action={action} className="grid gap-3 md:grid-cols-2">
        <Back vista={vista} />
        <PostFields clients={clients} />
        <div className="md:col-span-2"><Submit>Guardar ideia</Submit></div>
      </ActionForm>
    </details>
  );
}

// ── Pipeline de publicações ───────────────────────────────────────────────────────────────────

export interface PostActions {
  readonly advance: Action;
  readonly update: Action;
  readonly request: Action;
}

export function PostPipeline(props: { posts: readonly PostRow[]; can: PostCan; producers: readonly Option[] | null; now: Date; actions: PostActions; vista: string }) {
  const { posts, can, producers, now, actions, vista } = props;
  return (
    <PanelCard title="Publicações por etapa" description="Da ideia ao agendamento. Depois de aprovada, o texto já não muda; para o rever, volte a uma etapa anterior antes de aprovar.">
      {posts.length === 0 ? (
        <EmptyState icon="tasks" title="Ainda não há publicações em curso" description={can.create ? "Comece por uma ideia ou agende uma peça aprovada." : undefined} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {STAGES.map((stage) => {
            const rows = posts.filter((p) => stage.statuses.includes(p.status));
            return (
              <section key={stage.label} aria-label={`${stage.label}: ${rows.length}`} className="flex min-w-0 flex-col gap-2">
                <h3 className="flex items-center justify-between gap-2 text-label-ui text-on-surface">
                  {stage.label}
                  <span className="rounded-full bg-surface-high px-2 text-xs tabular-nums text-on-surface-variant">{rows.length}</span>
                </h3>
                {rows.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-outline-variant px-3 py-4 text-center text-body-sm text-on-surface-variant">Vazio</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {rows.map((p) => <li key={p.id}><PostCard post={p} can={can} producers={producers} now={now} actions={actions} vista={vista} /></li>)}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </PanelCard>
  );
}

function PostCard({ post, can, producers, now, actions, vista }: { post: PostRow; can: PostCan; producers: readonly Option[] | null; now: Date; actions: PostActions; vista: string }) {
  const moves = postTransitions(post.status).filter((to) => allowed(can, to));
  return (
    <article className="flex flex-col gap-2 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill tone={STATUS_TONE[post.status]}>{POST_STATUS_LABEL[post.status]}</StatusPill>
        <span className="text-xs text-on-surface-variant">{PLATFORM_LABEL[post.platform]} · {FORMAT_LABEL[post.format]}</span>
      </div>
      <p className="line-clamp-3 text-body-sm text-on-surface">{post.caption}</p>
      <p className="text-xs text-on-surface-variant">
        {[post.client?.name ?? "Da casa", post.piece ? `peça «${post.piece}»` : null, post.scheduledFor ? `agendada ${dayTime(post.scheduledFor)}` : null].filter(Boolean).join(" · ")}
      </p>
      {post.openRequests > 0 ? <p className="text-xs text-warning">{post.openRequests === 1 ? "1 pedido de peça em curso" : `${post.openRequests} pedidos de peça em curso`}</p> : null}
      {moves.length > 0 ? (
        <ActionForm action={actions.advance} className="flex flex-col gap-2">
          <Back vista={vista} />
          <input type="hidden" name="postId" value={post.id} />
          {moves.includes("SCHEDULED") ? (
            <label className="flex flex-col gap-1 text-xs text-on-surface-variant">
              Data e hora (para agendar)
              <input type="datetime-local" name="scheduledFor" min={toLuandaLocal(now)} className={control} />
            </label>
          ) : null}
          {moves.includes("PUBLISHED") ? (
            <label className="flex flex-col gap-1 text-xs text-on-surface-variant">
              Endereço público (opcional, ao marcar como publicada)
              <input type="url" name="externalUrl" maxLength={500} placeholder="https://" autoComplete="off" className={control} />
            </label>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {moves.map((to, i) => (
              <button
                key={to} type="submit" name="to" value={to}
                className={to === "ARCHIVED"
                  ? "min-h-11 rounded-full border border-outline-variant px-4 text-sm text-on-surface-variant hover:bg-surface-high"
                  : i === 0 ? "btn-prestige min-h-11 px-4 text-sm font-semibold" : "min-h-11 rounded-full border border-outline-variant px-4 text-sm text-on-surface hover:bg-surface-high"}
              >
                {moveLabel(post.status, to)}
              </button>
            ))}
          </div>
        </ActionForm>
      ) : null}
      {can.create && postIsDraft(post.status) ? (
        <details className="text-body-sm">
          <summary className="cursor-pointer text-on-surface-variant hover:text-on-surface">Rever o texto</summary>
          <ActionForm action={actions.update} className="mt-2 grid gap-2">
            <Back vista={vista} />
            <input type="hidden" name="postId" value={post.id} />
            <PostFields post={post} />
            <div><Submit variant="ghost">Guardar</Submit></div>
          </ActionForm>
        </details>
      ) : null}
      {producers && postIsOpen(post.status) ? (
        <details className="text-body-sm">
          <summary className="cursor-pointer text-on-surface-variant hover:text-on-surface">Pedir peça ao Produtor</summary>
          {producers.length === 0 ? (
            <p className="mt-2 text-on-surface-variant">Ainda não há produtor activo para receber o pedido.</p>
          ) : (
            <ActionForm action={actions.request} className="mt-2 grid gap-2">
              <Back vista={vista} />
              <input type="hidden" name="postId" value={post.id} />
              <label className={fieldLabel}>
                Produtor
                <select name="producerId" required className={control}>
                  {producers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
              <label className={fieldLabel}>
                O que é preciso
                <input name="title" required minLength={3} maxLength={CONTENT_LIMITS.requestTitle} autoComplete="off" className={control} />
              </label>
              <label className={fieldLabel}>
                Detalhes (opcional)
                <textarea name="description" rows={2} maxLength={CONTENT_LIMITS.requestDescription} className={control} />
              </label>
              <label className={fieldLabel}>
                Prazo (opcional)
                <input type="date" name="due" className={control} />
              </label>
              <p className="text-xs text-on-surface-variant">Vira uma tarefa do produtor, que decide quem a faz.</p>
              <div><Submit variant="ghost">Pedir</Submit></div>
            </ActionForm>
          )}
        </details>
      ) : null}
    </article>
  );
}

export function RecentlyPublished({ rows }: { rows: readonly PostRow[] }) {
  return (
    <PanelCard title="Publicadas nos últimos 14 dias" description="Escreva as métricas em «Métricas».">
      <DataTable
        caption="Publicadas recentemente"
        rows={rows}
        rowKey={(p) => p.id}
        empty={<EmptyState icon="check" title="Nada publicado nos últimos 14 dias" />}
        columns={[
          { key: "post", header: "Publicação", primary: true, cell: (p) => <span className="flex flex-col"><span className="line-clamp-1">{p.caption}</span><span className="text-xs text-on-surface-variant">{PLATFORM_LABEL[p.platform]} · {p.client?.name ?? "Da casa"}</span></span> },
          { key: "at", header: "Publicada", cell: (p) => (p.publishedAt ? dayTime(p.publishedAt) : "—") },
          { key: "reach", header: "Alcance", align: "right", cell: (p) => count(p.reach) },
        ]}
      />
    </PanelCard>
  );
}

// ── Calendário editorial ──────────────────────────────────────────────────────────────────────

export function EditorialCalendar(props: {
  base: string; monthKey: string; month: Date; clientId: string | null; platform: SocialPlatform | null; clients: readonly Option[];
  days: readonly { day: string; items: readonly PostRow[] }[]; total: number;
}) {
  const { base, monthKey, month, clientId, platform, clients, days, total } = props;
  return (
    <PanelCard title={`Calendário editorial: ${monthLabel(month)}`} description="Agendadas e publicadas do mês, por dia (hora de Luanda).">
      <form method="get" action={base} className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
        <input type="hidden" name="vista" value="calendario" />
        <label className={fieldLabel}>
          Mês
          <input type="month" name="mes" defaultValue={monthKey} className={control} />
        </label>
        <label className={fieldLabel}>
          Cliente
          <select name="cliente" defaultValue={clientId ?? ""} className={control}>
            <option value="">Todos</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label className={fieldLabel}>
          Rede
          <select name="rede" defaultValue={platform ?? ""} className={control}>
            <option value="">Todas</option>
            {SOCIAL_PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}
          </select>
        </label>
        <div><button type="submit" className={smallButton}>Filtrar</button></div>
      </form>
      {total === 0 ? (
        <EmptyState icon="calendar" title="Nada agendado nem publicado neste mês" description="Com estes filtros, não há publicações." />
      ) : (
        <ol className="flex flex-col gap-4">
          {days.map((d) => (
            <li key={d.day} className="flex flex-col gap-2">
              <h3 className="text-label-ui text-on-surface first-letter:uppercase">{dayHeading(d.day)}</h3>
              <ul className="flex flex-col gap-2">
                {d.items.map((p) => {
                  const at = p.status === "PUBLISHED" ? p.publishedAt : p.scheduledFor;
                  return (
                    <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-outline-variant/60 bg-surface-container/60 px-3 py-2">
                      <span className="w-12 text-body-sm tabular-nums text-on-surface">{at ? hourOnly(at) : "—"}</span>
                      <StatusPill tone={STATUS_TONE[p.status]}>{POST_STATUS_LABEL[p.status]}</StatusPill>
                      <span className="min-w-0 flex-1 truncate text-body-sm text-on-surface">{p.caption}</span>
                      <span className="text-xs text-on-surface-variant">{PLATFORM_LABEL[p.platform]} · {p.client?.name ?? "Da casa"}</span>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </PanelCard>
  );
}

// ── Métricas ──────────────────────────────────────────────────────────────────────────────────

export function PublishedMetrics({ rows, canEdit, action, vista }: { rows: readonly PostRow[]; canEdit: boolean; action: Action; vista: string }) {
  return (
    <PanelCard title="Métricas das publicadas" description="Últimos 60 dias. Copie os números das redes; o alcance não passa das impressões. Taxa de interacção = interacções ÷ alcance.">
      {rows.length === 0 ? (
        <EmptyState icon="chart" title="Nada publicado nos últimos 60 dias" />
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((p) => {
            const rate = engagementPct(p.engagements, p.reach);
            return (
              <li key={p.id} className="flex flex-col gap-2 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-on-surface-variant">{PLATFORM_LABEL[p.platform]} · {p.client?.name ?? "Da casa"}{p.publishedAt ? ` · ${dayTime(p.publishedAt)}` : ""}</span>
                  <StatusPill tone="accent">{rate === null ? "Sem alcance" : `${rate.toLocaleString("pt-AO")} % de interacção`}</StatusPill>
                </div>
                <p className="line-clamp-2 text-body-sm text-on-surface">{p.caption}</p>
                {p.externalUrl ? <a href={p.externalUrl} rel="noopener noreferrer nofollow" target="_blank" className="break-all text-xs text-primary underline">{p.externalUrl}</a> : null}
                {canEdit ? (
                  <ActionForm action={action} className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                    <Back vista={vista} />
                    <input type="hidden" name="postId" value={p.id} />
                    {METRIC_FIELDS.map((k) => (
                      <label key={k} className="flex flex-col gap-1 text-xs text-on-surface-variant">
                        {METRIC_LABEL[k]}
                        <input name={k} inputMode="numeric" defaultValue={String(p[k])} autoComplete="off" className={control} />
                      </label>
                    ))}
                    <label className="col-span-2 flex flex-col gap-1 text-xs text-on-surface-variant sm:col-span-3 lg:col-span-4">
                      Endereço público
                      <input type="url" name="externalUrl" maxLength={500} defaultValue={p.externalUrl ?? ""} placeholder="https://" autoComplete="off" className={control} />
                    </label>
                    <div className="col-span-2 self-end"><Submit variant="ghost">Guardar métricas</Submit></div>
                  </ActionForm>
                ) : (
                  <dl className="grid grid-cols-3 gap-2 text-xs sm:grid-cols-6">
                    {METRIC_FIELDS.map((k) => <div key={k}><dt className="text-on-surface-variant">{METRIC_LABEL[k]}</dt><dd className="tabular-nums text-on-surface">{count(p[k])}</dd></div>)}
                  </dl>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </PanelCard>
  );
}

// ── Ideias e hashtags ─────────────────────────────────────────────────────────────────────────

export function IdeasBank({ ideas, hashtags }: { ideas: readonly PostRow[]; hashtags: readonly { client: string; tags: readonly { tag: string; count: number }[] }[] }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <PanelCard title="Banco de ideias" description="Ideias ainda por trabalhar. Para as levar a Copy, use o «Pipeline».">
        {ideas.length === 0 ? (
          <EmptyState icon="tasks" title="Ainda não há ideias guardadas" />
        ) : (
          <ul className="flex flex-col gap-2">
            {ideas.map((p) => (
              <li key={p.id} className="flex flex-col gap-1 rounded-xl border border-outline-variant/60 bg-surface-container/60 p-3">
                <p className="text-body-sm text-on-surface">{p.caption}</p>
                <p className="text-xs text-on-surface-variant">{PLATFORM_LABEL[p.platform]} · {FORMAT_LABEL[p.format]} · {p.client?.name ?? "Da casa"} · de {p.createdBy}</p>
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
      <PanelCard title="Hashtags mais usadas" description="Por cliente, nas publicações aprovadas, agendadas e publicadas dos últimos 6 meses.">
        {hashtags.length === 0 ? (
          <EmptyState icon="chart" title="Ainda sem hashtags em publicações aprovadas" />
        ) : (
          <ul className="flex flex-col gap-3">
            {hashtags.map((c) => (
              <li key={c.client} className="flex flex-col gap-2">
                <p className="text-label-ui text-on-surface">{c.client}</p>
                <ul className="flex flex-wrap gap-1.5">
                  {c.tags.map((t) => <li key={t.tag} className="rounded-full bg-surface-high px-2.5 py-0.5 text-xs text-on-surface">{t.tag} <span className="tabular-nums text-on-surface-variant">{t.count}</span></li>)}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
    </div>
  );
}

// ── Relatório mensal ──────────────────────────────────────────────────────────────────────────

export function MonthlyReportView({ report, base, send }: { report: MonthlyReport; base: string; send: Action }) {
  const t = report.totals;
  return (
    <div className="flex flex-col gap-6">
      <PanelCard title={`Relatório mensal: ${monthLabel(report.month)}`} description="As publicadas do mês, por cliente, com as métricas escritas à mão. Para imprimir, use «Imprimir» do navegador.">
        <div className="flex flex-wrap items-end gap-3 print:hidden">
          <form method="get" action={base} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="vista" value="relatorio" />
            <label className={fieldLabel}>
              Mês
              <input type="month" name="mes" defaultValue={report.monthKey} className={control} />
            </label>
            <button type="submit" className={smallButton}>Ver</button>
          </form>
          <ActionForm action={send} className="flex items-end">
            <input type="hidden" name="month" value={report.monthKey} />
            <Submit variant="ghost">Enviar ao Titular</Submit>
          </ActionForm>
        </div>
        <section aria-label="Totais do mês" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard label="Publicações" value={count(t.count)} />
          <KpiCard label="Alcance" value={count(t.reach)} />
          <KpiCard label="Interacções" value={count(t.engagements)} />
          <KpiCard label="Taxa de interacção" value={t.engagementPct === null ? "—" : `${t.engagementPct.toLocaleString("pt-AO")} %`} />
        </section>
      </PanelCard>
      {report.clients.length === 0 ? (
        <EmptyState icon="chart" title="Nada publicado neste mês" description="O relatório enche-se à medida que as publicações são marcadas como publicadas." />
      ) : (
        report.clients.map((c) => (
          <PanelCard key={c.client} title={c.client} description={c.byPlatform.map((p) => `${PLATFORM_LABEL[p.platform]}: ${p.count}`).join(" · ")}>
            <DataTable
              caption={`Publicações de ${c.client}`}
              rows={c.posts}
              rowKey={(p) => p.id}
              empty={null}
              columns={[
                { key: "post", header: "Publicação", primary: true, cell: (p) => <span className="flex flex-col"><span className="line-clamp-1">{p.caption}</span><span className="text-xs text-on-surface-variant">{PLATFORM_LABEL[p.platform]}{p.publishedAt ? ` · ${dayTime(p.publishedAt)}` : ""}</span></span> },
                { key: "reach", header: "Alcance", align: "right", cell: (p) => count(p.reach) },
                { key: "imp", header: "Impressões", align: "right", cell: (p) => count(p.impressions) },
                { key: "eng", header: "Interacções", align: "right", cell: (p) => count(p.engagements) },
                { key: "clicks", header: "Cliques", align: "right", cell: (p) => count(p.clicks) },
              ]}
            />
            <p className="text-body-sm text-on-surface-variant">
              Total: alcance {count(c.totals.reach)} · interacções {count(c.totals.engagements)} · taxa {c.engagementPct === null ? "—" : `${c.engagementPct.toLocaleString("pt-AO")} %`}
            </p>
          </PanelCard>
        ))
      )}
    </div>
  );
}
