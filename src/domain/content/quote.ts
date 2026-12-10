// Pedido de orçamento (SP-3, ADR-032): para onde levam os botões «Pedir orçamento» e «Orçamento urgente», e as
// regras do formulário que não dependem de nada de fora. Puro: a validação com Zod fica em application/leads.
import { formatKz } from "../portal/format";
import { CORE_SERVICE_KEYS, CORE_SERVICES, type CoreServiceKey } from "./core-services";
import { SITE, whatsappUrl } from "./site";

/**
 * Serviços do pedido de orçamento: os 6 de ADR-042 D3 (aprovado a 26/11). A chave vai no URL e na base.
 * Até 26/11 havia 7 mais «outro» (24/11, site-publico-proposta.md); as chaves antigas só servem para mostrar
 * os pedidos que já entraram (LEGACY_SERVICE_LABELS).
 */
export const QUOTE_SERVICES = CORE_SERVICES.map((s) => ({ key: s.key, label: s.name }));

export type QuoteServiceKey = CoreServiceKey;

export const QUOTE_SERVICE_KEYS = CORE_SERVICE_KEYS;

/** Registo manual no backoffice (ADR-033): os 6 serviços e «outro», para quem chega sem saber o que quer. */
export const BACKOFFICE_SERVICES = [...QUOTE_SERVICES, { key: "outro", label: "Outro / ainda não sabe" }] as const;
export type BackofficeServiceKey = QuoteServiceKey | "outro";
export const BACKOFFICE_SERVICE_KEYS = BACKOFFICE_SERVICES.map((s) => s.key) as unknown as readonly [BackofficeServiceKey, ...BackofficeServiceKey[]];

/** Rótulos das chaves anteriores a 26/11, para os pedidos que já estão na base. */
export const LEGACY_SERVICE_LABELS: Readonly<Record<string, string>> = {
  edicao: "Edição de vídeo",
  design: "Design e branding",
  outro: "Outro / ainda não sei",
};

/** Serviço de cada página (slug da página → chave do formulário). O design deixou de ser anunciado: sem chave. */
export const SERVICE_BY_SLUG: Readonly<Record<string, QuoteServiceKey>> = {
  fotografia: "fotografia",
  videoclipes: "producao",
  "edicao-video": "producao",
};

export function serviceLabel(key: string | undefined): string | undefined {
  if (!key) return undefined;
  return BACKOFFICE_SERVICES.find((s) => s.key === key)?.label ?? LEGACY_SERVICE_LABELS[key];
}

/**
 * Orçamento estimado (ADR-042 D5): faixas em Kz, nunca um valor livre. É o que o cliente diz ter para gastar,
 * não um preço: os montantes continuam a ser calculados no servidor (CLAUDE.md regra 2). Opcional.
 */
export const BUDGET_RANGES = [
  { key: "ate-5m", label: `Até ${formatKz(500_000_000n)}` },
  { key: "5m-15m", label: `${formatKz(500_000_000n)} a ${formatKz(1_500_000_000n)}` },
  { key: "15m-35m", label: `${formatKz(1_500_000_000n)} a ${formatKz(3_500_000_000n)}` },
  { key: "acima-35m", label: `Acima de ${formatKz(3_500_000_000n)}` },
  { key: "a-definir", label: "A definir consigo" },
] as const;

export type BudgetRangeKey = (typeof BUDGET_RANGES)[number]["key"];
export const BUDGET_RANGE_KEYS = BUDGET_RANGES.map((b) => b.key) as unknown as readonly [BudgetRangeKey, ...BudgetRangeKey[]];

export function budgetLabel(key: string | null | undefined): string | undefined {
  return BUDGET_RANGES.find((b) => b.key === key)?.label;
}

/** NIF sem espaços, pontos nem hífenes, em maiúsculas. */
export function normalizeTaxId(value: string): string {
  return value.replace(/[\s.-]/g, "").toUpperCase();
}

/**
 * NIF angolano: 10 dígitos (empresas, ex.: 5002174308) ou o do bilhete de identidade, 9 dígitos, 2 letras e
 * 3 dígitos (ex.: 004567890LA042). A base impõe o mesmo formato (migração 020).
 */
export function isTaxId(value: string): boolean {
  return /^([0-9]{10}|[0-9]{9}[A-Z]{2}[0-9]{3})$/.test(normalizeTaxId(value));
}

export const QUOTE_PATH = "/contacto";
export const QUOTE_ANCHOR = "pedido";

/** O formulário na Página Inicial (ADR-042): o botão «Pedir orçamento» do cabeçalho leva aqui. */
export const HOME_QUOTE_ANCHOR = "orcamento";
export const HOME_QUOTE_HREF = `/#${HOME_QUOTE_ANCHOR}`;

/** O formulário da Página Inicial já com o serviço escolhido (cartões dos serviços e do podcast). */
export function homeQuoteHref(service?: QuoteServiceKey): string {
  return service ? `/?servico=${service}#${HOME_QUOTE_ANCHOR}` : HOME_QUOTE_HREF;
}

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
  if (!what) return `${base}.`;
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
  taxId: 20,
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
 * 26/11 (ADR-042 D5): o pedido passa a recolher o NIF e a faixa de orçamento. PENDENTE de aprovação do texto
 * pelo responsável antes de publicar.
 * 27/11 (ADR-042 Fase 7): linguagem simplificada, com os mesmos fornecedores, o mesmo país e a mesma lei.
 * 01/12 (ADR-043 D7): as fotografias e os vídeos do site passam a ser servidos pela Cloudflare. Texto aprovado
 * pelo responsável a 01/12 («aprovo a politica»).
 * 10/12 (P-21, decidido a 07/12): a política passa a descrever os dados da conta da Área do Cliente. PENDENTE de
 * aprovação do texto pelo responsável antes de juntar.
 */
export const PRIVACY_VERSION = "2026-12-10";
export const PRIVACY_UPDATED = "2026-12-10";
export const PRIVACY_PATH = "/politica-privacidade";

/** Telefone angolano ou internacional: dígitos, espaços, «+», «-», parênteses; 9 a 15 dígitos. */
export function isPhone(value: string): boolean {
  if (!/^[+\d(][\d\s()+.-]*$/.test(value) || value.indexOf("+", 1) > 1) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 9 && digits <= 15;
}
