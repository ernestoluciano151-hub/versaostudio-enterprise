// Termos de utilização da Área do Cliente (ADR-042 Fase 3). Texto aprovado pelo responsável a 02/12/2026
// («ja aprovei»), na versão 2026-11-26.1: a página /termos está publicada e o rodapé do site liga para ela.
// Com TERMS_APPROVED a false, a página só existe fora de produção, com o aviso de rascunho, e o rodapé não a
// mostra. Um texto novo volta a false até ser aprovado. A página não entra no mapa do site.
//
// Mudar o texto = nova TERMS_VERSION. Quem activa um convite fica com a versão aceite no ClientInvitation.
import { PRIVACY_PATH } from "./quote";

export const TERMS_VERSION = "2026-11-26.1";
export const TERMS_UPDATED = "2026-11-26";
export const TERMS_PATH = "/termos";
/** Só é true com o texto desta versão aprovado pelo responsável (aprovado a 02/12/2026). */
export const TERMS_APPROVED = true;

export interface TermsSection {
  readonly heading: string;
  readonly paragraphs: readonly string[];
}

export const TERMS_PAGE = {
  title: "Termos de utilização da Área do Cliente",
  description: "As regras de utilização da Área do Cliente da Versão Digital: a sua conta, a confidencialidade das entregas, as aprovações e as facturas.",
  sections: [
    {
      heading: "A Área do Cliente",
      paragraphs: [
        "A Área do Cliente é o espaço reservado aos clientes da Versão Digital, Lda. para acompanhar os projectos, aprovar vídeos e fotos, descarregar as entregas e consultar as facturas.",
        "O acesso é dado por convite da nossa equipa, a pessoas indicadas pela empresa cliente.",
      ],
    },
    {
      heading: "A sua conta",
      paragraphs: [
        "A conta é pessoal. Não partilhe a palavra-passe nem os códigos de acesso que lhe enviamos. Cada pessoa da sua empresa deve ter a sua própria conta.",
        "Se suspeitar que alguém entrou com a sua conta, mude a palavra-passe e avise o seu gestor de conta.",
        "Podemos suspender o acesso em caso de uso indevido ou quando a relação com a sua empresa terminar.",
      ],
    },
    {
      heading: "Confidencialidade das entregas",
      paragraphs: [
        "Os vídeos, fotos e versões em revisão que vê na Área do Cliente são confidenciais até à entrega final. Não os divulgue antes disso sem acordo da Versão Digital.",
        "Os direitos de utilização das entregas finais são os que constam da proposta aceite.",
      ],
    },
    {
      heading: "Aprovações e pedidos de alterações",
      paragraphs: [
        "Quando aprova uma versão na Área do Cliente, essa aprovação fica registada em nome da sua empresa.",
        "Os pedidos de alterações seguem o que ficou acordado na proposta.",
      ],
    },
    {
      heading: "Facturas e pagamentos",
      paragraphs: [
        "Na Área do Cliente pode consultar e descarregar as facturas e os recibos, em kwanzas, e ver a referência de pagamento.",
        "Não há pagamento online na Área do Cliente. Os pagamentos fazem-se pelos meios indicados em cada factura.",
      ],
    },
    {
      heading: "Disponibilidade",
      paragraphs: [
        "Fazemos o possível para que a Área do Cliente esteja sempre disponível. Pode haver interrupções curtas para manutenção. Se precisar de uma entrega com urgência, fale com o seu gestor de conta.",
      ],
    },
    {
      heading: "Dados pessoais",
      paragraphs: [
        `Os dados da sua conta são tratados como descrito na Política de privacidade (${PRIVACY_PATH}).`,
      ],
    },
    {
      heading: "Alterações a estes termos",
      paragraphs: [
        "Quando estes termos mudarem, avisamos na Área do Cliente e indicamos a data da nova versão.",
      ],
    },
  ] satisfies readonly TermsSection[],
} as const;
