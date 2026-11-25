// Pedido de orçamento (SP-3, ADR-032): para onde levam os botões «Pedir orçamento» e «Orçamento urgente», e as
// regras do formulário que não dependem de nada de fora. Puro: a validação com Zod fica em application/leads.
import { SITE, whatsappUrl } from "./site";

/** Os 7 serviços confirmados a 24/11 (site-publico-proposta.md), mais «outro». A chave vai no URL e na base. */
export const QUOTE_SERVICES = [
  { key: "fotografia", label: "Fotografia" },
  { key: "producao", label: "Produção audiovisual e videoclipes" },
  { key: "edicao", label: "Edição de vídeo" },
  { key: "design", label: "Design e branding" },
  { key: "podcast", label: "Podcast e videocast" },
  { key: "redes", label: "Redes sociais e conteúdo vertical" },
  { key: "marketing", label: "Marketing 360° e tráfego pago" },
  { key: "outro", label: "Outro / ainda não sei" },
] as const;

export type QuoteServiceKey = (typeof QUOTE_SERVICES)[number]["key"];

export const QUOTE_SERVICE_KEYS = QUOTE_SERVICES.map((s) => s.key) as unknown as readonly [QuoteServiceKey, ...QuoteServiceKey[]];

/** Serviço de cada página (slug da página → chave do formulário). */
export const SERVICE_BY_SLUG: Readonly<Record<string, QuoteServiceKey>> = {
  fotografia: "fotografia",
  videoclipes: "producao",
  "edicao-video": "edicao",
  "design-branding": "design",
};

export function serviceLabel(key: string | undefined): string | undefined {
  return QUOTE_SERVICES.find((s) => s.key === key)?.label;
}

export const QUOTE_PATH = "/contacto";
export const QUOTE_ANCHOR = "pedido";

/** O botão «Pedir orçamento»: o formulário, já com o serviço e o pacote escolhidos. */
export function quoteHref(service?: QuoteServiceKey, pkg?: string): string {
  const q = new URLSearchParams();
  if (service) q.set("servico", service);
  if (pkg) q.set("pacote", pkg.slice(0, LEAD_LIMITS.package));
  const s = q.toString();
  return `${QUOTE_PATH}${s ? `?${s}` : ""}#${QUOTE_ANCHOR}`;
}

/** A mensagem do botão «Orçamento urgente», já escrita no WhatsApp. */
export function urgentText(service?: QuoteServiceKey, pkg?: string): string {
  const what = serviceLabel(service);
  const base = `Olá ${SITE.name}! Preciso de um orçamento urgente`;
  if (!what || service === "outro") return `${base}.`;
  return `${base} para ${what.toLowerCase()}${pkg ? `, pacote ${pkg}` : ""}.`;
}

export function urgentHref(service?: QuoteServiceKey, pkg?: string): string {
  return whatsappUrl(urgentText(service, pkg));
}

/** Tamanhos máximos dos campos (o servidor recusa acima disto). */
export const LEAD_LIMITS = {
  name: 120,
  phone: 20,
  email: 200,
  company: 120,
  package: 80,
  message: 2000,
  messageMin: 10,
  tracking: 300,
} as const;

/** Um humano demora mais do que isto a preencher; menos é um robô (ADR-032 §2.3). */
export const MIN_FILL_MS = 3_000;
/** Um formulário aberto há mais de um dia é recarregado. */
export const MAX_FILL_MS = 24 * 60 * 60 * 1_000;

/**
 * Versão da política de privacidade aceite no pedido (fica no AuditLog do lead). A 25/11 houve duas versões no
 * mesmo dia (Turnstile e, depois, ADR-033): a segunda leva «.2». A data da página vem de PRIVACY_UPDATED.
 */
export const PRIVACY_VERSION = "2026-11-25.2";
export const PRIVACY_UPDATED = "2026-11-25";
export const PRIVACY_PATH = "/politica-privacidade";

/** Telefone angolano ou internacional: dígitos, espaços, «+», «-», parênteses; 9 a 15 dígitos. */
export function isPhone(value: string): boolean {
  if (!/^[+\d(][\d\s()+.-]*$/.test(value) || value.indexOf("+", 1) > 1) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 9 && digits <= 15;
}
