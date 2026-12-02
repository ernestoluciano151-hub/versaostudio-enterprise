// Tipos do conteúdo do site público (ADR-029 §2.4). TypeScript puro: o conteúdo vive no repositório até à
// SP-5 (CMS), e a mesma forma serve depois os blocos da base.

export interface Seo {
  /** <title>, absoluto (sem o modelo do layout). Até 60 caracteres. */
  readonly title: string;
  /** meta description. Entre 50 e 160 caracteres. */
  readonly description: string;
  /** Caminho canónico, a começar por «/». O domínio vem de SITE.url. */
  readonly path: string;
  /** Dia da última alteração do texto (AAAA-MM-DD), para o sitemap. */
  readonly updated: string;
}

export interface Item {
  readonly title: string;
  readonly text: string;
}

export interface Section {
  readonly eyebrow: string;
  readonly heading: string;
  readonly intro?: string;
  readonly items: readonly Item[];
}

/** Um valor em dinheiro: sempre na menor unidade (cêntimos de kwanza) e com a moeda (CLAUDE.md, regra 1). */
export interface Price {
  readonly amountMinor: bigint;
  readonly currency: "AOA";
}

export interface Package {
  readonly name: string;
  readonly subtitle: string;
  readonly features: readonly string[];
  readonly featured?: string;
  /** O preço do pacote (ADR-045). Sem ele, aparece o `priceLabel` do bloco. */
  readonly price?: Price;
}

/** Um extra com preço, por baixo dos pacotes: «Vídeo, desde Kz 90.000». */
export interface PackageExtra {
  readonly label: string;
  readonly price: Price;
  /** É um valor de partida («desde»), não um valor fixo. */
  readonly from?: boolean;
}

export interface Packages {
  readonly eyebrow: string;
  readonly heading: string;
  readonly intro: string;
  /** O que aparece no lugar do preço nos pacotes que não o têm: «A Negociar», como no site antigo. */
  readonly priceLabel: string;
  readonly items: readonly Package[];
  /** Nome curto do bloco, para o pedido de orçamento distinguir «Estúdio Mini» de «Eventos Mini» (ADR-045). */
  readonly label?: string;
  /** Extras com preço, por baixo dos pacotes. */
  readonly extras?: { readonly heading: string; readonly items: readonly PackageExtra[] };
  /** Notas por baixo do bloco: impostos, taxa de urgência. */
  readonly notes?: readonly string[];
}

export interface Faq {
  readonly question: string;
  readonly answer: string;
}

export interface CallToAction {
  readonly eyebrow: string;
  readonly heading: string;
  readonly text: string;
  /** Mensagem já escrita no WhatsApp. */
  readonly whatsappText: string;
}

export interface ServicePage {
  readonly slug: string;
  /** Nome curto, no menu e nas ligações. */
  readonly name: string;
  readonly seo: Seo;
  readonly kicker: string;
  readonly heading: string;
  readonly tagline: string;
  /** Descrição do serviço para o JSON-LD `Service`. */
  readonly summary: string;
  readonly offerings: Section;
  /** Secções próprias de cada serviço (o que está incluído, brindes…). */
  readonly extras: readonly Section[];
  readonly process?: Section;
  readonly packages: Packages;
  /** Outros blocos de pacotes, a seguir ao primeiro (fotografia: estúdio e eventos, ADR-045). */
  readonly morePackages?: readonly Packages[];
  readonly faq: readonly Faq[];
  readonly cta: CallToAction;
}

/** Cabeçalho de uma secção da Página Inicial (ADR-042): etiqueta, título e introdução. */
export interface HomeSectionText {
  readonly eyebrow: string;
  readonly heading: string;
  readonly intro?: string;
}

/**
 * Página Inicial (ADR-042, ecrã «Início» do Stitch, aprovado a 26/11). Os serviços vêm de CORE_SERVICES; os
 * números, logótipos, portfólio, testemunhos e o episódio do podcast vêm de home-showcase.ts (exemplos, D4).
 */
export interface HomePage {
  readonly seo: Seo;
  readonly kicker: string;
  readonly heading: string;
  readonly tagline: string;
  /** Duas frases curtas por baixo dos botões do herói. */
  readonly highlights: readonly string[];
  /** Fotografia ou vídeo do herói: identificador no catálogo da média (ADR-043). Sem ela, fica o desenho da marca. */
  readonly heroMedia?: string;
  readonly about: HomeSectionText & { readonly text: string; readonly logosLabel: string };
  readonly services: HomeSectionText;
  readonly portfolio: HomeSectionText;
  readonly process: Section;
  readonly portal: HomeSectionText & { readonly features: readonly Item[]; readonly cta: string };
  readonly podcast: HomeSectionText & {
    readonly studio: { readonly heading: string; readonly text: string; readonly features: readonly string[]; readonly cta: string };
  };
  readonly testimonials: HomeSectionText;
  readonly quote: HomeSectionText;
}
