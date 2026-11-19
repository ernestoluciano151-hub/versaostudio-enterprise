// Ligações do motor ao browser: a API da aplicação por fetch, o PUT das partes por XHR (o fetch não
// dá progresso de envio) e o ficheiro local por Blob.slice. Nenhum segredo aqui: os URLs assinados
// chegam da API e vão directos para o R2.
import type { UploadErrorResponse } from "@/application/storage/upload-contract";
import { ApiError, type FileSource, type PartSender, PutError, type UploadApi, UploadAbortedError } from "./engine";

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method, credentials: "same-origin", cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { error: "network", message: "Sem ligação à aplicação. Verifique a rede e retome." });
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const fallback: UploadErrorResponse = { error: "http", message: `A aplicação respondeu ${res.status}.` };
    throw new ApiError(res.status, data && typeof data === "object" && "message" in data ? (data as UploadErrorResponse) : fallback);
  }
  return data as T;
}

export const httpApi: UploadApi = {
  start: (input) => call("POST", "/api/files/uploads", input),
  status: (fileId) => call("GET", `/api/files/uploads/${encodeURIComponent(fileId)}`),
  partUrls: (fileId, parts) => call("POST", `/api/files/uploads/${encodeURIComponent(fileId)}/parts`, { parts }),
  complete: (fileId, sha256) => call("POST", `/api/files/uploads/${encodeURIComponent(fileId)}/complete`, { sha256 }),
  abort: async (fileId) => { await call("POST", `/api/files/uploads/${encodeURIComponent(fileId)}/abort`, {}); },
};

/** PUT para o R2 com o Content-MD5 assinado. O Blob vai sem tipo: o Content-Type não está assinado. */
export const xhrSender: PartSender = {
  put(url, body, contentMd5, onProgress, signal) {
    return new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(new UploadAbortedError());
      const xhr = new XMLHttpRequest();
      const onAbort = () => xhr.abort();
      signal.addEventListener("abort", onAbort, { once: true });
      const done = () => signal.removeEventListener("abort", onAbort);
      xhr.open("PUT", url);
      xhr.setRequestHeader("Content-MD5", contentMd5);
      xhr.upload.onprogress = (e) => onProgress(e.loaded);
      xhr.onload = () => {
        done();
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new PutError(xhr.status));
      };
      // CORS recusado, rede caída ou ligação fechada pelo R2: o browser só diz «erro».
      xhr.onerror = () => { done(); reject(new PutError(null)); };
      xhr.ontimeout = () => { done(); reject(new PutError(null)); };
      xhr.onabort = () => { done(); reject(new UploadAbortedError()); };
      xhr.send(body instanceof Blob ? body : new Blob([new Uint8Array(body)]));
    });
  },
};

export function fileSource(file: File): FileSource {
  return {
    name: file.name,
    size: file.size,
    type: file.type,
    bytes: async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
    body: (start, end) => file.slice(start, end),
  };
}

/** 2 envios em paralelo em rede móvel ou ecrã táctil; 4 no resto (ARQ §5.2: até 6 em desktop). */
export function defaultConcurrency(): number {
  const connection = (navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } }).connection;
  if (connection?.saveData || ["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "")) return 2;
  if (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches) return 2;
  return 4;
}
