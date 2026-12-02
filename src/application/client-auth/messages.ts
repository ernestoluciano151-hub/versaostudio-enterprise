// O que o cliente lê quando algo falha (ADR-042 Fase 3). Linguagem de cliente: sem «responsável técnico» nem
// «organização»; quem ajuda é o gestor de conta. Mensagens genéricas onde a diferença revelaria uma conta.
import { type Failure, minutes } from "@/application/identity/errors";

export function clientFailureMessage(failure: Failure, context: "sign_in" | "code" | "invite" | "reset" = "sign_in"): string {
  switch (failure.code) {
    case "invalid_credentials": return "Credenciais inválidas. Verifique o e-mail e a palavra-passe.";
    case "locked": return `Por segurança, a entrada está bloqueada durante ${minutes(failure.retryAfterSeconds)} depois de várias tentativas falhadas. Tente de novo mais tarde ou fale com o seu gestor de conta.`;
    case "rate_limited": return `Demasiados pedidos seguidos. Aguarde ${failure.retryAfterSeconds < 60 ? `${failure.retryAfterSeconds} segundos` : minutes(failure.retryAfterSeconds)} e tente de novo.`;
    case "invalid_code": return context === "code"
      ? "Código inválido ou expirado. Peça um código novo."
      : "Código inválido ou expirado. Confirme os 6 dígitos ou carregue em «Reenviar código».";
    case "invalid_token": return context === "invite"
      ? "Este código de convite é inválido, já foi usado ou expirou. Peça um novo ao seu gestor de conta."
      : "Este link é inválido, já foi usado ou expirou. Peça um novo.";
    case "weak_password": return failure.message;
    case "email_unavailable": return "Neste momento não conseguimos enviar e-mails. Fale com o seu gestor de conta pelo WhatsApp.";
    case "email_failed": return "Não foi possível enviar o e-mail agora. Tente de novo dentro de momentos ou fale com o seu gestor de conta.";
    case "forbidden": return "Não tem acesso a esta área.";
    case "not_found": return "Não encontrado.";
    case "conflict": return failure.message;
    case "invalid_input": return failure.message;
    case "unavailable": return "Não foi possível concluir a entrada. Tente de novo dentro de momentos; se continuar, fale com o seu gestor de conta.";
  }
}
