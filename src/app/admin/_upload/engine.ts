// Motor de envio do browser (ST-5.2 e ST-5.3; STORAGE-ARCHITECTURE.md §5.1 a §5.3). Sem React nem
// DOM: recebe a API, o envio de uma parte e o ficheiro por interfaces, para ser testado em Node
// contra o servidor S3 dos testes.
//
// - Lê cada parte do disco, calcula o MD5 (assinado pelo servidor) e vai alimentando o SHA-256 do
//   ficheiro inteiro, por ordem. Os envios correm em paralelo atrás desta leitura.
// - URLs pedidos em lotes de até 20 e renovados antes dos 15 min; um 403 (URL expirado) renova-o.
// - Falhas de rede: novas tentativas com espera crescente (1 s, 2 s, 4 s… até 30 s).
// - Retomar: o servidor diz que partes o R2 já tem e o ETag de cada uma; só conta como enviada a
//   parte cujo MD5 local é igual. As outras voltam a ir.
// - Parar (signal) deixa o upload no servidor para retomar; cancelar é `api.abort`.
import type {
  CompleteUploadResponse, PartUrlsResponse, StartUploadInput, StartUploadResponse, UploadErrorResponse, UploadStatusResponse,
} from "@/application/storage/upload-contract";
import { Sha256, md5 } from "./hash";

export interface UploadApi {
  start(input: StartUploadInput): Promise<StartUploadResponse>;
  status(fileId: string): Promise<UploadStatusResponse>;
  partUrls(fileId: string, parts: readonly { partNumber: number; md5: string }[]): Promise<PartUrlsResponse>;
  complete(fileId: string, sha256: string): Promise<CompleteUploadResponse>;
  abort(fileId: string): Promise<void>;
}

/** Recusa da API, com o corpo de erro do servidor. */
export class ApiError extends Error {
  constructor(readonly status: number, readonly body: UploadErrorResponse) {
    super(body.message);
    this.name = "ApiError";
  }
}

/** Falha no envio de uma parte para o R2. status null = rede (ligação fechada, sem resposta). */
export class PutError extends Error {
  constructor(readonly status: number | null) {
    super(status === null ? "falha de rede" : `o armazenamento respondeu ${status}`);
    this.name = "PutError";
  }
}

export class UploadAbortedError extends Error {
  constructor() {
    super("Envio parado.");
    this.name = "UploadAbortedError";
  }
}

/** Erro do próprio envio (ficheiro diferente, partes esgotadas), com mensagem para a pessoa. */
export class UploadFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadFailedError";
  }
}

export interface FileSource {
  readonly name: string;
  readonly size: number;
  readonly type: string;
  /** Bytes [start, end) para os hashes. */
  bytes(start: number, end: number): Promise<Uint8Array>;
  /** Corpo do PUT [start, end): no browser um Blob (não carrega a parte em memória). */
  body(start: number, end: number): Blob | Uint8Array;
}

export interface PartSender {
  /** Envia o corpo com o Content-MD5 assinado; lança PutError. */
  put(url: string, body: Blob | Uint8Array, contentMd5: string, onProgress: (sentBytes: number) => void, signal: AbortSignal): Promise<void>;
}

export type UploadPhase = "starting" | "uploading" | "verifying" | "done";

export interface UploadProgress {
  readonly phase: UploadPhase;
  readonly fileId: string | null;
  readonly totalBytes: number;
  readonly sentBytes: number;
  readonly hashedBytes: number;
  readonly bytesPerSecond: number;
  readonly partCount: number;
  readonly partsDone: number;
}

export interface UploadOptions {
  /** Novo upload: o destino. */
  readonly target?: { readonly projectId: string; readonly categoryId?: string | null; readonly deliverableId?: string | null; readonly replacesFileId?: string | null };
  /** Retomar este upload (do mesmo autor). */
  readonly resumeFileId?: string;
  /** Envios em paralelo: 2 em rede móvel, até 6 em desktop (ARQ §5.2). */
  readonly concurrency: number;
  readonly maxAttemptsPerPart?: number;
  readonly signal: AbortSignal;
  readonly onProgress?: (progress: UploadProgress) => void;
  readonly onStarted?: (fileId: string) => void;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly now?: () => number;
}

/** Os URLs valem 15 min; renova-se a partir dos 12. */
const URL_REFRESH_MS = 12 * 60 * 1000;
const BATCH = 20;

const defaultSleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(new UploadAbortedError());
  const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(timer); reject(new UploadAbortedError()); };
  signal.addEventListener("abort", onAbort, { once: true });
});

