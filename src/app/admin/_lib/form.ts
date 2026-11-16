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
