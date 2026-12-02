// Contactos da empresa (ADR-044): a fonte única das caixas de e-mail do domínio e de onde entra cada uma.
// Nenhuma página escreve um endereço à mão: importa daqui. Puro, sem Next nem React.
//
// O endereço completo nunca aparece escrito neste ficheiro: guarda-se a parte antes do «@» e o domínio, e
// junta-se em mailboxAddress. Assim o código que vai para o browser não leva endereços prontos a colher
// (ADR-044 D4). Lista confirmada pelo responsável a 01/12/2026.
import type { CoreServiceKey } from "./core-services";

export const EMAIL_DOMAIN = "versaodigitallda.com";

export const MAILBOX_KEYS = [
  "geral", "info", "request", "suporte", "comercial", "financas", "rh", "operacoes", "marketing", "fotografia", "video", "design", "studio",
  "direccao",
] as const;

export type MailboxKey = (typeof MAILBOX_KEYS)[number];

/**
 * Caixas que podem aparecer em qualquer lado. A da direcção fica de fora: só entra no bloco da equipa e no
 * painel do próprio Titular (ADR-044 D5). O tipo impede que uma lista pública a use por engano.
 */
export type PublicMailboxKey = Exclude<MailboxKey, "direccao">;

export interface Mailbox {
  readonly key: MailboxKey;
  /** A parte antes do «@». Sem acentos nem cedilha: «financas», «video». */
  readonly user: string;
  /** Nome a mostrar, com a ortografia certa: «Finanças», «Vídeo». */
  readonly label: string;
  /** Para que serve a caixa. */
  readonly purpose: string;
  /** Alias em inglês da mesma caixa. Só para uma versão EN do site, que ainda não existe: sem uso. */
  readonly aliasEn?: string;
}

export const MAILBOXES: Readonly<Record<MailboxKey, Mailbox>> = {
  geral: { key: "geral", user: "geral", label: "Geral", purpose: "Contacto principal da empresa", aliasEn: "general" },
  info: { key: "info", user: "info", label: "Informações", purpose: "Pedidos de informação e dúvidas gerais" },
  request: { key: "request", user: "request", label: "Pedidos & Orçamentos", purpose: "Pedidos de orçamento ou proposta e novos pedidos do portal" },
  suporte: { key: "suporte", user: "suporte", label: "Suporte", purpose: "Apoio ao cliente, problemas técnicos, acesso ao portal e reclamações", aliasEn: "support" },
  comercial: { key: "comercial", user: "comercial", label: "Comercial", purpose: "Vendas, propostas para empresas e parcerias comerciais", aliasEn: "sales" },
  financas: { key: "financas", user: "financas", label: "Finanças", purpose: "Facturação, pagamentos, recibos e comprovativos", aliasEn: "finance" },
  rh: { key: "rh", user: "rh", label: "Recursos Humanos", purpose: "Carreiras, candidaturas espontâneas e estágios", aliasEn: "hr" },
  operacoes: { key: "operacoes", user: "operacoes", label: "Operações", purpose: "Projectos em curso, agendamentos, logística e entregas", aliasEn: "operations" },
  marketing: { key: "marketing", user: "marketing", label: "Marketing", purpose: "Imprensa, media, parcerias de conteúdo e influenciadores" },
  fotografia: { key: "fotografia", user: "fotografia", label: "Fotografia", purpose: "Serviços e sessões de fotografia", aliasEn: "photography" },
  video: { key: "video", user: "video", label: "Vídeo", purpose: "Produção de vídeo, filmagens e edição" },
  design: { key: "design", user: "design", label: "Design", purpose: "Identidade visual, design gráfico e peças digitais" },
  studio: { key: "studio", user: "studio", label: "Estúdio", purpose: "Reservas do estúdio, gravações de podcast e de conteúdo" },
  direccao: { key: "direccao", user: "ernestoluciano", label: "Ernesto Luciano", purpose: "Direcção e Titular" },
};

/** O endereço completo de uma caixa. */
export function mailboxAddress(key: MailboxKey): string {
  return `${MAILBOXES[key].user}@${EMAIL_DOMAIN}`;
}

