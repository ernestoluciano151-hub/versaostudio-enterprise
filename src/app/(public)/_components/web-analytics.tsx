import { CLOUDFLARE_WEB_ANALYTICS_TOKEN, webAnalyticsBeacon } from "@/domain/content/analytics";

// Cloudflare Web Analytics (ADR-031): só no layout do site público, só em produção. type="module" é adiado
// por natureza, por isso não atrasa a primeira pintura; o defer não muda nada num módulo, mas diz ao lint do
// Next (no-sync-scripts) que o script não bloqueia. Sem cookies.
export function WebAnalytics({ token = CLOUDFLARE_WEB_ANALYTICS_TOKEN, nodeEnv = process.env.NODE_ENV }: { token?: string | null; nodeEnv?: string }) {
  const beacon = webAnalyticsBeacon(token, nodeEnv);
  if (!beacon) return null;
  return <script type="module" defer src={beacon.src} data-cf-beacon={beacon.config} />;
}
