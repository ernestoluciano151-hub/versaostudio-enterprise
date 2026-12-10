// Página de contacto com o formulário de orçamento e política de privacidade (SP-3, ADR-032). A versão de 24/11
// foi aprovada pelo responsável («aprovo a politica»). A de 25/11 acrescenta o Cloudflare Turnstile (SP-3.10),
// aprovada a 25/11 («aprovo a politica»). A 2026-11-25.2 acrescenta os pedidos registados no backoffice e o que
// fica quando se apaga (ADR-033), aprovada a 25/11 («Aprovo tudo»). A de 01/12 acrescenta as fotografias e os
// vídeos servidos pela Cloudflare (ADR-043 D7), aprovada a 01/12 («aprovo a politica»). A de 10/12 acrescenta os
// dados da conta da Área do Cliente (P-21, decidido a 07/12): PENDENTE de aprovação do texto pelo responsável antes
// de juntar. Mudar o texto exige sempre nova aprovação e nova versão.
import { PRIVACY_UPDATED, PRIVACY_VERSION } from "./quote";
import { SITE } from "./site";
import type { Seo } from "./types";

export const CONTACT_PAGE = {
  seo: {
    title: "Pedir orçamento · Versão Digital · Luanda, Angola",
    description: "Peça um orçamento para fotografia, vídeo, design ou marketing em Luanda. Respondemos em menos de 24 horas. Para urgências, fale connosco no WhatsApp.",
    path: "/contacto",
    updated: "2026-12-01",
  } satisfies Seo,
  kicker: "Contacto · Luanda, Angola",
  heading: "Pedir orçamento",
  intro: "Conte-nos o que precisa. Respondemos em menos de 24 horas, num dia útil, com uma proposta ou com as perguntas que faltarem.",
  urgentTitle: "É urgente?",
  urgentText: "Fale connosco já no WhatsApp. A mensagem vai escrita, só tem de a enviar.",
  done: "Recebemos o seu pedido. Vamos responder em menos de 24 horas, por telefone ou WhatsApp.",
} as const;

export interface PolicySection {
  readonly heading: string;
  readonly paragraphs: readonly string[];
}

