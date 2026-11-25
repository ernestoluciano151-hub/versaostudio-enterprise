// Estado devolvido pelas server actions aos formulários (useActionState).
export type FormState = {
  readonly error?: string;
  readonly success?: string;
  /** Valor mostrado uma só vez (link de convite ou de senha). Nunca é guardado nem registado. */
  readonly secretLink?: string;
  readonly expiresAt?: string;
  readonly totpUri?: string;
  readonly qrSvg?: string;
  readonly backupCodes?: readonly string[];
  /** Valores não secretos devolvidos ao formulário depois de um erro (ex.: o e-mail), para o
   *  utilizador não ter de os escrever de novo. Nunca palavras-passe nem códigos. */
  readonly kept?: Readonly<Record<string, string>>;
};

export const EMPTY: FormState = {};

export function text(form: FormData, name: string, max = 512): string {
  const value = form.get(name);
  return typeof value === "string" ? value.slice(0, max) : "";
}

/** ADR-033: o motivo de uma eliminação, tal como veio do formulário; quem valida é o caso de uso. */
export function reasonOf(form: FormData): { reason: string; channel: string; subjectRequestedAt: string; note: string } {
  return { reason: text(form, "reason", 40), channel: text(form, "channel", 40), subjectRequestedAt: text(form, "subjectRequestedAt", 20), note: text(form, "note", 400) };
}
