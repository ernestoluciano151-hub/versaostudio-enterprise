// Regras de entrada das rotas /api/files/* (ADR-016 §2.2), sem dependências de servidor, para os
// testes unitários. As rotas não têm a protecção automática das server actions: confirmam aqui que
// o pedido vem da própria aplicação e que o corpo é JSON pequeno.
import type { UploadFailure } from "@/application/storage/upload";
import type { UploadErrorResponse } from "@/application/storage/upload-contract";
import { formatBytes } from "@/domain/storage/storage-policy";

/** Corpo máximo (bytes): os pedidos são JSON pequenos; o maior, um lote de 20 MD5, tem ~1,5 KB. */
export const MAX_JSON_BYTES = 16 * 1024;

/**
 * O pedido vem da aplicação? Com Sec-Fetch-Site, tem de ser same-origin. Num POST, o Origin é
 * obrigatório e tem de ser o da aplicação (os browsers enviam-no sempre em fetch POST).
 */
export function sameOriginRequest(headers: Headers, appOrigin: string, method: string): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = headers.get("origin");
  if (method !== "GET" && method !== "HEAD") return origin === appOrigin;
  return origin === null || origin === appOrigin;
}

export function isJsonContentType(headers: Headers): boolean {
  return (headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase() === "application/json";
}

export const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

const SCOPE_NAMES = { PROJECT: "do projecto", CLIENT: "do cliente", ORGANIZATION: "da organização" } as const;

/** Resultado de recusa → estado HTTP e corpo (mensagem em português para a pessoa). */
export function failureResponse(f: UploadFailure): { status: number; body: UploadErrorResponse; headers?: Record<string, string> } {
  switch (f.code) {
    case "forbidden": return { status: 403, body: { error: f.code, message: "Não tem permissão para enviar ficheiros." } };
    case "not_found": return { status: 404, body: { error: f.code, message: "Não encontrado." } };
    case "invalid_input": return { status: 400, body: { error: f.code, message: f.message } };
    case "unsupported_type": return { status: 415, body: { error: f.code, message: f.message } };
    case "too_large": return { status: 413, body: { error: f.code, message: `O ficheiro passa o máximo de ${formatBytes(f.limitBytes)}.`, limitBytes: f.limitBytes.toString() } };
    case "quota": return {
      status: 507,
      body: {
        error: f.code, message: `Sem espaço na quota ${SCOPE_NAMES[f.scope]} (${formatBytes(f.limitBytes)}): livres ${formatBytes(f.freeBytes)}.`,
        limitBytes: f.limitBytes.toString(), freeBytes: f.freeBytes.toString(),
      },
    };
    case "rate_limited": return {
      status: 429, body: { error: f.code, message: "Demasiados pedidos. Tente daqui a pouco.", retryAfterSeconds: f.retryAfterSeconds },
      headers: { "Retry-After": String(f.retryAfterSeconds) },
    };
    case "conflict": return { status: 409, body: { error: f.code, message: f.message } };
    case "incomplete": return { status: 409, body: { error: f.code, message: "Ainda faltam partes do ficheiro.", missingParts: f.missingParts } };
    case "rejected": return { status: 422, body: { error: f.code, message: `Envio recusado: ${f.reason}.` } };
    case "unavailable": return { status: 503, body: { error: f.code, message: "O armazenamento não está disponível. Tente daqui a pouco." } };
  }
}
