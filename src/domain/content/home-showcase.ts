// Conteúdo DE EXEMPLO da Página Inicial (ADR-036 D4): números, logótipos de clientes, portfólio,
// testemunhos e o episódio do podcast. Tudo inventado para mostrar o desenho do Stitch.
//
// TODO: substituir por dados reais. Cada item tem `example: true`; ao pôr um item real, mudar para `false`.
// Em produção só aparecem os itens com `example: false` (CLAUDE.md: nenhum resultado de cliente publicado sem
// número verificável e autorização escrita). Uma secção sem itens reais não é mostrada.

export interface ShowcaseFlag {
  /** `true` enquanto o item for inventado. Só aparece fora da produção. */
  readonly example: boolean;
}

export interface TrustLogo extends ShowcaseFlag {
  /** Nome do cliente (texto alternativo do logótipo). */
  readonly name: string;
  /** Caminho do logótipo em /public. Sem logótipo, mostra-se um marcador genérico. */
  readonly logo?: string;
}

export interface Stat extends ShowcaseFlag {
  readonly value: string;
  readonly label: string;
  readonly note: string;
}

export type PortfolioCategory = "audiovisual" | "campanhas" | "podcast" | "foto-drone";

export interface PortfolioItem extends ShowcaseFlag {
  readonly category: PortfolioCategory;
  readonly tag: string;
  readonly title: string;
  readonly text: string;
  /** Resultado a mostrar no cartão. Só com número verificável e autorização escrita do cliente. */
  readonly result?: string;
  /** Fotografia ou vídeo do trabalho: identificador no catálogo da média (ADR-043). Sem ela, um fundo da marca. */
  readonly media?: string;
}

export interface Testimonial extends ShowcaseFlag {
  readonly quote: string;
  readonly role: string;
  readonly company: string;
}

export interface PodcastEpisode extends ShowcaseFlag {
  readonly number: number;
  readonly season: string;
  readonly title: string;
  readonly text: string;
  readonly duration: string;
  /** Ligações às plataformas. TODO: pôr os endereços reais do podcast. */
  readonly platforms: readonly { readonly name: string; readonly url?: string }[];
}

export const PORTFOLIO_FILTERS: readonly { readonly key: "todos" | PortfolioCategory; readonly label: string }[] = [
  { key: "todos", label: "Todos" },
  { key: "audiovisual", label: "Produção Audiovisual" },
  { key: "campanhas", label: "Campanhas Digitais" },
  { key: "podcast", label: "Podcasts & Estúdio" },
  { key: "foto-drone", label: "Fotografia & Drone" },
];

// TODO: substituir por dados reais (logótipos com autorização de cada cliente).
export const TRUST_LOGOS: readonly TrustLogo[] = [
  { name: "Cliente 1", example: true },
  { name: "Cliente 2", example: true },
  { name: "Cliente 3", example: true },
  { name: "Cliente 4", example: true },
  { name: "Cliente 5", example: true },
  { name: "Cliente 6", example: true },
];

// TODO: substituir por dados reais (contados na base ou confirmados pelo responsável).
export const STATS: readonly Stat[] = [
  { value: "+380", label: "Projectos entregues", note: "Vídeo, fotografia, campanhas e podcast", example: true },
  { value: "+85", label: "Empresas clientes", note: "Em Luanda e noutras províncias", example: true },
  { value: "8 anos", label: "A produzir em Luanda", note: "Com estúdio próprio", example: true },
  { value: "24 h", label: "Resposta ao orçamento", note: "Em dias úteis", example: true },
];

// TODO: substituir por dados reais (projectos com autorização escrita do cliente).
export const PORTFOLIO: readonly PortfolioItem[] = [
  {
    category: "audiovisual",
    tag: "Produção Audiovisual",
    title: "Filme institucional de um grupo empresarial",
    text: "Filme de apresentação com imagens aéreas em Luanda e Benguela, para o lançamento de uma nova área de negócio.",
    result: "+240% de alcance orgânico",
    example: true,
  },
  {
    category: "audiovisual",
    tag: "Cobertura de evento",
    title: "Aftermovie de uma conferência",
    text: "Filme do evento com várias câmaras e entrega no dia seguinte, para a banca e os seguros.",
    result: "+2.500 participantes",
    example: true,
  },
  {
    category: "podcast",
    tag: "Podcast & Estúdio",
    title: "Série de entrevistas com líderes",
    text: "Temporada de 12 episódios gravada em estúdio, com 48 cortes verticais para o LinkedIn e o TikTok.",
    result: "+120 mil visualizações",
    example: true,
  },
  {
    category: "campanhas",
    tag: "Marketing Digital & Ads",
    title: "Campanha de vendas imobiliárias",
    text: "Anúncios para Talatona e Luanda Sul, com os contactos entregues directamente à equipa de vendas.",
    result: "6,8× o investimento em vendas",
    example: true,
  },
  {
    category: "foto-drone",
    tag: "Drone",
    title: "Documentário de uma obra portuária",
    text: "Imagens aéreas e no terreno, em 4K, para apresentar o andamento da obra aos accionistas.",
    example: true,
  },
  {
    category: "campanhas",
    tag: "Gestão de Redes Sociais",
    title: "Nova imagem nas redes de uma cadeia de lojas",
    text: "Novo visual, calendário de publicações e regras de marca para todas as redes da empresa.",
    result: "+80% de menções",
    example: true,
  },
];

// TODO: substituir por testemunhos reais, com autorização escrita.
export const TESTIMONIALS: readonly Testimonial[] = [
  {
    quote: "A rapidez na entrega dos vídeos e o cuidado da equipa superaram as nossas expectativas no lançamento.",
    role: "Director Geral",
    company: "Empresa de engenharia e logística, Luanda",
    example: true,
  },
  {
    quote: "Com a Área do Cliente, a administração aprovou todos os cortes sem trocas intermináveis de e-mails.",
    role: "Directora de Marketing",
    company: "Sociedade de gestão de activos",
    example: true,
  },
  {
    quote: "Das filmagens no estúdio às campanhas, os pedidos de contacto aumentaram logo no primeiro trimestre.",
    role: "Administrador Executivo",
    company: "Grupo de retalho e distribuição",
    example: true,
  },
];

// TODO: substituir pelo episódio real mais recente e pelas ligações das plataformas.
export const PODCAST_EPISODE: PodcastEpisode = {
  number: 28,
  season: "Temporada 2026",
  title: "O futuro do investimento privado em Angola",
  text: "Uma conversa com líderes do sector financeiro sobre o crescimento das empresas e das marcas em Luanda.",
  duration: "54:19",
  platforms: [{ name: "Spotify" }, { name: "Apple Podcasts" }, { name: "YouTube" }],
  example: true,
};

/** O que se pode mostrar: fora da produção, tudo; em produção, só os itens reais. */
export function visibleItems<T extends ShowcaseFlag>(items: readonly T[], showExamples: boolean): readonly T[] {
  return showExamples ? items : items.filter((item) => !item.example);
}
