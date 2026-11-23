// Endereços do site antigo (GitHub Pages, até 16/11/2026) → páginas novas, num só 301 (ADR-029 §2.1).
// A mesma lista está no `map $uri $legacy_redirect` de deploy/nginx/templates/default.conf.template;
// tests/domain/site-content.test.ts falha se as duas divergirem.

export interface LegacyRedirect {
  readonly from: string;
  readonly to: string;
}

export const LEGACY_REDIRECTS: readonly LegacyRedirect[] = [
  { from: "/index.html", to: "/" },
  { from: "/fotografia.html", to: "/servicos/fotografia" },
  { from: "/videoclips.html", to: "/servicos/videoclipes" },
  { from: "/design.html", to: "/servicos/design-branding" },
  { from: "/edicao-video.html", to: "/servicos/edicao-video" },
];
