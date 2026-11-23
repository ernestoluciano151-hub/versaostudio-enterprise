// Página inicial com o texto do site antigo (github.io, lido a 23/11/2026), no design novo (ADR-029 §2.4).
// Fora: a barra «360° · 4+ · 100% · AO» (copywriting §5) e o formulário sem destino (volta na SP-3).
import type { HomePage } from "./types";

export const HOME: HomePage = {
  seo: {
    title: "Versão Digital · Agência de Marketing em Luanda, Angola",
    description: "Versão Digital — Agência de Marketing em Luanda, Angola. Fotografia, Video Clips, Design & Branding, Edição de Vídeo e Presença Online. Marketing 360°.",
    path: "/",
    updated: "2026-11-23",
  },
  kicker: "Agência de Marketing · Luanda, Angola",
  heading: "Transformamos Marcas em Referências",
  tagline: "Marketing 360° · Audiovisual · Identidade Visual · Presença Online",
  services: {
    eyebrow: "O que Oferecemos",
    heading: "Serviços Especializados",
    intro: "Da criação de identidade visual à produção audiovisual — tudo o que a sua marca precisa para se destacar no mercado angolano.",
    items: [
      { category: "Audiovisual", title: "Fotografia Profissional", slug: "fotografia", text: "Corporativa, eventos, casamentos, produtos e sessões artísticas. Entrega em galeria digital privada em até 5 dias." },
      { category: "Audiovisual", title: "Video Clips & Produção", slug: "videoclipes", text: "Video clips musicais, VSL, comerciais, institucionais e conteúdo para redes sociais — com pré e pós-produção completa." },
      { category: "Identidade Visual", title: "Design & Branding", slug: "design-branding", text: "Logótipos, manuais de marca, papelaria corporativa, brindes personalizados e templates para redes sociais." },
      { category: "Pós-Produção", title: "Edição de Vídeo", slug: "edicao-video", text: "Color grading, motion graphics, legendas, sound design e entrega multi-plataforma. Enviou o bruto, nós devolvemos o resultado." },
      { category: "Presença Online", title: "Gestão de Redes Sociais", text: "Estratégia de conteúdo, criação de posts, agendamento e análise de métricas. Mais seguidores, mais clientes." },
      { category: "Marketing 360°", title: "Estratégia & Consultoria", text: "Planeamento estratégico de marketing, análise de mercado angolano, posicionamento de marca e plano de crescimento." },
    ],
  },
  process: {
    eyebrow: "O Nosso Método",
    heading: "Como Trabalhamos",
    intro: "Um processo claro, transparente e orientado a resultados — desde o primeiro contacto à entrega final.",
    items: [
      { title: "Contacto Inicial", text: "Conversa inicial para entender os seus objectivos, desafios e expectativas." },
      { title: "Proposta & Plano", text: "Elaboramos uma proposta personalizada com prazos, entregas e investimento claro." },
      { title: "Execução", text: "A nossa equipa trabalha com precisão e criatividade para superar as expectativas." },
      { title: "Entrega & Acompanhamento", text: "Entregamos no prazo, com revisões incluídas e suporte pós-entrega." },
    ],
  },
  packages: {
    eyebrow: "Investimento",
    heading: "Planos de Marketing 360°",
    intro: "Pacotes mensais completos para marcas que querem crescer de forma consistente e profissional em Angola.",
    priceLabel: "A Negociar",
    items: [
      { name: "Essencial", subtitle: "mensal · marcas em início", features: ["Gestão de 1 rede social", "12 posts criados por mês", "4 stories por semana", "1 sessão fotográfica/mês", "Relatório mensal de métricas", "Suporte via WhatsApp"] },
      { name: "Profissional", subtitle: "mensal · marcas em crescimento", featured: "Mais Escolhido", features: ["Gestão de 2 redes sociais", "20 posts criados por mês", "Stories diários", "2 sessões fotográficas/mês", "1 vídeo curto por mês", "Estratégia de conteúdo", "Relatório quinzenal", "Suporte prioritário"] },
      { name: "Premium", subtitle: "mensal · marcas estabelecidas", features: ["Gestão de 3+ redes sociais", "Posts ilimitados", "Produção audiovisual mensal", "Campanha paga incluída", "Identidade visual contínua", "Estratégia 360° completa", "Reunião semanal de acompanhamento"] },
    ],
  },
  cta: {
    eyebrow: "Vamos Trabalhar Juntos",
    heading: "A Sua Marca Merece Ser Referência",
    text: "Contacte-nos hoje e receba um orçamento personalizado sem compromisso.",
    whatsappText: "Olá Versão Digital! Quero saber mais sobre os vossos serviços.",
    whatsappLabel: "Falar no WhatsApp",
  },
  contact: {
    eyebrow: "Fale Connosco",
    heading: "Vamos Conversar",
    intro: "Contacte-nos directamente. Respondemos em menos de 24 horas.",
  },
};
