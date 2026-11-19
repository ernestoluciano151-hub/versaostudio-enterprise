// Resultados que a UI mostra. Mensagens genéricas onde a diferença revelaria se uma conta existe.
export type Failure =
  | { readonly ok: false; readonly code: "invalid_credentials" }
  | { readonly ok: false; readonly code: "locked"; readonly retryAfterSeconds: number }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number }
  | { readonly ok: false; readonly code: "invalid_code" }
  | { readonly ok: false; readonly code: "invalid_token" }
  | { readonly ok: false; readonly code: "weak_password"; readonly message: string }
  | { readonly ok: false; readonly code: "email_unavailable" }
  /** O fornecedor de e-mail recusou ou não respondeu (ADR-020). */
  | { readonly ok: false; readonly code: "email_failed" }
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "conflict"; readonly message: string }
  | { readonly ok: false; readonly code: "invalid_input"; readonly message: string }
  /** Falha inesperada da biblioteca ou da base durante a entrada: registada em AuthEvent, nunca a página de erro. */
  | { readonly ok: false; readonly code: "unavailable" };

export type Result<T = Record<never, never>> = ({ readonly ok: true } & T) | Failure;

export function minutes(seconds: number): string {
  const m = Math.ceil(seconds / 60);
  return m <= 1 ? "1 minuto" : `${m} minutos`;
}

export function failureMessage(failure: Failure): string {
  switch (failure.code) {
    case "invalid_credentials": return "E-mail ou palavra-passe incorrectos.";
    case "locked": return `Demasiadas tentativas falhadas. Tente de novo dentro de ${minutes(failure.retryAfterSeconds)}.`;
    case "rate_limited": return `Demasiados pedidos seguidos. Aguarde ${failure.retryAfterSeconds < 60 ? `${failure.retryAfterSeconds} segundos` : minutes(failure.retryAfterSeconds)}.`;
    case "invalid_code": return "Código inválido ou expirado.";
    case "invalid_token": return "Este link é inválido, já foi usado ou expirou. Peça um novo.";
    case "weak_password": return failure.message;
    case "email_unavailable": return "O envio de e-mails ainda não está configurado. Peça a um responsável da organização um novo link para definir a palavra-passe.";
    case "email_failed": return "Não foi possível enviar o e-mail agora. Tente de novo mais tarde, ou peça a um responsável da organização um link para definir a palavra-passe.";
    case "forbidden": return "Não tem permissão para esta acção.";
    case "not_found": return "Não encontrado.";
    case "conflict": return failure.message;
    case "invalid_input": return failure.message;
    case "unavailable": return "Não foi possível concluir a entrada. Tente de novo dentro de momentos; se continuar, avise o responsável técnico.";
  }
}
