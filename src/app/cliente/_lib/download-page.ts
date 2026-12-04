// Páginas de recusa dos downloads da Área do Cliente (ADR-042 Fase 5). O download é uma navegação, por isso a
// recusa é uma página curta, em linguagem de cliente e com o caminho de volta. Sem dependências de servidor (o
// teste dos termos proibidos lê este ficheiro).
import type { DownloadFailure } from "@/application/storage/download";

export type ClientDownloadDenial = DownloadFailure["code"] | "unauthenticated";

const NOT_READY = "Este ficheiro ainda não está disponível. Tente mais tarde ou fale com o seu gestor de conta.";

export const CLIENT_DOWNLOAD_MESSAGES: Readonly<Record<ClientDownloadDenial, { status: number; title: string; message: string }>> = {
  unauthenticated: { status: 401, title: "Sessão terminada", message: "Entre de novo para descarregar este ficheiro." },
  forbidden: { status: 403, title: "Sem acesso", message: "Este ficheiro não está disponível na sua área." },
  not_found: { status: 404, title: "Não encontrado", message: "Este ficheiro não existe ou não está disponível na sua área." },
  payment_required: { status: 402, title: "Pagamento em falta", message: "Este ficheiro fica disponível quando o pagamento do projecto estiver confirmado. Veja o que falta pagar em Facturas." },
  expired: { status: 410, title: "Prazo terminado", message: "O prazo para descarregar este ficheiro terminou. Fale com o seu gestor de conta." },
  limit_reached: { status: 403, title: "Limite atingido", message: "Já descarregou este entregável o número máximo de vezes. Fale com o seu gestor de conta." },
  rate_limited: { status: 429, title: "Demasiados pedidos", message: "Demasiados downloads seguidos. Tente daqui a um minuto." },
  not_verified: { status: 409, title: "Ainda não disponível", message: NOT_READY },
  blocked: { status: 409, title: "Ainda não disponível", message: NOT_READY },
  not_released: { status: 409, title: "Ainda não disponível", message: NOT_READY },
  not_confirmed: { status: 409, title: "Ainda não disponível", message: NOT_READY },
  unavailable: { status: 503, title: "Indisponível de momento", message: "Não conseguimos preparar o download agora. Tente daqui a pouco." },
};

export function clientDownloadFailurePage(code: ClientDownloadDenial, retryAfterSeconds?: number): Response {
  const m = CLIENT_DOWNLOAD_MESSAGES[code];
  const html = `<!doctype html><html lang="pt-AO"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${m.title}</title>`
    + `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;line-height:1.5;color:#2b1d0e">`
    + `<h1 style="font-size:1.25rem">${m.title}</h1><p>${m.message}</p><p><a href="/cliente" style="color:#8a6420">Voltar à sua área</a></p></body></html>`;
  const headers: Record<string, string> = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  if (code === "rate_limited" && retryAfterSeconds) headers["Retry-After"] = String(retryAfterSeconds);
  return new Response(html, { status: m.status, headers });
}
