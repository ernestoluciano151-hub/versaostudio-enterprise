// Página inicial (ADR-029 §2.4). Os factos são os do site antigo (github.io, lido a 23/11/2026) e os serviços
// os confirmados pelo responsável a 24/11 (site-publico-proposta.md, «Serviços e letra»). O texto foi reescrito
// a 24/11 num tom mais próximo, sem travessões («tem muito travessão, logo na cara que é IA»).
import type { HomePage } from "./types";

export const HOME: HomePage = {
  seo: {
    title: "Versão Digital · Agência de Marketing em Luanda, Angola",
    description: "Agência de marketing em Luanda. Fotografia, vídeo, filmagem com drone, design, redes sociais e campanhas pagas, feitos em Luanda.",
    path: "/",
    updated: "2026-11-24",
  },
  kicker: "Agência de marketing · Luanda, Angola",
  heading: "Transformamos marcas em referências",
  tagline: "Fotografia · Vídeo · Identidade visual · Redes sociais",
  services: {
    eyebrow: "O que fazemos",
    heading: "Serviços",
    intro: "Fotografamos, filmamos, desenhamos e cuidamos das suas redes. Pode contratar um serviço só ou juntar vários num plano.",
    items: [
      { category: "Audiovisual", title: "Fotografia Profissional", slug: "fotografia", text: "Empresas, eventos, casamentos, produtos e retratos. As fotos chegam editadas numa galeria privada em até 5 dias úteis." },
      { category: "Audiovisual", title: "Produção audiovisual e videoclipes", slug: "videoclipes", text: "Videoclipes, spots, vídeos institucionais, cobertura de eventos e filmagem com drone em 4K. Tratamos do guião à entrega." },
      { category: "Pós-produção", title: "Edição de Vídeo", slug: "edicao-video", text: "Já gravou? Envie-nos o material. Fazemos a montagem, a cor, as legendas e o som, e devolvemos o vídeo pronto a publicar." },
      { category: "Identidade visual", title: "Design e branding", slug: "design-branding", text: "Logótipo, manual de marca, papelaria, brindes com a sua marca e modelos para as redes sociais." },
      { category: "Áudio e vídeo", title: "Podcast e videocast", text: "Gravamos o seu podcast ou videocast em som e imagem, e editamos os episódios e os cortes para as redes." },
      { category: "Redes sociais", title: "Redes sociais e conteúdo vertical", text: "Planeamos, criamos e publicamos. Reels, TikToks e Shorts feitos para a sua marca, com um relatório todos os meses." },
      { category: "Marketing 360°", title: "Marketing 360° e tráfego pago", text: "Estratégia, campanhas pagas e acompanhamento dos resultados, para a sua marca crescer com consistência." },
    ],
  },
  process: {
    eyebrow: "Como trabalhamos",
    heading: "Do primeiro contacto à entrega",
    intro: "Sem surpresas: sabe o que vai receber, quando e quanto custa antes de começarmos.",
    items: [
      { title: "Conversa", text: "Conte-nos o que precisa. Ouvimos os seus objectivos e tiramos as dúvidas." },
      { title: "Proposta", text: "Enviamos uma proposta com o que está incluído, os prazos e o valor." },
      { title: "Produção", text: "A equipa põe mãos à obra e mantém-no a par em cada fase." },
      { title: "Entrega", text: "Entregamos no prazo, com revisões incluídas, e continuamos disponíveis depois." },
    ],
  },
  packages: {
    eyebrow: "Planos mensais",
    heading: "Planos de Marketing 360°",
    intro: "Para marcas que querem estar presentes todos os meses, sem ter de gerir fornecedores diferentes.",
    priceLabel: "A Negociar",
    items: [
      { name: "Essencial", subtitle: "mensal · marcas a começar", features: ["Gestão de 1 rede social", "12 publicações por mês", "4 stories por semana", "1 sessão fotográfica por mês", "Relatório mensal", "Apoio por WhatsApp"] },
      { name: "Profissional", subtitle: "mensal · marcas a crescer", featured: "Mais escolhido", features: ["Gestão de 2 redes sociais", "20 publicações por mês", "Stories todos os dias", "2 sessões fotográficas por mês", "1 vídeo curto por mês", "Plano de conteúdo", "Relatório quinzenal", "Atendimento prioritário"] },
      { name: "Premium", subtitle: "mensal · marcas estabelecidas", features: ["Gestão de 3 ou mais redes sociais", "Publicações sem limite", "Produção audiovisual todos os meses", "Campanha paga incluída", "Acompanhamento da identidade visual", "Estratégia 360°", "Reunião semanal"] },
    ],
  },
  cta: {
    eyebrow: "Vamos trabalhar juntos",
    heading: "Tem um projecto em mente?",
    text: "Fale connosco. O orçamento é gratuito e sem compromisso.",
    whatsappText: "Olá Versão Digital! Quero saber mais sobre os vossos serviços.",
    whatsappLabel: "Falar no WhatsApp",
  },
  contact: {
    eyebrow: "Contactos",
    heading: "Fale connosco",
    intro: "Pode ligar, escrever ou passar pelo estúdio. Respondemos em menos de 24 horas.",
  },
};