export interface MailtoOptions {
  readonly subject?: string;
  readonly body?: string;
}

/** Ligação `mailto:` com o assunto (e o corpo) já escritos. Os espaços vão como %20, não como «+». */
export function mailtoHref(key: MailboxKey, options: MailtoOptions = {}): string {
  const query = [
    options.subject ? `subject=${encodeURIComponent(options.subject)}` : "",
    options.body ? `body=${encodeURIComponent(options.body)}` : "",
  ].filter(Boolean).join("&");
  return `mailto:${mailboxAddress(key)}${query ? `?${query}` : ""}`;
}

/**
 * O endereço escrito de forma que uma pessoa (e um leitor de ecrã) entende e um colhedor de endereços não:
 * é o que as páginas públicas mostram antes de o JavaScript montar a ligação (ADR-044 D4).
 */
export function mailboxSpelledOut(key: MailboxKey): string {
  return `${MAILBOXES[key].user} (arroba) ${EMAIL_DOMAIN}`;
}

/** Uma ligação para uma caixa: o texto do botão e o assunto que vai escrito. */
export interface MailLink {
  readonly mailbox: PublicMailboxKey;
  readonly label: string;
  readonly subject: string;
}

// ── Página de contactos ─────────────────────────────────────────────────────────────────────────────────────

export const DEPARTMENTS_ANCHOR = "departamentos";

export const CONTACTS_SECTION = {
  eyebrow: "Contactos",
  heading: "Fale com a equipa certa",
  intro: "Para outros assuntos, escreva directamente à equipa que trata deles.",
  mainTitle: "Contacto geral",
  mainText: "Para qualquer assunto, escreva-nos ou fale connosco no WhatsApp.",
  whatsappLabel: "Falar no WhatsApp",
  whatsappText: "Olá Versão Digital! Gostava de falar convosco.",
  departmentsLabel: "Departamentos",
} as const;

export interface Department {
  readonly mailbox: PublicMailboxKey;
  readonly title: string;
  /** Uma linha: o que se trata nesta caixa. */
  readonly text: string;
  readonly subject: string;
}

/** Os cartões da página de contactos, pela ordem em que aparecem. */
export const DEPARTMENTS: readonly Department[] = [
  { mailbox: "suporte", title: "Suporte", text: "Apoio ao cliente, problemas técnicos, acesso à Área do Cliente e reclamações.", subject: "Pedido de suporte - Site" },
  { mailbox: "comercial", title: "Comercial", text: "Vendas, propostas para empresas e parcerias comerciais.", subject: "Contacto comercial - Site" },
  { mailbox: "request", title: "Pedidos & Orçamentos", text: "Pedidos de orçamento, propostas e novos projectos.", subject: "Pedido de orçamento - Site" },
  { mailbox: "financas", title: "Finanças", text: "Facturação, pagamentos, recibos e comprovativos.", subject: "Facturação e pagamentos - Site" },
  { mailbox: "operacoes", title: "Operações", text: "Projectos em curso, agendamentos, logística e entregas.", subject: "Projecto em curso - Site" },
  { mailbox: "marketing", title: "Marketing & Imprensa", text: "Imprensa, media, parcerias de conteúdo e influenciadores.", subject: "Imprensa e media - Site" },
  { mailbox: "rh", title: "Recursos Humanos", text: "Carreiras, candidaturas espontâneas e estágios.", subject: "Candidatura - Site" },
  { mailbox: "studio", title: "Estúdio", text: "Reservas do estúdio, gravações de podcast e de conteúdo.", subject: "Reserva do estúdio - Site" },
];

// ── Rodapé ──────────────────────────────────────────────────────────────────────────────────────────────────

/** A linha discreta do rodapé, por baixo dos contactos. O geral@ fica por cima, em texto simples. */
export const FOOTER_MAILBOXES: readonly PublicMailboxKey[] = ["suporte", "comercial", "financas", "rh"];

// ── Páginas de serviço e cartões da Página Inicial ──────────────────────────────────────────────────────────

