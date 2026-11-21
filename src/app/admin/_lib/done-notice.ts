// Falha 20 (fase 9): uma acção que faz desaparecer a própria secção (retirar, libertar, confirmar…)
// perdia a mensagem de sucesso com o formulário. Essas acções redireccionam com ?feito=<chave> e a
// página mostra o texto fixo da chave; nada do URL é escrito na página.
export function pickNotice<T extends Record<string, string>>(notices: T, raw: string | string[] | undefined): string | null {
  return typeof raw === "string" && Object.hasOwn(notices, raw) ? (notices[raw] ?? null) : null;
}

/** O URL do detalhe com a chave do aviso. O id só chega aqui depois de o caso de uso o encontrar. */
export const doneUrl = (base: string, id: string, key: string) => `${base}/${encodeURIComponent(id)}?feito=${key}`;
