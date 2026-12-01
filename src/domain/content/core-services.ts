// Os 6 serviços da Versão Digital (ADR-042 D3, aprovado a 26/11). Fonte única para a Página Inicial, o
// pedido de orçamento e o «Novo pedido de serviço» do portal. Edição de vídeo e Design deixam de ser
// anunciados; as páginas /servicos/<slug> publicadas mantêm o endereço.

export type CoreServiceKey = "marketing" | "producao" | "fotografia" | "drone" | "podcast" | "redes";

export interface CoreService {
  /** Chave guardada nos pedidos (a mesma do pedido de orçamento, ADR-032). */
  readonly key: CoreServiceKey;
  readonly name: string;
  /** Rótulo curto por cima do nome. */
  readonly eyebrow: string;
  readonly text: string;
  /** Página do serviço, quando existe. */
  readonly href?: string;
}

export const CORE_SERVICES: readonly CoreService[] = [
  {
    key: "marketing",
    name: "Marketing Digital & Ads",
    eyebrow: "Campanhas e anúncios",
    text: "Campanhas no Google, no Facebook, no Instagram e no TikTok, com objectivos claros e um relatório que mostra o que cada kwanza trouxe.",
  },
  {
    key: "producao",
    name: "Produção Audiovisual",
    eyebrow: "Vídeo e cinema",
    text: "Vídeos institucionais, anúncios, videoclipes e cobertura de eventos. Tratamos do guião, da filmagem, da edição e do som.",
    href: "/servicos/videoclipes",
  },
  {
    key: "fotografia",
    name: "Fotografia Profissional",
    eyebrow: "Fotografia",
    text: "Empresas, produtos, eventos e retratos, em estúdio ou no local. As fotos chegam editadas numa galeria privada.",
    href: "/servicos/fotografia",
  },
  {
    key: "drone",
    name: "Imagens Aéreas com Drone",
    eyebrow: "Drone",
    text: "Filmagem e fotografia aérea em 4K para imobiliário, obras, turismo e grandes eventos.",
  },
  {
    key: "podcast",
    name: "Podcast & Estúdio",
    eyebrow: "Podcast e estúdio",
    text: "Gravamos o seu podcast ou videocast no nosso estúdio em Luanda, com várias câmaras, e entregamos os episódios e os cortes para as redes.",
  },
  {
    key: "redes",
    name: "Gestão de Redes Sociais",
    eyebrow: "Redes sociais",
    text: "Planeamos, criamos e publicamos o conteúdo da sua marca, com um relatório de alcance e interacções todos os meses.",
  },
] as const;

export const CORE_SERVICE_KEYS = CORE_SERVICES.map((s) => s.key) as unknown as readonly [CoreServiceKey, ...CoreServiceKey[]];

export function coreServiceName(key: string): string | undefined {
  return CORE_SERVICES.find((s) => s.key === key)?.name;
}
