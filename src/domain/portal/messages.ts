// Mensagens por projecto entre o cliente e a equipa (ADR-036 Fase 4). A base repete o tamanho (migração 016)
// e decide quem é cliente; aqui só o texto.

export const MESSAGE_MAX = 2000;

/** Texto como fica guardado: sem espaços nas pontas, sem mais de uma linha em branco seguida. */
export function normalizeMessageBody(body: string): string {
  return body.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export type MessageValidation = { readonly ok: true; readonly body: string } | { readonly ok: false; readonly error: string };

export function validateMessageBody(body: string): MessageValidation {
  const normalized = normalizeMessageBody(body);
  if (normalized.length === 0) return { ok: false, error: "Escreva a mensagem." };
  if (normalized.length > MESSAGE_MAX) return { ok: false, error: `A mensagem tem mais de ${MESSAGE_MAX} caracteres.` };
  return { ok: true, body: normalized };
}
