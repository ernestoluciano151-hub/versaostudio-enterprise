// Cloudflare Web Analytics no site público (ADR-031). O site não passa pelo proxy da Cloudflare: o script vai
// na página, com o token do site. O token não é um segredo (aparece no HTML de todas as páginas) e fica aqui,
// e não no app.env, porque as páginas são geradas no build, onde o app.env não existe (ADR-031 §2.2).

/** Endereço do script; a CSP do Nginx autoriza este endereço exacto (deploy/nginx/templates). */
export const CLOUDFLARE_BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

/** Para onde o script envia a medição num site sem proxy; está no connect-src da CSP pública. */
export const CLOUDFLARE_BEACON_REPORT_ORIGIN = "https://cloudflareinsights.com";

/**
 * Token do site no painel da Cloudflare (Web Analytics → versaodigitallda.com), dado pelo responsável.
 * `null` enquanto não existir: sem token, não há script.
 */
// O comentário gitleaks:allow diz ao gitleaks do CI que este valor é público (está no HTML de todas as páginas).
export const CLOUDFLARE_WEB_ANALYTICS_TOKEN: string | null = "217e79f064b741e2aac129967957ecd4"; // gitleaks:allow

const TOKEN_PATTERN = /^[0-9a-f]{32}$/;

/** O script a pôr na página, ou `null` (sem token, ou fora de produção: next dev, e2e, Vitest). */
export function webAnalyticsBeacon(token: string | null, nodeEnv: string | undefined): { src: string; config: string } | null {
  if (token === null) return null;
  if (!TOKEN_PATTERN.test(token)) throw new Error("Cloudflare Web Analytics: token fora do formato (32 caracteres hexadecimais)");
  if (nodeEnv !== "production") return null;
  return { src: CLOUDFLARE_BEACON_SRC, config: JSON.stringify({ token }) };
}
