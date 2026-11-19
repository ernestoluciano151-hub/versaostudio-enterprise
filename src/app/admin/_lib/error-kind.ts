// Que tipo de erro chegou à página de erro do backoffice. Corre no browser (sem server-only).
//
// Os identificadores das server actions mudam a cada build. Um separador aberto antes de um deploy
// envia o identificador antigo, o servidor não o reconhece e o Next lança UnrecognizedActionError
// no browser. Sem digest, a página mostrava «Algo correu mal» com a referência «—» (19/11), quando
// basta recarregar a página.
import { unstable_isUnrecognizedActionError } from "next/navigation";

export type AdminErrorKind = "stale_page" | "unexpected";

export function adminErrorKind(error: unknown): AdminErrorKind {
  if (unstable_isUnrecognizedActionError(error)) return "stale_page";
  // A classe pode chegar de outra cópia do módulo; o nome é fixado no construtor e sobrevive à minificação.
  if (error instanceof Error && error.name === "UnrecognizedActionError") return "stale_page";
  return "unexpected";
}
