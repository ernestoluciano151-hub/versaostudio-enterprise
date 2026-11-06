import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Imagem Docker mínima: o contentor corre `node server.js` a partir de .next/standalone.
  output: "standalone",
  poweredByHeader: false,
  // Os cabeçalhos de segurança (HSTS, CSP, etc.) são aplicados pelo Nginx (deploy/nginx/).
};

export default nextConfig;
