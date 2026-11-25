// Cloudflare Turnstile no formulário de orçamento (SP-3.10, ADR-032 §2.3, D7). Duas chaves:
// - a chave do site é pública (vai na página) e fica aqui, como o token do Web Analytics: as páginas são
//   geradas no build, onde o app.env não existe;
// - o segredo fica só no servidor (TURNSTILE_SECRET_KEY, por ficheiro), colocado por deploy/configure-turnstile.sh.
// Sem segredo no servidor, o widget aparece mas o servidor não o confirma: é o estado entre o deploy e o «set».

/** O script da Cloudflare, em modo explícito: o formulário desenha o widget quando monta. */
export const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** Origem do script e do iframe do widget; está no script-src e no frame-src da CSP pública. */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/** Onde o servidor confirma cada resposta. */
export const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Chave do site do widget «Site Versão Digital» (Cloudflare → Turnstile), dada pelo responsável a 25/11.
 * `null` desliga o widget. O comentário gitleaks:allow diz ao gitleaks do CI que este valor é público.
 */
export const TURNSTILE_SITE_KEY: string | null = "0x4AAAAAAGSESa5gtvdm4oJg"; // gitleaks:allow

/** Acção do widget: o servidor só aceita respostas emitidas para esta acção. */
export const TURNSTILE_ACTION = "pedido-orcamento";

/** Páginas de onde uma resposta pode vir (a Cloudflare devolve o anfitrião onde o widget correu). */
export const TURNSTILE_HOSTNAMES: readonly string[] = ["versaodigitallda.com", "www.versaodigitallda.com"];

/** Nome do campo que o widget acrescenta ao formulário com a resposta. */
export const TURNSTILE_FIELD = "cf-turnstile-response";

const SITE_KEY_PATTERN = /^0x[A-Za-z0-9_-]{16,64}$/;

/** O widget a desenhar, ou `null` (sem chave, ou fora de produção: next dev, e2e, Vitest). */
export function turnstileWidget(siteKey: string | null, nodeEnv: string | undefined): { siteKey: string; action: string } | null {
  if (siteKey === null) return null;
  if (!SITE_KEY_PATTERN.test(siteKey)) throw new Error("Turnstile: chave do site fora do formato (0x…)");
  if (nodeEnv !== "production") return null;
  return { siteKey, action: TURNSTILE_ACTION };
}
