// Dados da empresa no site público, tal como estavam no site antigo (github.io, lido a 23/11/2026).
// O responsável confirma-os na revisão da SP-1 (SP-1.9). Nada aqui é segredo: é o que o site mostrava.
// Os e-mails vêm de contacts.ts (ADR-044): aqui não se escreve nenhum endereço.
import { mailboxAddress } from "./contacts";

const ADDRESS_LINE = "Rua N2, Casa N55";
const NEIGHBOURHOOD = "Bairro Cassenda";

/** Canónico sem `www` (ADR-029 §2.3, D3 aprovada a 23/11). */
export const SITE_URL = "https://versaodigitallda.com";

export const SITE = {
  name: "Versão Digital",
  /** Denominação e NIF da sociedade (prompt do portal, 26/11): no rodapé e nos dados estruturados. */
  legalName: "Versão Digital, Lda.",
  taxId: "5002174308",
  url: SITE_URL,
  locale: "pt_AO",
  slogan: "Transformamos marcas em referências.",
  about: "Criatividade, estratégia e imagem ao serviço da sua marca.",
  phone: "+244 939 183 513",
  phoneE164: "+244939183513",
  whatsapp: "244939183513",
  email: mailboxAddress("geral"),
  /**
   * `street` é o que a política de privacidade e o JSON-LD já mostravam: não muda (mudar o texto da política
   * exige versão nova e aprovação). O município entra à parte e só aparece em fullAddress().
   */
  address: {
    street: `${ADDRESS_LINE}, ${NEIGHBOURHOOD}`, line: ADDRESS_LINE, neighbourhood: NEIGHBOURHOOD, district: "Maianga", city: "Luanda", country: "AO",
    countryName: "Angola",
  },
  hours: { label: "Segunda a sexta, das 8h às 18h", whatsapp: "WhatsApp: sempre disponível", days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
  social: [
    { name: "Instagram", url: "https://www.instagram.com/versaodigitallda" },
    { name: "Facebook", url: "https://www.facebook.com/share/18ZgsbAdVi/" },
    { name: "TikTok", url: "https://www.tiktok.com/@verso.digital.lda" },
  ],
} as const;

/** A morada completa, como o responsável a deu a 01/12: no rodapé e na página de contactos. */
export function fullAddress(): string {
  const a = SITE.address;
  return `${a.city}-${a.district}, ${a.neighbourhood}, ${a.line}, ${a.city}, ${a.countryName}`;
}

/** Ligação para o WhatsApp com uma mensagem já escrita. */
export function whatsappUrl(text: string): string {
  return `https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent(text)}`;
}