export const PRIVACY_PAGE = {
  seo: {
    title: "Política de privacidade · Versão Digital",
    description: "Como a Versão Digital trata os dados do pedido de orçamento e da Área do Cliente: o que guardamos, para quê, por quanto tempo e como pedir para apagar.",
    path: "/politica-privacidade",
    updated: PRIVACY_UPDATED,
  } satisfies Seo,
  heading: "Política de privacidade",
  version: PRIVACY_VERSION,
  updated: PRIVACY_UPDATED,
  sections: [
    {
      heading: "Quem somos",
      paragraphs: [
        `A Versão Digital, Lda., com sede na ${SITE.address.street}, ${SITE.address.city}, ${SITE.address.countryName}, é responsável pelos dados pessoais que nos envia por este site. Para qualquer assunto sobre os seus dados, escreva para ${SITE.email} ou ligue ${SITE.phone}.`,
      ],
    },
    {
      heading: "Que dados recolhemos",
      paragraphs: [
        "No pedido de orçamento: o nome, o telefone, o e-mail, a empresa e o NIF (se os indicar), o serviço que procura, a faixa de orçamento (se a escolher) e a mensagem que escrever.",
        "Se nos fizer um pedido em pessoa, por telefone, WhatsApp ou e-mail, registamos os mesmos dados (nome, contacto, serviço e mensagem) e a forma como nos contactou, depois de o informarmos desta política.",
        "Para saber como chegou até nós: a página onde entrou, o site de onde veio e, se existirem, as etiquetas da campanha no endereço (utm).",
        "Para proteger o formulário de abusos: o endereço IP e o tipo de navegador. O formulário usa o Cloudflare Turnstile para confirmar que o pedido vem de uma pessoa e não de um programa automático. Não usamos cookies de publicidade. A contagem de visitas do site (Cloudflare Web Analytics) não usa cookies nem identifica quem visita.",
        "Na Área do Cliente: o nome e o e-mail de cada pessoa da sua empresa com acesso, a palavra-passe (guardada de forma que ninguém a consegue ler, nem a nossa equipa), a versão dos Termos e desta política que aceitou, e o que fizer lá dentro: os pedidos de serviço e os ficheiros que lhes juntar, as mensagens, e as aprovações e os comentários às propostas e aos trabalhos.",
        "Para proteger a sua conta: a data e a hora de cada entrada e das tentativas falhadas, o endereço IP e o tipo de navegador. A Área do Cliente só usa os cookies necessários para entrar e manter a sessão aberta, nenhum de publicidade: a sessão fecha-se ao fim de 8 horas sem uso e, no máximo, ao fim de 30 dias.",
      ],
    },
    {
      heading: "Para que usamos os dados",
      paragraphs: [
        "Só para responder ao seu pedido: contactá-lo, preparar a proposta e, se avançarmos, fazer o trabalho. Não vendemos nem cedemos os seus dados, e não lhe enviamos publicidade sem o seu acordo.",
        "Tratamos estes dados com o consentimento que nos dá ao enviar o pedido, como prevê a Lei n.º 22/11, de 17 de Junho (Lei da Protecção de Dados Pessoais).",
        "Na Área do Cliente, usamos os dados para lhe dar acesso, para acompanhar consigo os projectos, os pedidos, as propostas e as facturas da sua empresa, e para proteger a conta. Tratamo-los para cumprir o contrato de serviços com a sua empresa e os Termos que aceitou ao activar o acesso.",
      ],
    },
    {
      heading: "Onde ficam e quem tem acesso",
      paragraphs: [
        "Os pedidos ficam guardados num centro de dados da empresa Hetzner, na Alemanha, ou seja, fora de Angola. Quando entra um pedido, a nossa equipa recebe um aviso por e-mail, enviado através da Resend.",
        "A Cloudflare (Turnstile) recebe o endereço IP e o tipo de navegador só para confirmar que o pedido vem de uma pessoa.",
        "As fotografias e os vídeos do site são servidos pela Cloudflare. Ao vê-los, a Cloudflare recebe o seu endereço IP e o tipo de navegador, como em qualquer visita a uma página. Não usamos cookies para isso.",
        "Só a equipa da Versão Digital que trata de orçamentos vê os pedidos, com acesso protegido por palavra-passe e por um segundo código.",
        "Os dados da Área do Cliente ficam no mesmo centro de dados da Hetzner, na Alemanha. Os ficheiros que juntar aos pedidos e os trabalhos que lhe entregamos ficam guardados na Cloudflare. O convite, os códigos de entrada e os avisos da Área do Cliente são enviados por e-mail através da Resend.",
        "Quando a equipa lhe responde e não lê a resposta em 15 minutos, enviamos-lhe um e-mail de aviso, no máximo um por conversa por hora. O e-mail diz só que há uma mensagem nova, de quem e em que conversa: o texto da mensagem fica na Área do Cliente.",
        "Na sua empresa, cada pessoa com acesso vê os projectos, os pedidos, as propostas, as facturas e as mensagens da empresa. Na Versão Digital, vêem-nos e respondem o gestor de conta da sua empresa, a equipa que trabalha em cada projecto e a direcção da empresa; a administração pode lê-los.",
      ],
    },
    {
      heading: "Durante quanto tempo",
      paragraphs: [
        "Se não chegarmos a trabalhar juntos, apagamos o pedido 2 anos depois do último contacto. Se se tornar cliente, os dados passam a seguir as regras de conservação dos documentos de facturação.",
        "A conta da Área do Cliente mantém-se enquanto a sua empresa trabalhar connosco. Quando deixar de trabalhar, ou quando nos pedir, retiramos o acesso.",
        "As mensagens trocadas na Área do Cliente guardam-se enquanto a sua empresa for nossa cliente e mais 5 anos, como as facturas. Os restantes dados da conta são apagados 2 anos depois do último acesso, e as facturas ficam o tempo que a lei obriga. O registo das entradas na conta é guardado durante 2 anos.",
      ],
    },
    {
      heading: "Os seus direitos",
      paragraphs: [
        `Pode pedir para ver, corrigir ou apagar os seus dados, ou retirar o consentimento, a qualquer momento, por e-mail para ${SITE.email}. Respondemos no prazo de 30 dias. Pode também apresentar queixa à Agência de Protecção de Dados de Angola.`,
        "Quando pede para apagar, apagamos o pedido e os seus contactos da nossa base. Fica só o registo de que foi apagado, sem os seus dados.",
        "Na Área do Cliente, em «Definições», vê quem da sua empresa tem acesso. Para corrigir um nome ou um e-mail, ou para retirar o acesso a uma pessoa, escreva-nos para o mesmo endereço.",
      ],
    },
  ] satisfies readonly PolicySection[],
} as const;
