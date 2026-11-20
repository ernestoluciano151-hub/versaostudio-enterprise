import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { type RawLibraryQuery, listLibrary } from "@/application/storage/library";
import { scopeOf } from "@/domain/identity/authorization";
import { FILE_KINDS, FILE_KIND_LABELS } from "@/domain/storage/library";
import { isRestorable, scanStatusLabel } from "@/domain/storage/scan";
import { formatBytes } from "@/domain/storage/storage-policy";
import { library } from "@/infra/storage/container";
import { Alert, Section, formatDate } from "../../_components/ui";
import { requireStaff } from "../../_lib/guard";
import { formatDay } from "./format";

export const metadata: Metadata = { title: "Ficheiros" };

// Biblioteca de ficheiros (ST-7.1). Filtros no URL (GET, sem JavaScript), 50 por página por cursor.
// Quem autoriza é o caso de uso (file:read; «own» = só projectos atribuídos); a página só desenha.
const KEYS = ["cliente", "projecto", "categoria", "tipo", "desde", "ate", "minMb", "maxMb", "q", "eliminados", "cursor"] as const;

const select = "min-h-11 w-full rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream";
const input = "min-h-11 w-full rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream placeholder:text-brown-mid";

export default async function LibraryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { actor } = await requireStaff();
  const canUpload = scopeOf(actor, "file:upload") !== null;
  if (!scopeOf(actor, "file:read")) {
    if (canUpload) redirect("/admin/ficheiros/enviar");
    return <Alert kind="error">Não tem permissão para ver a biblioteca de ficheiros.</Alert>;
  }
  const sp = await searchParams;
  const raw: Record<string, string | undefined> = {};
  for (const k of KEYS) raw[k] = typeof sp[k] === "string" ? sp[k].slice(0, 200) : undefined;
  const r = await listLibrary(library(), actor, raw as RawLibraryQuery);
  if (!r.ok) return <Alert kind="error">Não tem permissão para ver a biblioteca de ficheiros.</Alert>;
  const { rows, nextCursor, options, filters } = r.page;
  const deleted = filters.deleted;
  const canManageCategories = scopeOf(actor, "file_category:manage") !== null;

  const href = (over: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const k of KEYS) {
      const v = k in over ? over[k] : raw[k];
      if (v) q.set(k, v);
    }
    const s = q.toString();
    return s ? `/admin/ficheiros?${s}` : "/admin/ficheiros";
  };
  const filtered = KEYS.some((k) => k !== "eliminados" && k !== "cursor" && raw[k]);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-3xl font-bold text-cream">Ficheiros</h1>
          <p className="text-sm text-on-surface-variant">A versão mais recente de cada ficheiro. Os eliminados restauram-se durante 30 dias.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManageCategories ? <Link href="/admin/ficheiros/categorias" className="min-h-11 rounded-full border border-gold/40 px-4 py-2.5 text-sm font-semibold text-gold-light hover:bg-gold/10">Categorias</Link> : null}
          {canUpload ? <Link href="/admin/ficheiros/enviar" className="btn-prestige min-h-11 px-5 py-2.5 text-sm font-semibold">Enviar ficheiros</Link> : null}
        </div>
      </div>

      <nav aria-label="Vista" className="flex gap-2 text-sm">
        <Link href={href({ eliminados: undefined, cursor: undefined })} aria-current={deleted ? undefined : "page"}
          className={`min-h-11 rounded-full px-4 py-2.5 ${deleted ? "text-cream hover:bg-gold/10" : "bg-gold/15 font-semibold text-gold-light"}`}>Activos</Link>
        <Link href={href({ eliminados: "1", cursor: undefined })} aria-current={deleted ? "page" : undefined}
          className={`min-h-11 rounded-full px-4 py-2.5 ${deleted ? "bg-gold/15 font-semibold text-gold-light" : "text-cream hover:bg-gold/10"}`}>Eliminados</Link>
      </nav>

      <details className="glass p-5 sm:p-6" open={filtered}>
        <summary className="min-h-11 cursor-pointer py-2 font-semibold text-cream">Filtros{filtered ? " (activos)" : ""}</summary>
        <form method="get" action="/admin/ficheiros" className="mt-4 flex flex-col gap-4">
          {deleted ? <input type="hidden" name="eliminados" value="1" /> : null}
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-cream">Pesquisar pelo nome</span>
            <input type="search" name="q" defaultValue={raw.q ?? ""} maxLength={100} className={input} placeholder="ex.: entrevista" />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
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
              <span className="text-sm font-semibold text-cream">Categoria</span>
              <select name="categoria" defaultValue={filters.categoryId ?? ""} className={select}>
                <option value="">Todas</option>
                {options.categories.map((c) => <option key={c.id} value={c.id}>{c.name}{c.isActive ? "" : " (desactivada)"}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Tipo</span>
              <select name="tipo" defaultValue={filters.kind ?? ""} className={select}>
                <option value="">Todos</option>
                {FILE_KINDS.map((k) => <option key={k} value={k}>{FILE_KIND_LABELS[k]}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Enviado desde</span>
              <input type="date" name="desde" defaultValue={filters.from ? raw.desde : ""} className={input} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Enviado até</span>
              <input type="date" name="ate" defaultValue={filters.to ? raw.ate : ""} className={input} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Tamanho mínimo (MB)</span>
              <input type="text" inputMode="numeric" pattern="[0-9]*" name="minMb" defaultValue={filters.minBytes !== null ? raw.minMb : ""} maxLength={7} className={input} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Tamanho máximo (MB)</span>
              <input type="text" inputMode="numeric" pattern="[0-9]*" name="maxMb" defaultValue={filters.maxBytes !== null ? raw.maxMb : ""} maxLength={7} className={input} />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-prestige min-h-11 px-5 py-2.5 text-sm font-semibold">Filtrar</button>
            {filtered ? <Link href={deleted ? "/admin/ficheiros?eliminados=1" : "/admin/ficheiros"} className="min-h-11 rounded-full border border-gold/40 px-5 py-2.5 text-sm font-semibold text-gold-light hover:bg-gold/10">Limpar</Link> : null}
          </div>
        </form>
      </details>

      <Section title={deleted ? "Eliminados" : "Biblioteca"} description={deleted ? "Restauram-se durante 30 dias. Depois disso, ou com a eliminação definitiva, saem do armazenamento." : undefined}>
        {rows.length === 0 ? (
          <p className="text-sm text-on-surface-variant">{filtered ? "Nenhum ficheiro corresponde aos filtros." : deleted ? "Não há ficheiros eliminados." : "Ainda não há ficheiros."}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((f) => (
              <li key={f.id}>
                <Link href={`/admin/ficheiros/${encodeURIComponent(f.id)}`} className="flex min-h-11 flex-col gap-1 rounded-xl border border-gold/20 px-4 py-3 hover:border-gold/50">
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="break-all font-semibold text-cream">{f.fileName}</span>
                    <span className="text-xs text-on-surface-variant">{formatBytes(f.sizeBytes)}{f.version > 1 ? ` · v${f.version}` : ""}</span>
                  </span>
                  <span className="text-xs text-on-surface-variant">
                    {f.projectCode} · {f.clientName} · {FILE_KIND_LABELS[f.kind]}{f.categoryName ? ` · ${f.categoryName}` : ""} · {formatDate(f.uploadedAt)}
                  </span>
                  {f.scanStatus !== "CLEAN" ? (
                    <span className={`text-xs ${f.scanStatus === "PENDING" || f.scanStatus === "NOT_SCANNED" ? "text-gold-light" : "text-danger"}`}>{scanStatusLabel(f.scanStatus, f.scanResult, f)}</span>
                  ) : null}
                  {deleted ? (
                    <span className="text-xs text-danger">
                      {f.purgeRequestedAt ? "Eliminação definitiva em curso"
                        : isRestorable(f.scanStatus) ? `Eliminado · restaura-se até ${formatDay(f.purgeAt)}`
                        : `Não se restaura · sai do armazenamento a ${formatDay(f.purgeAt)}`}
                    </span>
                  ) : null}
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