const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export async function uploadFile(file: FileSource, api: UploadApi, sender: PartSender, options: UploadOptions): Promise<{ fileId: string; mimeType: string }> {
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const maxAttempts = options.maxAttemptsPerPart ?? 8;
  const internal = new AbortController();
  const onOuterAbort = () => internal.abort();
  if (options.signal.aborted) throw new UploadAbortedError();
  options.signal.addEventListener("abort", onOuterAbort, { once: true });
  const signal = internal.signal;

  try {
    // ── Plano ──────────────────────────────────────────────────────────────────────────────────
    let fileId: string;
    let partSize: number;
    let partCount: number;
    const remoteEtags = new Map<number, string>();
    if (options.resumeFileId) {
      const s = await api.status(options.resumeFileId);
      if (s.status !== "PENDING" && s.status !== "UPLOADING") throw new UploadFailedError("Este envio já terminou; comece um novo.");
      if (s.sizeBytes !== String(file.size)) throw new UploadFailedError(`Escolha o mesmo ficheiro (${s.fileName}).`);
      fileId = s.fileId;
      partSize = Number(s.partSizeBytes);
      partCount = s.partCount;
      for (const p of s.uploadedParts) remoteEtags.set(p.partNumber, p.etag);
    } else {
      if (!options.target) throw new UploadFailedError("Escolha o projecto.");
      const s = await api.start({
        projectId: options.target.projectId, categoryId: options.target.categoryId ?? null, deliverableId: options.target.deliverableId ?? null,
        ...(options.target.replacesFileId ? { replacesFileId: options.target.replacesFileId } : {}),
        fileName: file.name, sizeBytes: String(file.size), mimeType: file.type,
      });
      fileId = s.fileId;
      partSize = Number(s.partSizeBytes);
      partCount = s.partCount;
    }
    options.onStarted?.(fileId);

    const range = (n: number): [number, number] => [(n - 1) * partSize, Math.min(n * partSize, file.size)];
    const md5s = new Map<number, string>();
    const done = new Set<number>();
    const inFlight = new Map<number, number>();
    const urls = new Map<number, { url: string; at: number }>();
    let ready: number[] = [];
    let hashedBytes = 0;
    let hashingDone = false;
    let doneBytes = 0;
    const sha = new Sha256();
    const samples: { t: number; bytes: number }[] = [];
    let phase: UploadPhase = "uploading";

    const sentBytes = () => doneBytes + [...inFlight.values()].reduce((a, b) => a + b, 0);
    const report = () => {
      const t = now();
      const bytes = sentBytes();
      samples.push({ t, bytes });
      while (samples.length > 2 && t - samples[0]!.t > 8000) samples.shift();
      const first = samples[0]!;
      const bytesPerSecond = t > first.t ? ((bytes - first.bytes) * 1000) / (t - first.t) : 0;
      options.onProgress?.({ phase, fileId, totalBytes: file.size, sentBytes: bytes, hashedBytes, bytesPerSecond: Math.max(0, bytesPerSecond), partCount, partsDone: done.size });
    };

    // Quem espera por uma parte pronta a enviar (ou pelo fim da leitura, ou por uma paragem).
    let waiters: (() => void)[] = [];
    const notify = () => { const all = waiters; waiters = []; for (const w of all) w(); };
    const waitForWork = () => new Promise<void>((resolve) => { waiters.push(resolve); });

    const markDone = (n: number) => {
      if (done.has(n)) return;
      done.add(n);
      const [start, end] = range(n);
      doneBytes += end - start;
    };

    // ── Leitura e hashes, por ordem ─────────────────────────────────────────────────────────────
    const hashing = (async () => {
      for (let n = 1; n <= partCount; n++) {
        if (signal.aborted) throw new UploadAbortedError();
        const [start, end] = range(n);
        const bytes = await file.bytes(start, end);
        sha.update(bytes);
        const digest = md5(bytes);
        md5s.set(n, toBase64(digest));
        hashedBytes = end;
        if (remoteEtags.get(n) === toHex(digest)) markDone(n);
        else ready.push(n);
        report();
        notify();
        // Uma volta ao ciclo de eventos por parte: sem isto, com leituras que resolvem logo, os
        // hashes de todas as partes correm seguidos e os envios e a rede ficam parados até ao fim.
        await yieldToEventLoop();
      }
      hashingDone = true;
      notify();
    })();
    hashing.catch(() => internal.abort());

    // ── URLs, em lotes ──────────────────────────────────────────────────────────────────────────
    let batchInFlight: Promise<void> | null = null;
    const fetchUrls = async (first: number) => {
      const wanted = [first, ...ready.filter((n) => n !== first && !urls.has(n))].slice(0, BATCH);
      for (;;) {
        try {
          const res = await api.partUrls(fileId, wanted.map((n) => ({ partNumber: n, md5: md5s.get(n)! })));
          const at = now();
          for (const u of res.urls) urls.set(u.partNumber, { url: u.url, at });
          return;
        } catch (error) {
          if (error instanceof ApiError && error.status === 429) {
            await sleep((error.body.retryAfterSeconds ?? 5) * 1000, signal);
            continue;
          }
          throw error;
        }
      }
    };
    const urlFor = async (n: number): Promise<string> => {
      for (;;) {
        const cached = urls.get(n);
        if (cached && now() - cached.at < URL_REFRESH_MS) return cached.url;
        urls.delete(n);
        if (!batchInFlight) batchInFlight = fetchUrls(n).finally(() => { batchInFlight = null; });
        await batchInFlight;
      }
    };

    // ── Envio de uma parte, com novas tentativas ────────────────────────────────────────────────
    const sendPart = async (n: number) => {
      const [start, end] = range(n);
      for (let attempt = 1; ; attempt++) {
        if (signal.aborted) throw new UploadAbortedError();
        const url = await urlFor(n);
        inFlight.set(n, 0);
        try {
          await sender.put(url, file.body(start, end), md5s.get(n)!, (sent) => { inFlight.set(n, Math.min(sent, end - start)); report(); }, signal);
          inFlight.delete(n);
          markDone(n);
          report();
          return;
        } catch (error) {
          inFlight.delete(n);
          report();
          if (signal.aborted) throw new UploadAbortedError();
          if (!(error instanceof PutError)) throw error;
          // 400 (BadDigest): o R2 recebeu outros bytes. Se a parte no disco ainda dá o MD5 assinado, foi
          // corrupção em trânsito e repete-se; se não, o ficheiro mudou e não há como continuar.
          if (error.status === 400 && toBase64(md5(await file.bytes(start, end))) !== md5s.get(n)) {
            throw new UploadFailedError("O ficheiro mudou durante o envio. Volte a escolhê-lo.");
          }
          // 403: URL expirado ou recusado; pede-se outro.
          if (error.status === 403) urls.delete(n);
          if (attempt >= maxAttempts) throw new UploadFailedError("Não foi possível enviar uma parte do ficheiro. Verifique a ligação e retome.");
          await sleep(Math.min(30_000, 1000 * 2 ** (attempt - 1)), signal);
        }
      }
    };

    const worker = async () => {
      for (;;) {
        if (signal.aborted) throw new UploadAbortedError();
        const n = ready.shift();
        if (n === undefined) {
          if (hashingDone) return;
          await waitForWork();
          continue;
        }
        await sendPart(n);
      }
    };

    const runWorkers = async () => {
      const count = Math.max(1, Math.min(options.concurrency, partCount));
      const workers = Array.from({ length: count }, () => worker());
      // Uma falha pára as outras; espera-se por todas antes de decidir.
      const results = await Promise.allSettled([...workers.map((w) => w.catch((e: unknown) => { internal.abort(); notify(); throw e; })), hashing]);
      const failure = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (failure) throw options.signal.aborted ? new UploadAbortedError() : pickError(results);
    };
    signal.addEventListener("abort", notify, { once: true });

    report();
    await runWorkers();

    // ── Conclusão ───────────────────────────────────────────────────────────────────────────────
    phase = "verifying";
    report();
    const sha256 = sha.hex();
    for (let round = 0; ; round++) {
      try {
        const res = await api.complete(fileId, sha256);
        phase = "done";
        report();
        return { fileId, mimeType: res.mimeType };
      } catch (error) {
        // O R2 ainda não tem algumas partes (por exemplo, perdidas entre retomas): envia-as e tenta de novo.
        if (error instanceof ApiError && error.body.error === "incomplete" && error.body.missingParts && round < 2) {
          phase = "uploading";
          for (const n of error.body.missingParts) {
            if (done.delete(n)) { const [s, e] = range(n); doneBytes -= e - s; }
            urls.delete(n);
          }
          ready = [...error.body.missingParts];
          await runWorkers();
          phase = "verifying";
          report();
          continue;
        }
        if (error instanceof ApiError && error.status === 409 && error.body.error === "conflict" && round < 2) {
          await sleep(2000, signal);
          continue;
        }
        throw error;
      }
    }
  } finally {
    options.signal.removeEventListener("abort", onOuterAbort);
  }
}

/** Entre várias falhas, a mais útil: a da API ou do envio antes da paragem que provocaram. */
function pickError(results: PromiseSettledResult<unknown>[]): unknown {
  const reasons = results.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => r.reason as unknown);
  return reasons.find((e) => !(e instanceof UploadAbortedError)) ?? reasons[0];
}
