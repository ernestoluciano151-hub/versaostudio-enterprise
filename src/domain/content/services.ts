// As 4 páginas de serviço do site antigo (github.io, lido a 23/11/2026), no design novo (ADR-029 §2.4). Os factos
// (serviços, pacotes, prazos) são os de lá; o texto foi reescrito a 24/11 num tom mais próximo e sem travessões, a
// pedido do responsável. A filmagem com drone em 4K entra na produção (decisão do responsável, 24/11).
// Os preços da fotografia (ADR-045) são os que o responsável deu a 02/12/2026: estúdio e eventos.
import { VAT_NOTE, kz, priceText } from "./prices";
import type { ServicePage } from "./types";

const UPDATED = "2026-11-24";

export const SERVICES: readonly ServicePage[] = [
  {
    slug: "fotografia",
    name: "Fotografia",
    seo: {
      title: "Fotografia Profissional · Versão Digital · Luanda, Angola",
      description: "Fotografia profissional em Luanda para empresas, casamentos, eventos, aniversários, pedidos de casamento, palestras e workshops. Versão Digital.",
      path: "/servicos/fotografia",
      updated: "2026-12-02",
    },
    kicker: "Versão Digital · Luanda, Angola",
    heading: "Fotografia Profissional",
    tagline: "Corporativa · Eventos · Casamentos · Aniversários · Pedidos · Palestras",
    summary: "Fotografias que contam a sua história e ficam na memória. Levamos o equipamento, o olhar e a edição, e entregamos depressa.",
    offerings: {
      eyebrow: "O que fazemos",
      heading: "Serviços de Fotografia",
      intro: "Do retrato da equipa ao casamento, isto é o que fotografamos com mais frequência.",
      items: [
        { title: "Fotografia Corporativa", text: "Retratos da equipa, fotos de produto, o dia-a-dia do escritório e imagens para o site e as redes sociais." },
        { title: "Aniversários", text: "Da preparação da festa ao momento do bolo, fotografamos tudo para que nada se perca." },
        { title: "Cobertura de Eventos", text: "Conferências, lançamentos, feiras e galas. Trabalhamos com discrição e entregamos depressa." },
        { title: "Casamentos", text: "Do dia anterior à recepção, com um registo natural e artístico de cada detalhe." },
        { title: "Pedidos de Casamento", text: "Planeamos a sessão consigo, ao pormenor, para apanhar o momento do sim." },
        { title: "Palestras & Workshops", text: "Conferências, TEDx, workshops e formações, com imagens prontas para a comunicação e as redes sociais." },
        { title: "Gastronomia & Produto", text: "Pratos, menus e produtos fotografados para cardápios, redes sociais e publicidade." },
        { title: "Moda & Retratos", text: "Lookbooks, editoriais, influencers e retratos individuais, em estúdio ou no exterior." },
        { title: "Arquitectura & Imóveis", text: "Interiores, exteriores e empreendimentos, com imagens que ajudam a vender ou a arrendar." },
      ],
    },
    extras: [],
    process: {
      eyebrow: "Como Trabalhamos",
      heading: "O Nosso Processo",
      intro: "Do primeiro contacto à galeria com as fotos editadas, sabe sempre em que ponto estamos.",
      items: [
        { title: "Contacto", text: "Diga-nos o que precisa e a data do evento ou da sessão." },
        { title: "Briefing", text: "Combinamos o estilo, as referências e o que espera das fotos." },
        { title: "Sessão", text: "Fotografamos com discrição, para que todos estejam à vontade." },
        { title: "Entrega", text: "Editamos e entregamos numa galeria privada em até 5 dias úteis." },
      ],
    },
    packages: {
      eyebrow: "Investimento",
      heading: "Fotografia de Estúdio",
      label: "Estúdio",
      intro: "Ensaios em estúdio, com edição e retoque de pele incluídos. O preço e o prazo estão em cada pacote.",
      priceLabel: "A Negociar",
      items: [
        { name: "Mini", subtitle: "Ensaio normal · 1 foto", price: kz(4_000), features: ["15 minutos de sessão", "Edição profissional", "Retoque de pele avançado", "Entrega em 3 formatos, para Instagram, Facebook e WhatsApp", "Entrega em 3 dias"] },
        { name: "Essencial", subtitle: "Ensaio normal · 4 fotos", price: kz(14_500), features: ["35 minutos de sessão", "Edição profissional", "Retoque de pele avançado", "Entrega em 3 formatos, para Instagram, Facebook e WhatsApp", "Entrega em 48 horas"] },
        { name: "Premium", subtitle: "Ensaio corporativo · 4 fotos", price: kz(25_000), features: ["1 hora de sessão", "Edição premium", "Retoque de pele avançado", "Entrega em 3 formatos, para redes sociais, LinkedIn e impressão", "Entrega em 24 horas"] },
      ],
      notes: [`Entrega urgente: taxa de ${priceText(kz(3_000))}.`, VAT_NOTE],
    },
    morePackages: [
      {
        eyebrow: "Investimento",
        heading: "Fotografia de Eventos",
        label: "Eventos",
        intro: "Casamentos, pedidos de casamento e aniversários. Todas as fotografias são editadas e entregues num link.",
        priceLabel: "A Negociar",
        items: [
          { name: "Mini", subtitle: "Casamento · Pedidos · Aniversários", price: kz(120_000), features: ["100 fotografias editadas", "Entrega digital em link"] },
          { name: "Essencial", subtitle: "Casamento · Pedidos · Aniversários", price: kz(180_000), features: ["150 fotografias editadas", "Entrega digital em link", "Quadro A3"] },
          { name: "Premium", subtitle: "Casamento · Pedidos · Aniversários", price: kz(250_000), features: ["200 fotografias editadas", "Entrega digital em link", "Quadro A2"] },
        ],
        extras: {
          heading: "Extras",
          items: [
            { label: "Vídeo", price: kz(90_000), from: true },
            { label: "Álbum digital, 20 páginas", price: kz(80_000) },
            { label: "Álbum digital, 30 páginas", price: kz(110_000) },
          ],
        },
        notes: [VAT_NOTE],
      },
    ],
    faq: [
      { question: "Em quanto tempo recebo as fotos editadas?", answer: `No estúdio, cada pacote diz o prazo: 3 dias, 48 horas ou 24 horas. A entrega urgente tem uma taxa de ${priceText(kz(3_000))}. Nos eventos, a entrega padrão é em 5 dias úteis; para urgências, há entrega expressa em 48h com custo adicional.` },
      { question: "Quantas fotos estão incluídas?", answer: "Cada pacote diz quantas fotografias inclui: 1 ou 4 no estúdio, e 100, 150 ou 200 nos eventos. Todas são editadas, sem perder a naturalidade." },
      { question: "Trabalham fora de Luanda?", answer: "Sim, em todo o país. Fora de Luanda acresce uma taxa de deslocação, que depende da distância." },
      { question: "Como é feita a entrega das fotos?", answer: "Recebe o link de uma galeria privada, de onde pode descarregar todas as fotos em alta resolução." },
      { question: "É necessário pagar antecipadamente?", answer: "Pedimos 50% na reserva para garantir a data. O resto paga-se no dia da sessão ou na entrega." },
    ],
    cta: {
      eyebrow: "Marque a sua sessão",
      heading: "Já tem uma data?",
      text: "Diga-nos quando e onde. Respondemos com um orçamento sem compromisso.",
      whatsappText: "Olá! Quero agendar uma sessão fotográfica.",
    },
  },
  {
    slug: "videoclipes",
    name: "Video Clips",
    seo: {
      title: "Video Clips Profissionais · Versão Digital · Luanda Angola",
      description: "Videoclipes, spots, vídeos institucionais, cobertura de eventos e filmagem com drone em 4K, em Luanda. Produção completa da Versão Digital.",
      path: "/servicos/videoclipes",
      updated: UPDATED,
    },
    kicker: "Versão Digital · Luanda, Angola",
    heading: "Video Clips Profissionais",
    tagline: "Videoclipes · Spots · Institucionais · Eventos · Drone 4K",
    summary: "Da ideia ao vídeo final, tratamos de tudo: guião, filmagem, edição e entrega nos formatos de que precisa.",
    offerings: {
      eyebrow: "O que Produzimos",
      heading: "Serviços de Video Clip",
      intro: "Filmamos para músicos, marcas, empresas e eventos. Estes são os trabalhos mais pedidos.",
      items: [
        { title: "Video Clip Musical", text: "Para músicos e artistas: conceito, preparação, filmagem e pós-produção com efeitos visuais." },
        { title: "Videos de Artistas", text: "Bastidores, entrevistas, sessões de filmagem e mini-documentários para o YouTube e as redes sociais." },
        { title: "VSL (vídeo de vendas)", text: "Vídeos pensados para vender online, do guião à edição, com a atenção posta em quem compra." },
        { title: "Video Comercial", text: "Spots para televisão e redes sociais, apresentação de produtos e campanhas de lançamento." },
        { title: "Video Institucional", text: "A sua empresa, a equipa e o que fazem, num vídeo para o site, reuniões e eventos." },
        { title: "Conteúdo para Redes Sociais", text: "Reels, TikToks e Shorts gravados e editados para prender a atenção nos primeiros segundos." },
        { title: "Videos Formativos", text: "Cursos online, formações e tutoriais gravados com boa imagem e som limpo." },
        { title: "Mini-Documentário", text: "Histórias de marca e reportagens curtas sobre a sua empresa ou o seu projecto." },
        { title: "Cobertura de Eventos em Vídeo", text: "Conferências, galas, casamentos e eventos de empresa. Entregamos um resumo curto e a versão completa." },
        { title: "Filmagem com drone em 4K", text: "Imagens aéreas em 4K para videoclipes, eventos, imóveis e vídeos institucionais. Pode juntá-la a um plano Essencial ou Premium, ou pedir um orçamento à medida." },
      ],
    },
    extras: [
      {
        eyebrow: "Produção Completa",
        heading: "O que Está Incluído",
        intro: "Em cada projecto tratamos de todas as fases.",
        items: [
          { title: "Pré-Produção", text: "Briefing, guião, storyboard, escolha dos locais e planeamento técnico." },
          { title: "Produção", text: "Câmaras 4K, iluminação, captação de som e direcção criativa." },
          { title: "Pós-Produção", text: "Edição, correcção de cor, motion graphics, legendas e mistura de som." },
          { title: "Entrega", text: "O vídeo nos formatos do YouTube, do Instagram, da televisão e do seu site." },
        ],
      },
    ],
    packages: {
      eyebrow: "Investimento",
      heading: "Pacotes de Video",
      intro: "Cada vídeo é diferente. Conte-nos a ideia e enviamos uma proposta à medida.",
      priceLabel: "A Negociar",
      items: [
        { name: "Video Redes Sociais", subtitle: "1 vídeo · até 2 min", features: ["1 dia de rodagem", "Edição completa", "Color grading", "Legendas incluídas", "Formatos Instagram + TikTok", "Entrega em 7 dias"] },
        { name: "Video Clip / Comercial", subtitle: "produção completa", featured: "Mais Pedido", features: ["Pré-produção completa", "1 a 2 dias de filmagem", "Equipa técnica dedicada", "Edição + motion graphics", "Color grading cinematográfico", "Sound design", "Múltiplos formatos"] },
        { name: "Institucional / Documentário", subtitle: "projecto completo", features: ["Pré-produção e roteiro", "Múltiplos dias de rodagem", "Entrevistas e B-roll", "Edição narrativa", "Voz off profissional", "Música licenciada", "Versão longa + highlights"] },
      ],
    },
    faq: [
      { question: "Fazem filmagem com drone?", answer: "Sim, em 4K. Pode juntá-la a um plano Essencial ou Premium, ou contar-nos a actividade para fazermos um orçamento à medida." },
    ],
    cta: {
      eyebrow: "Comece o seu projecto",
      heading: "Tem uma ideia para um vídeo?",
      text: "Conte-nos o que quer filmar. O orçamento é gratuito.",
      whatsappText: "Olá! Quero saber mais sobre a produção de vídeo.",
    },
  },
  {
    slug: "design-branding",
    name: "Design & Branding",
    seo: {
      title: "Design & Identidade Visual · Versão Digital · Luanda Angola",
      description: "Logótipos, manual de marca, brindes corporativos e design gráfico profissional em Luanda, Angola. Versão Digital.",
      path: "/servicos/design-branding",
      updated: UPDATED,
    },
    kicker: "Versão Digital · Luanda, Angola",
    heading: "Design & Identidade Visual",
    tagline: "Logótipos · Branding · Impressão · Brindes Corporativos",
    summary: "Criamos marcas que se reconhecem à primeira vista, para empresas e para quem trabalha em nome próprio.",
    offerings: {
      eyebrow: "O que Criamos",
      heading: "Design & Identidade Visual",
      intro: "Do logótipo aos brindes, tudo com a mesma identidade.",
      items: [
        { title: "Logótipo Profissional", text: "3 conceitos distintos, 2 rondas de revisão e entrega em todos os formatos (AI, SVG, PNG, PDF) para uso digital e impresso." },
        { title: "Manual de Identidade Visual", text: "Guia completo da marca: paleta de cores, tipografia, usos correctos, aplicações em papel, digital e merchandising." },
        { title: "Papelaria Corporativa", text: "Cartão de visita, papel timbrado, envelope, pasta, assinatura de e-mail e materiais de escritório com identidade da marca." },
        { title: "Brindes Corporativos", text: "Design e produção de brindes com a marca da empresa: bonés, camisetas, canecas, cadernos, canetas, sacos e muito mais." },
        { title: "Templates para Redes Sociais", text: "10 a 20 modelos editáveis para publicações, stories e capas no Instagram, Facebook e LinkedIn, todos com a sua identidade." },
        { title: "Apresentações Corporativas", text: "Templates PowerPoint e Google Slides com identidade visual da marca para reuniões, pitches e propostas comerciais." },
        { title: "Marca Pessoal (Personal Brand)", text: "Identidade visual para influencers, consultores, coaches, speakers e profissionais liberais que querem destacar-se no mercado." },
        { title: "Design para Impressão", text: "Flyers, cartazes, banners, roll-ups, fachadas, embalagens, rótulos, menus e todos os materiais gráficos impressos." },
        { title: "Rebranding", text: "Renovação de identidade visual para marcas que precisam modernizar a imagem sem perder o reconhecimento conquistado." },
      ],
    },
    extras: [
      {
        eyebrow: "Brindes Corporativos",
        heading: "Personalizamos Tudo",
        intro: "Brindes com a identidade da sua empresa, para a equipa, eventos e acções de marketing.",
        items: [
          { title: "Bonés", text: "Bordado ou DTF" },
          { title: "Camisetas", text: "Serigrafia ou DTF" },
          { title: "Canecas", text: "Sublimação" },
          { title: "Cadernos", text: "UV / Serigrafia" },
          { title: "Canetas", text: "Gravura laser" },
          { title: "Sacos Tote", text: "Serigrafia" },
        ],
      },
    ],
    packages: {
      eyebrow: "Investimento",
      heading: "Pacotes de Design",
      intro: "O valor depende do que a sua marca precisa. O orçamento é gratuito e sem compromisso.",
      priceLabel: "A Negociar",
      items: [
        { name: "Identidade Base", subtitle: "start-ups e freelancers", features: ["Logótipo (3 conceitos + 2 rev.)", "Manual de marca básico", "Cartão de visita", "Assinatura de e-mail", "Ficheiros: AI, SVG, PNG, PDF", "Entrega em 10 dias úteis"] },
        { name: "Identidade Completa", subtitle: "empresas estabelecidas", featured: "Mais Escolhido", features: ["Logótipo (3 conceitos + 3 rev.)", "Manual de identidade completo", "Papelaria corporativa completa", "Pack templates redes sociais", "Apresentação corporativa", "Todos os formatos"] },
        { name: "Brindes Corporativos", subtitle: "design + produção", features: ["Design personalizado por peça", "Mockups de aprovação", "Ficheiros para impressão", "Apoio na escolha do fornecedor", "Acompanhamento da produção", "Orçamento por quantidade"] },
      ],
    },
    faq: [],
    cta: {
      eyebrow: "Vamos criar a sua marca",
      heading: "Uma marca nova, ou renovada?",
      text: "Fale-nos do seu negócio e enviamos uma proposta.",
      whatsappText: "Olá! Quero saber mais sobre os serviços de Design e Branding.",
    },
  },
  {
    slug: "edicao-video",
    name: "Edição de Vídeo",
    seo: {
      title: "Edição de Vídeo Profissional · Versão Digital · Luanda",
      description: "Edição de vídeo em Luanda: montagem, correcção de cor, motion graphics, legendas e reels. Envie o material e receba o vídeo pronto. Versão Digital.",
      path: "/servicos/edicao-video",
      updated: UPDATED,
    },
    kicker: "Versão Digital · Luanda, Angola",
    heading: "Edição de Vídeo Profissional",
    tagline: "Color Grading · Motion Graphics · Reels · Pós-produção Completa",
    summary: "Já gravou? Envie-nos o material e devolvemos o vídeo montado, com cor, som e legendas, pronto a publicar.",
    offerings: {
      eyebrow: "O que Fazemos",
      heading: "Serviços de Edição de Vídeo",
      intro: "Tratamos da pós-produção toda, ou só da parte de que precisa.",
      items: [
        { title: "Edição de Vídeo Completa", text: "Corte, montagem, sincronização de áudio, transições e entrega em resolução 4K ou Full HD para qualquer plataforma." },
        { title: "Color Grading Cinematográfico", text: "Correcção de cor e look criativo para dar ao seu vídeo o aspecto profissional e consistente que o destaca da concorrência." },
        { title: "Motion Graphics & Títulos", text: "Animações de texto, gráficos em movimento, intros, outros, lower thirds e efeitos visuais personalizados à sua marca." },
        { title: "Reels & Conteúdo Vertical", text: "Edição para Instagram Reels, TikTok e YouTube Shorts, com o ritmo, a música e os efeitos de cada rede." },
        { title: "Legendas & Tradução", text: "Legendas automáticas ou manuais em português, inglês ou francês. SRT, ASS e burn-in disponíveis para qualquer formato." },
        { title: "Sound Design & Mixagem", text: "Limpeza de ruído, equalização, mixagem de música e efeitos sonoros. Voz clara, música equilibrada, resultado profissional." },
        { title: "Highlights de Casamentos", text: "Um teaser de 2 a 5 minutos e o filme completo, com música licenciada e correcção de cor." },
        { title: "Edição de Conteúdo Publicitário", text: "Spots para redes sociais, YouTube Ads e TV. Edição rápida e persuasiva para maximizar o impacto da campanha." },
        { title: "Exportação Multi-Plataforma", text: "Entrega em todos os formatos e resoluções: Instagram, TikTok, YouTube, WhatsApp, TV e projecção. Sem perdas de qualidade." },
      ],
    },
    extras: [],
    process: {
      eyebrow: "O Nosso Processo",
      heading: "Como Funciona",
      intro: "Envie o material e nós tratamos do resto.",
      items: [
        { title: "Envio do Material", text: "Envie os ficheiros brutos via WeTransfer, Google Drive ou disco externo." },
        { title: "Briefing", text: "Partilhe referências, estilo pretendido e detalhes sobre o projecto." },
        { title: "Edição", text: "A nossa equipa edita com atenção ao detalhe e fidelidade à sua visão." },
        { title: "Entrega & Revisão", text: "Preview para aprovação. Ajustes incluídos. Entrega final em alta qualidade." },
      ],
    },
    packages: {
      eyebrow: "Investimento",
      heading: "Pacotes de Edição",
      intro: "O valor depende da duração e da complexidade do vídeo. O orçamento é gratuito.",
      priceLabel: "A Negociar",
      items: [
        { name: "Edição Básica", subtitle: "até 3 min editados", features: ["Corte e montagem", "Música de fundo", "Títulos básicos", "Exportação Full HD", "1 ronda de revisão", "Entrega em 3 dias úteis"] },
        { name: "Edição Profissional", subtitle: "até 10 min editados", featured: "Mais Pedido", features: ["Edição completa com montagem criativa", "Color grading profissional", "Motion graphics & títulos", "Sound design", "Legendas incluídas", "Exportação 4K multi-plataforma", "2 rondas de revisão"] },
        { name: "Reels & Shorts", subtitle: "pacote mensal · conteúdo", features: ["8 a 16 reels por mês", "Edição com efeitos tendência", "Legendas automáticas", "Música licenciada", "Formatos Reels + TikTok + Shorts", "Estratégia de publicação incluída"] },
      ],
    },
    faq: [],
    cta: {
      eyebrow: "Comece o seu projecto",
      heading: "Tem material à espera de edição?",
      text: "Diga-nos o que gravou e o que quer. Respondemos com um orçamento.",
      whatsappText: "Olá! Quero saber mais sobre os serviços de Edição de Vídeo.",
    },
  },
];

export function findService(slug: string): ServicePage | undefined {
  return SERVICES.find((s) => s.slug === slug);
}
