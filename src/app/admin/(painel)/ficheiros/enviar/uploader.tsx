"use client";
// Envio de ficheiros (ST-5.3): arrastar e largar ou escolher, progresso, velocidade, tempo em falta,
// pausar, retomar e cancelar. Mobile-first: alvos de 44 px, um ficheiro de cada vez (as partes vão
// em paralelo) e 2 envios simultâneos em rede móvel. Os bytes vão directos para o R2.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { safeFileName } from "@/domain/storage/download-name";
import { formatBytes } from "@/domain/storage/storage-policy";
import { defaultConcurrency, fileSource, httpApi, xhrSender } from "../../../_upload/browser";
import { ApiError, UploadAbortedError, UploadFailedError, type UploadProgress, uploadFile } from "../../../_upload/engine";

export interface OpenUploadView {
  readonly id: string;
  readonly fileName: string;
  readonly sizeBytes: string;
  readonly uploadedAt: string;
}

interface Props {
  readonly projects: readonly { readonly id: string; readonly label: string }[];
  readonly categories: readonly { readonly id: string; readonly name: string }[];
  readonly open: readonly OpenUploadView[];
  readonly accept: string;
  /** Nova versão de um ficheiro (ST-7.3): projecto fixo, categoria herdada, um ficheiro de cada vez. */
  readonly replaces?: { readonly fileId: string; readonly projectId: string; readonly fileName: string } | null;
}

type ItemState = "queued" | "uploading" | "paused" | "done" | "error" | "cancelled";

interface Item {
  readonly key: string;
  readonly file: File;
  readonly projectId: string;
  readonly categoryId: string | null;
  readonly replacesFileId: string | null;
  readonly state: ItemState;
  readonly fileId: string | null;
  readonly progress: UploadProgress | null;
  readonly error: string | null;
}

const bytes = (n: number) => formatBytes(BigInt(Math.max(0, Math.round(n))));

function eta(p: UploadProgress): string | null {
  if (p.bytesPerSecond < 1) return null;
  const seconds = Math.round((p.totalBytes - p.sentBytes) / p.bytesPerSecond);
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError || error instanceof UploadFailedError) return error.message;
  return "O envio falhou. Verifique a ligação e retome.";
}

const STATE_LABEL: Record<ItemState, string> = {
  queued: "Na fila", uploading: "A enviar", paused: "Em pausa", done: "Concluído", error: "Parado", cancelled: "Cancelado",
};

