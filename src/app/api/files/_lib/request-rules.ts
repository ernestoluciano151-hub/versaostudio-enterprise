// Regras de entrada das rotas /api/files/* (ADR-016 §2.2), sem dependências de servidor, para os
// testes unitários. As rotas não têm a protecção automática das server actions: confirmam aqui que
// o pedido vem da própria aplicação e que o corpo é JSON pequeno.
import type { DownloadFailure } from "@/application/storage/download";
import type { UploadFailure } from "@/application/storage/upload";
import type { UploadErrorResponse } from "@/application/storage/upload-contract";
import { scanDenialMessage } from "@/domain/storage/scan";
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

// ── Download (fase 6) ───────────────────────────────────────────────────────────────────────────

/**
 * O download é uma navegação (um link na aplicação, ou o URL aberto à mão): Sec-Fetch-Site
 * same-origin ou none. Um link de outro site não passa (gastaria downloads do limite de um
 * cliente sem ele saber).
 */
export function downloadNavigationAllowed(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  return site === null || site === "same-origin" || site === "none";
}

const DOWNLOAD_MESSAGES: Record<DownloadFailure["code"] | "unauthenticated", { status: number; title: string; message: string }> = {
  unauthenticated: { status: 401, title: "Sessão terminada", message: "Entre de novo para descarregar este ficheiro." },
  forbidden: { status: 403, title: "Sem permissão", message: "Não tem permissão para descarregar ficheiros." },
  not_found: { status: 404, title: "Não encontrado", message: "Este ficheiro não existe ou não está disponível para si." },
  payment_required: { status: 402, title: "Pagamento em falta", message: "Este ficheiro fica disponível quando o saldo do projecto estiver liquidado." },
  expired: { status: 410, title: "Prazo terminado", message: "O prazo para descarregar este ficheiro terminou. Contacte a Versão Digital." },
  limit_reached: { status: 403, title: "Limite atingido", message: "Atingiu o número máximo de downloads deste entregável. Contacte a Versão Digital." },
  rate_limited: { status: 429, title: "Demasiados pedidos", message: "Demasiados downloads seguidos. Tente daqui a um minuto." },
  // Fase 8 (ADR-022, D3): o mesmo texto para a equipa e para o cliente; nunca o nome da ameaça.
  not_verified: { status: 409, title: "Em verificação", message: scanDenialMessage("pending") },
  blocked: { status: 409, title: "Ficheiro bloqueado", message: scanDenialMessage("blocked") },
  // ADR-024: não analisado, enviado por um cliente, sem libertação.
  not_released: { status: 409, title: "Não analisado", message: scanDenialMessage("not_released") },
  // ADR-025: não analisado da equipa, ao cliente, sem a partilha confirmada.
  not_confirmed: { status: 409, title: "Ainda não disponível", message: scanDenialMessage("not_confirmed") },
  unavailable: { status: 503, title: "Indisponível", message: "O armazenamento não está disponível. Tente daqui a pouco." },
};

/** Recusa de download → página curta em português (o pedido é uma navegação, não um fetch). */
export function downloadFailurePage(code: DownloadFailure["code"] | "unauthenticated", retryAfterSeconds?: number): Response {
  const m = DOWNLOAD_MESSAGES[code];
  const html = `<!doctype html><html lang="pt-AO"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${m.title}</title>`
    + `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.25rem">${m.title}</h1><p>${m.message}</p></body></html>`;
  const headers: Record<string, string> = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
  if (code === "rate_limited" && retryAfterSeconds) headers["Retry-After"] = String(retryAfterSeconds);
  return new Response(html, { status: m.status, headers });
}
