// Página Inicial (ADR-036, ecrã «Início» do Stitch; plano aprovado a 26/11). O texto é real e sem promessas
// que não possamos provar: nada de números, certificações nem clientes aqui. Os números, os logótipos, o
// portfólio, os testemunhos e o episódio do podcast são exemplos e vivem em home-showcase.ts (D4).
// Sem travessões (pedido do responsável a 24/11) e sem termos técnicos (prompt do portal).
import type { HomePage } from "./types";

export const HOME: HomePage = {
  seo: {
    title: "Versão Digital · Marketing e Audiovisual em Luanda",
    description: "Agência de marketing 360° e produção audiovisual em Luanda: campanhas digitais, vídeo, fotografia, drone, podcast e gestão de redes sociais.",
    path: "/",
    updated: "2026-11-26",
  },
  kicker: "Agência de Marketing 360° & Audiovisual · Luanda, Angola",
  heading: "Elevamos a Sua Marca com Produção Audiovisual de Cinema & Estratégia Digital",
  tagline:
    "Filmamos, fotografamos e criamos campanhas que trazem clientes. Uma só equipa em Luanda acompanha a sua marca do briefing aos resultados.",
  highlights: ["Filmagem em 4K e imagens aéreas com drone", "Estúdio próprio para podcast e vídeo"],
  about: {
    eyebrow: "Sobre nós",
    heading: "Uma só equipa para a imagem da sua marca",
    text:
      "Somos a Versão Digital, uma agência de marketing e produção audiovisual em Luanda. Juntamos a estratégia, a imagem e o conteúdo da sua marca: do anúncio ao filme institucional, da sessão fotográfica ao podcast. Sabe sempre o que vai receber, quando e quanto custa.",
    logosLabel: "Algumas das marcas com quem trabalhamos",
  },
  services: {
    eyebrow: "Soluções 360°",
    heading: "Do conceito à execução, com uma só equipa",
    intro: "Deixe de coordenar vários fornecedores. Tratamos da comunicação, da imagem e do conteúdo da sua marca num só lugar.",
  },
  portfolio: {
    eyebrow: "Trabalhos seleccionados",
    heading: "Projectos feitos em Angola",
    intro: "Uma selecção de trabalhos de vídeo, campanhas, podcast, fotografia e drone.",
  },
  process: {
    eyebrow: "Como trabalhamos",
    heading: "Um caminho claro, do briefing aos resultados",
    intro: "Sem surpresas no orçamento nem nos prazos. Em cada fase sabe o que está a acontecer.",
    items: [
      { title: "Briefing", text: "Conversamos sobre os seus objectivos, o público e o prazo, e saímos com metas claras." },
      { title: "Proposta", text: "Recebe uma proposta com o que está incluído, o calendário e o valor em kwanzas." },
      { title: "Produção", text: "Filmamos, fotografamos ou lançamos a campanha, e mantemo-lo a par em cada fase." },
      { title: "Entrega & Revisão", text: "Vê e aprova os cortes na Área do Cliente e descarrega as versões finais." },
      { title: "Resultados", text: "Acompanhamos o desempenho depois de publicar e ajustamos o que for preciso." },
    ],
  },
  portal: {
    eyebrow: "Área do Cliente",
    heading: "Acompanhe o seu projecto, fase a fase",
    intro:
      "Na Área do Cliente vê em que fase está cada projecto, aprova vídeos e fotos com comentários no ponto exacto, descarrega as entregas e consulta as suas facturas.",
    features: [
      { title: "Fases e prazos", text: "Cada projecto com a fase actual e a próxima entrega." },
      { title: "Aprovação com comentários", text: "Comente o vídeo no segundo exacto e aprove sem trocar e-mails." },
      { title: "Entregas prontas a descarregar", text: "As versões finais, em alta resolução, num só lugar." },
      { title: "Facturas", text: "As suas facturas e o que está por pagar, sempre à mão." },
    ],
    cta: "Entrar na Área do Cliente",
  },
  podcast: {
    eyebrow: "Podcast",
    heading: "Versão de Negócios Podcast",
    intro: "Conversas com quem move a economia e os negócios em Angola.",
    studio: {
      heading: "Grave o seu podcast connosco",
      text: "Tenha um podcast da sua empresa com boa imagem e bom som. Gravamos no nosso estúdio em Luanda, editamos os episódios e entregamos os cortes para as redes.",
      features: ["Gravação com várias câmaras", "Edição dos episódios completos", "Cortes verticais para as redes"],
      cta: "Agendar sessão de estúdio",
    },
  },
  testimonials: {
    eyebrow: "Testemunhos",
    heading: "O que dizem os nossos clientes",
  },
  quote: {
    eyebrow: "Pedido de orçamento",
    heading: "Peça a sua proposta",
    intro: "Conte-nos o que precisa. Respondemos em menos de 24 horas, num dia útil, com uma proposta em kwanzas.",
  },
};