/** A equipa de cada página de serviço (chave: o slug da página). */
export const SERVICE_CONTACTS: Readonly<Record<string, MailLink>> = {
  fotografia: { mailbox: "fotografia", label: "Falar com a equipa de fotografia", subject: "Fotografia - Site" },
  videoclipes: { mailbox: "video", label: "Falar com a equipa de vídeo", subject: "Vídeo - Site" },
  "edicao-video": { mailbox: "video", label: "Falar com a equipa de vídeo", subject: "Edição de vídeo - Site" },
  "design-branding": { mailbox: "design", label: "Falar com a equipa de design", subject: "Design - Site" },
};

/**
 * Serviços sem página própria (decisão do responsável a 01/12: sem páginas novas). As ligações ficam no cartão
 * do serviço, na Página Inicial.
 */
export const CORE_SERVICE_CONTACTS: Readonly<Partial<Record<CoreServiceKey, readonly MailLink[]>>> = {
  marketing: [
    { mailbox: "comercial", label: "Orçamentos por e-mail", subject: "Marketing digital: pedido de orçamento - Site" },
    { mailbox: "marketing", label: "Imprensa e media", subject: "Imprensa e media - Site" },
  ],
};

/** «Reservar estúdio», no cartão do estúdio da secção do podcast. */
export const STUDIO_BOOKING: MailLink = { mailbox: "studio", label: "Reservar estúdio", subject: "Reserva do estúdio - Site" };

// ── Área do Cliente ─────────────────────────────────────────────────────────────────────────────────────────

/** Para onde vai cada assunto na Área do Cliente. O formulário de suporte é a Fase B; aqui são ligações. */
export const PORTAL_CONTACTS = {
  support: { mailbox: "suporte", label: "Ajuda / Suporte", subject: "Pedido de suporte - Área do Cliente" },
  access: { mailbox: "suporte", label: "Não consegue entrar?", subject: "Problema de acesso - Área do Cliente" },
  projects: { mailbox: "operacoes", label: "Dúvidas sobre prazos ou entregas?", subject: "Projecto em curso - Área do Cliente" },
  billing: { mailbox: "financas", label: "Dúvidas sobre facturas, pagamentos ou comprovativos?", subject: "Facturação - Área do Cliente" },
  requests: { mailbox: "request", label: "Prefere enviar o pedido por e-mail?", subject: "Novo pedido - Área do Cliente" },
} as const satisfies Record<string, MailLink>;

export type PortalContactKey = keyof typeof PORTAL_CONTACTS;

/** O corpo que vai escrito no e-mail de suporte: quem pede, para a equipa não ter de perguntar. */
export function portalSupportBody(companyName: string): string {
  return `Empresa: ${companyName}\n\nDescreva aqui o que se passa:\n`;
}

// ── Pedido de orçamento ─────────────────────────────────────────────────────────────────────────────────────

/** O aviso de cada pedido de orçamento vai para request@ (LEADS_NOTIFY_TO, no servidor) com cópia para aqui. */
export const QUOTE_COPY_TO: readonly PublicMailboxKey[] = ["comercial"];

// ── Dados estruturados ──────────────────────────────────────────────────────────────────────────────────────

/** `contactPoint` do JSON-LD. Em texto simples, como o Schema.org pede (decisão do responsável a 01/12). */
export const CONTACT_POINTS: readonly { readonly contactType: string; readonly mailbox: PublicMailboxKey }[] = [
  { contactType: "customer support", mailbox: "suporte" },
  { contactType: "sales", mailbox: "comercial" },
  { contactType: "billing support", mailbox: "financas" },
];

// ── Equipa ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface TeamMember {
  readonly name: string;
  readonly title: string;
  readonly mailbox: MailboxKey;
}

/**
 * A equipa que aparece em «Sobre nós». Nomes e cargos dados pelo responsável a 01/12; nada inventado. É o único
 * sítio do site onde a caixa da direcção aparece.
 */
export const TEAM: readonly TeamMember[] = [
  { name: "Ernesto Luciano", title: "Director de Projecto", mailbox: "direccao" },
  { name: "Conceição António", title: "Responsável Comercial", mailbox: "comercial" },
];

export const TEAM_SECTION = { label: "A equipa", subject: "Contacto - Site" } as const;