export function Uploader({ projects, categories, open, accept, replaces = null }: Props) {
  const router = useRouter();
  const [projectId, setProjectId] = useState(replaces?.projectId ?? projects[0]?.id ?? "");
  const [categoryId, setCategoryId] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const [pendingOpen, setPendingOpen] = useState(open);
  const controllers = useRef(new Map<string, AbortController>());
  const lastPaint = useRef(new Map<string, number>());
  // A fila vive também numa ref: quem escolhe o próximo envio precisa do estado actual, não do da última renderização.
  const itemsRef = useRef<Item[]>([]);
  const activeRef = useRef<string | null>(null);
  const running = items.some((i) => i.state === "uploading");

  const setAll = useCallback((change: (all: Item[]) => Item[]) => {
    itemsRef.current = change(itemsRef.current);
    setItems(itemsRef.current);
  }, []);
  const update = useCallback((key: string, patch: Partial<Item>) => {
    setAll((all) => all.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  }, [setAll]);

  /** Junta ficheiros à fila. Um ficheiro com o nome e o tamanho de um envio por concluir retoma-o. */
  const add = useCallback((files: FileList | File[]) => {
    if (!projectId) return;
    const added: Item[] = [];
    // Uma versão substitui um ficheiro: só o primeiro escolhido conta.
    for (const file of Array.from(files).slice(0, replaces ? 1 : undefined)) {
      const match = pendingOpen.find((o) => o.fileName === safeFileName(file.name) && o.sizeBytes === String(file.size));
      added.push({
        key: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2)}`,
        file, projectId, categoryId: replaces ? null : categoryId || null, replacesFileId: replaces?.fileId ?? null, state: "queued", fileId: match?.id ?? null, progress: null, error: null,
      });
      if (match) setPendingOpen((all) => all.filter((o) => o.id !== match.id));
    }
    setAll((all) => [...all, ...added]);
    pump();
  }, [projectId, categoryId, pendingOpen, setAll, replaces]);

  const run = useCallback(async (item: Item) => {
    const controller = new AbortController();
    controllers.current.set(item.key, controller);
    update(item.key, { state: "uploading", error: null });
    try {
      await uploadFile(fileSource(item.file), httpApi, xhrSender, {
        target: item.fileId ? undefined : { projectId: item.projectId, categoryId: item.categoryId, replacesFileId: item.replacesFileId },
        resumeFileId: item.fileId ?? undefined,
        concurrency: defaultConcurrency(),
        signal: controller.signal,
        onStarted: (fileId) => update(item.key, { fileId }),
        onProgress: (progress) => {
          // No máximo 4 actualizações por segundo: o resto é ruído no telemóvel.
          const now = performance.now();
          if (progress.phase === "uploading" && now - (lastPaint.current.get(item.key) ?? 0) < 250) return;
          lastPaint.current.set(item.key, now);
          update(item.key, { progress });
        },
      });
      update(item.key, { state: "done" });
      router.refresh();
    } catch (error) {
      if (error instanceof UploadAbortedError || controller.signal.aborted) return; // pausa ou cancelamento já marcados
      update(item.key, { state: "error", error: messageOf(error) });
    } finally {
      controllers.current.delete(item.key);
    }
  }, [router, update]);

  // Um ficheiro de cada vez: quando um acaba (ou é pausado), segue o próximo da fila.
  const pumpRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    pumpRef.current = () => {
      if (activeRef.current) return;
      const next = itemsRef.current.find((i) => i.state === "queued");
      if (!next) return;
      activeRef.current = next.key;
      void run(next).finally(() => {
        activeRef.current = null;
        pumpRef.current();
      });
    };
  }, [run]);
  function pump() {
    queueMicrotask(() => pumpRef.current());
  }

  // Fechar o separador a meio perde só o que está em curso; o resto retoma-se. Mesmo assim, avisa.
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  // A rede voltou: retoma o que parou por falha.
  useEffect(() => {
    const online = () => {
      setAll((all) => all.map((i) => (i.state === "error" && i.fileId ? { ...i, state: "queued", error: null } : i)));
      pump();
    };
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [setAll]);

  const pause = (item: Item) => { update(item.key, { state: "paused" }); controllers.current.get(item.key)?.abort(); };
  const resume = (item: Item) => { update(item.key, { state: "queued", error: null }); pump(); };
  const cancel = async (item: Item) => {
    update(item.key, { state: "cancelled" });
    controllers.current.get(item.key)?.abort();
    if (item.fileId) await httpApi.abort(item.fileId).catch(() => undefined);
    router.refresh();
  };
  const cancelOpen = async (id: string) => {
    await httpApi.abort(id).catch(() => undefined);
    setPendingOpen((all) => all.filter((o) => o.id !== id));
    router.refresh();
  };

  if (projects.length === 0 && !replaces) {
    return <p className="text-sm text-on-surface-variant">Não há projectos onde possa enviar ficheiros. Os projectos são criados no módulo de projectos; peça a quem gere o projecto que o atribua a si.</p>;
  }

  return (
    <div className="flex flex-col gap-5">
      {replaces ? (
        <p className="rounded-xl border border-gold/30 px-4 py-3 text-sm text-cream">
          Nova versão de <span className="break-all font-semibold">{replaces.fileName}</span>. Fica no mesmo projecto e com a mesma categoria; a versão actual mantém-se no histórico.
        </p>
      ) : (
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-cream">Projecto</span>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="min-h-11 rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream">
            {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-cream">Categoria</span>
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="min-h-11 rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream">
            <option value="">Sem categoria</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>
      )}

      <label
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); add(e.dataTransfer.files); }}
        className={`flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-8 text-center transition-colors ${dragging ? "border-gold bg-gold/10" : "border-gold/30 hover:border-gold/60"}`}
      >
        <span className="font-semibold text-cream">{replaces ? "Arraste a nova versão para aqui" : "Arraste os ficheiros para aqui"}</span>
        <span className="text-sm text-on-surface-variant">ou toque para escolher · até ao máximo por ficheiro definido no armazenamento</span>
        <input type="file" multiple={!replaces} accept={accept} className="sr-only" onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
      </label>

      {items.length > 0 ? (
        <ul className="flex flex-col gap-3" aria-live="polite">
          {items.map((item) => {
            const p = item.progress;
            const percent = p ? Math.floor((p.sentBytes / Math.max(1, p.totalBytes)) * 100) : 0;
            return (
              <li key={item.key} className="flex flex-col gap-2 rounded-xl border border-gold/20 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="break-all text-sm font-semibold text-cream">{item.file.name}</span>
                  <span className="text-xs text-on-surface-variant">{bytes(item.file.size)} · {item.state === "uploading" && p?.phase === "verifying" ? "A verificar" : STATE_LABEL[item.state]}</span>
                </div>
                {item.state !== "cancelled" ? (
                  <div className="h-2 overflow-hidden rounded-full bg-espresso-low" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.state === "done" ? 100 : percent} aria-label={`Envio de ${item.file.name}`}>
                    <div className={`h-full ${item.state === "error" ? "bg-danger" : "bg-gold"}`} style={{ width: `${item.state === "done" ? 100 : percent}%` }} />
                  </div>
                ) : null}
                {p && item.state === "uploading" && p.phase === "uploading" ? (
                  <span className="text-xs text-on-surface-variant">
                    {bytes(p.sentBytes)} de {bytes(p.totalBytes)} · {bytes(p.bytesPerSecond)}/s{eta(p) ? ` · faltam ~${eta(p)}` : ""}
                    {p.hashedBytes < p.totalBytes ? ` · a ler o ficheiro (${Math.floor((p.hashedBytes / p.totalBytes) * 100)} %)` : ""}
                  </span>
                ) : null}
                {item.error ? <span role="alert" className="text-sm text-danger">{item.error}</span> : null}
                <div className="flex flex-wrap gap-2">
                  {item.state === "uploading" ? <Button onClick={() => pause(item)}>Pausar</Button> : null}
                  {item.state === "paused" || (item.state === "error" && item.fileId) ? <Button onClick={() => resume(item)}>Retomar</Button> : null}
                  {item.state === "uploading" || item.state === "paused" || item.state === "queued" || (item.state === "error" && item.fileId)
                    ? <Button danger onClick={() => void cancel(item)}>Cancelar</Button> : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {pendingOpen.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-cream">Envios por concluir</h3>
          <p className="text-xs text-on-surface-variant">Para retomar, volte a escolher o mesmo ficheiro: só segue o que falta. Ao fim de 24 h, um envio por concluir é cancelado.</p>
          <ul className="flex flex-col gap-2">
            {pendingOpen.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gold/20 px-4 py-3">
                <span className="break-all text-sm text-cream">{o.fileName} <span className="text-on-surface-variant">· {formatBytes(BigInt(o.sizeBytes))} · desde {o.uploadedAt}</span></span>
                <Button danger onClick={() => void cancelOpen(o.id)}>Cancelar</Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function Button({ children, onClick, danger = false }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button" onClick={onClick}
      className={`min-h-11 rounded-full border px-4 py-2 text-sm font-semibold ${danger ? "border-danger/50 text-danger hover:bg-danger/10" : "border-gold/40 text-gold-light hover:bg-gold/10"}`}
    >
      {children}
    </button>
  );
}
