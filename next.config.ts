import type { NextConfig } from "next";
import { LEGACY_REDIRECTS } from "./src/domain/content/legacy-redirects";

const nextConfig: NextConfig = {
  // Imagem Docker mínima: o contentor corre `node server.js` a partir de .next/standalone.
  output: "standalone",
  poweredByHeader: false,
  // forbidden() responde 403 a quem abre um painel que não é seu (ADR-034, Fase 3). Ainda experimental no
  // Next 16.4; se mudar, o e2e dos painéis apanha (espera o 403).
  experimental: { authInterrupts: true },
  // Os cabeçalhos de segurança (HSTS, CSP, etc.) são aplicados pelo Nginx (deploy/nginx/).

  // Endereços do site antigo (ADR-029 §2.1). Em produção o Nginx responde primeiro, num só salto, para
  // qualquer variante (http, www); aqui servem o desenvolvimento, o Playwright e a rede de segurança.
  async redirects() {
    // 301 e não o 308 de `permanent: true`: o mesmo código que o Nginx e o que o Google conhece há mais tempo.
    return LEGACY_REDIRECTS.map((r) => ({ source: r.from, destination: r.to, statusCode: 301 as const }));
  },

  // Ficheiro da chave IndexNow (ADR-030 §2.2) em /<chave>.txt. O route handler compara com INDEXNOW_KEY
  // em tempo de execução; aqui só o formato, para não haver uma pasta dinâmica na raiz da app.
  async rewrites() {
    return [{ source: "/:key([0-9a-f]{32}).txt", destination: "/api/indexnow/:key" }];
  },
};

export default nextConfig;
