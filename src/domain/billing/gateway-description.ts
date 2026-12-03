// Descrição enviada ao gateway (ADR-046 §3). O gateway recusa caracteres especiais e a descrição aparece ao
// cliente no Multicaixa Express, no campo «Informação». Vai só com letras sem acento, algarismos e espaços.
// A descrição completa fica no nosso pedido de pagamento.

export const GATEWAY_DESCRIPTION_MAX = 60;
export const GATEWAY_DESCRIPTION_FALLBACK = "Pagamento Versao Digital";

export function gatewayDescription(text: string): string {
  const clean = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .replace(/ +/g, " ")
    .trim()
    .slice(0, GATEWAY_DESCRIPTION_MAX)
    .trim();
  return clean.length > 0 ? clean : GATEWAY_DESCRIPTION_FALLBACK;
}
