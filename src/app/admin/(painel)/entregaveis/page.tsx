import type { Metadata } from "next";
import Link from "next/link";
import { type RawDeliverableQuery, listDeliverables } from "@/application/delivery/deliverables";
import { DELIVERABLE_STATUSES, DELIVERABLE_STATUS_LABELS, retentionState } from "@/domain/delivery/deliverable-admin";
import { deliverables } from "@/infra/storage/container";
import { Alert, Section, formatDate } from "../../_components/ui";
import { formatDay } from "../ficheiros/format";
import { requireStaff } from "../../_lib/guard";
import { DeliverableStatusTag } from "./status-tag";

export const metadata: Metadata = { title: "Entregáveis" };

// Entregáveis (ADR-027). Filtros no URL (GET, sem JavaScript), 50 por página por cursor. Quem
// autoriza é o caso de uso (deliverable:read; «own» = só projectos atribuídos); a página só desenha.
const KEYS = ["estado", "cliente", "projecto", "retencao", "cursor"] as const;

const select = "min-h-11 w-full rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream";

export default async function DeliverablesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { actor } = await requireStaff();
  const sp = await searchParams;
  const raw: Record<string, string | undefined> = {};
  for (const k of KEYS) raw[k] = typeof sp[k] === "string" ? sp[k].slice(0, 200) : undefined;
  const r = await listDeliverables(deliverables(), actor, raw as RawDeliverableQuery);
  if (!r.ok) return <Alert kind="error">Não tem permissão para ver os entregáveis.</Alert>;
  const { rows, nextCursor, options, filters } = r.page;
  const removed = sp.eliminado === "apagado" || sp.eliminado === "purgado" ? sp.eliminado : null;
  const removedFiles = typeof sp.ficheiros === "string" && /^\d{1,4}$/.test(sp.ficheiros) ? Number(sp.ficheiros) : 0;

  const href = (over: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const k of KEYS) {
      const v = k in over ? over[k] : raw[k];
      if (v) q.set(k, v);
    }
    const s = q.toString();
    return s ? `/admin/entregaveis?${s}` : "/admin/entregaveis";
  };
  const filtered = Boolean(filters.status || filters.clientId || filters.projectId || filters.retention);
  const now = new Date();

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-3xl font-bold text-cream">Entregáveis</h1>
        <p className="text-sm text-on-surface-variant">O que se entrega a cada cliente. Os eliminados só aparecem com o estado «Eliminado».</p>
      </div>

      {removed === "apagado" ? (
        <Alert kind="success">Entregável apagado. Nunca tinha sido publicado; {removedFiles === 1 ? "o ficheiro ficou" : `os ${removedFiles} ficheiros ficaram`} na biblioteca.</Alert>
      ) : null}
      {removed === "purgado" ? (
        <Alert kind="success">Entregável eliminado. {removedFiles === 0 ? "Não tinha ficheiros." : `Os ficheiros saíram dele e ficaram eliminados na biblioteca; restauram-se durante 30 dias.`} O registo fica, com o estado «Eliminado».</Alert>
      ) : null}

      <details className="glass p-5 sm:p-6" open={filtered}>
        <summary className="min-h-11 cursor-pointer py-2 font-semibold text-cream">Filtros{filtered ? " (activos)" : ""}</summary>
        <form method="get" action="/admin/entregaveis" className="mt-4 flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Estado</span>
              <select name="estado" defaultValue={filters.status ?? ""} className={select}>
                <option value="">Todos menos eliminados</option>
                {DELIVERABLE_STATUSES.map((s) => <option key={s} value={s}>{DELIVERABLE_STATUS_LABELS[s]}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Cliente</span>
              <select name="cliente" defaultValue={filters.clientId ?? ""} className={select}>
                <option value="">Todos</option>
                {options.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Projecto</span>
              <select name="projecto" defaultValue={filters.projectId ?? ""} className={select}>
                <option value="">Todos</option>
                {options.projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Retenção</span>
              <select name="retencao" defaultValue={filters.retention === "due" ? "vencida" : ""} className={select}>
                <option value="">Todas</option>
                <option value="vencida">Retenção vencida</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-prestige min-h-11 px-5 py-2.5 text-sm font-semibold">Filtrar</button>
            {filtered ? <Link href="/admin/entregaveis" className="min-h-11 rounded-full border border-gold/40 px-5 py-2.5 text-sm font-semibold text-gold-light hover:bg-gold/10">Limpar</Link> : null}
          </div>
        </form>
      </details>

      <Section title="Lista">
        {rows.length === 0 ? (
          <p className="text-sm text-on-surface-variant">{filtered ? "Nenhum entregável corresponde aos filtros." : "Ainda não há entregáveis."}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((d) => (
              <li key={d.id}>
                <Link href={`/admin/entregaveis/${encodeURIComponent(d.id)}`} className="flex min-h-11 flex-col gap-1 rounded-xl border border-gold/20 px-4 py-3 hover:border-gold/50">
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="break-all font-semibold text-cream">{d.title}</span>
                    <span className="text-xs text-on-surface-variant">{d.fileCount === 1 ? "1 ficheiro" : `${d.fileCount} ficheiros`}</span>
                  </span>
                  <span className="text-xs text-on-surface-variant">
                    {d.projectCode} · {d.projectName} · {d.clientName} · {d.publishedAt ? `publicado a ${formatDate(d.publishedAt)}` : `criado a ${formatDate(d.createdAt)}`}
                  </span>
                  <span className="flex flex-wrap gap-2">
                    <DeliverableStatusTag status={d.status} />
                    {d.isProtected ? <span className="w-fit rounded-full border border-gold/30 px-2.5 py-0.5 text-xs text-on-surface-variant">Protegido</span> : null}
                    {retentionState(d, now) === "due" ? (
                      <span data-tone="danger" className="w-fit rounded-full border border-danger/50 px-2.5 py-0.5 text-xs text-danger">Retenção vencida a {formatDay(d.purgeAt)}</span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          {raw.cursor ? <Link href={href({ cursor: undefined })} className="min-h-11 rounded-full border border-gold/40 px-5 py-2.5 text-sm font-semibold text-gold-light hover:bg-gold/10">← Mais recentes</Link> : null}
          {nextCursor ? <Link href={href({ cursor: nextCursor })} className="min-h-11 rounded-full border border-gold/40 px-5 py-2.5 text-sm font-semibold text-gold-light hover:bg-gold/10">Mais antigos →</Link> : null}
        </div>
      </Section>
    </>
  );
}
