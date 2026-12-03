// Preços no site público (ADR-045). São texto do conteúdo, dados pelo responsável: o que se cobra continua a
// ser calculado no servidor (CLAUDE.md, regra 2). O valor guarda-se em `amountMinor` (BigInt, cêntimos de
// kwanza) e o texto «Kz 120.000» sai sempre dele: nenhum preço é escrito à mão numa frase. Puro, sem Next
// nem React.
import { formatKz } from "../portal/format";
import type { Package, Packages, Price } from "./types";

/** Os valores do site não incluem IVA (resposta do responsável a 02/12/2026: «sem iva»). */
export const PRICES_INCLUDE_VAT = false;

/** A nota que acompanha cada bloco de preços. */
export const VAT_NOTE = PRICES_INCLUDE_VAT ? "Valores com IVA incluído." : "Valores sem IVA.";

/** Um preço em kwanzas inteiros: `kz(120_000)` são Kz 120.000. */
export function kz(units: number): Price {
  if (!Number.isSafeInteger(units) || units <= 0) throw new Error(`preço inválido: ${units}`);
  return { amountMinor: BigInt(units) * 100n, currency: "AOA" };
}

/** «Kz 120.000», ou «Desde Kz 90.000» quando é um valor de partida. */
export function priceText(price: Price, from = false): string {
  const text = formatKz(price.amountMinor);
  return from ? `Desde ${text}` : text;
}

/** O valor em kwanzas, com ponto decimal, como o Schema.org pede: «120000» ou «4000.50». */
export function schemaPrice(price: Price): string {
  const units = price.amountMinor / 100n;
  const cents = price.amountMinor % 100n;
  return cents === 0n ? units.toString() : `${units}.${cents.toString().padStart(2, "0")}`;
}

/**
 * O nome do pacote que vai no pedido de orçamento: «Estúdio Mini», «Eventos Premium». Os dois blocos da
 * fotografia têm pacotes com o mesmo nome, e a equipa tem de saber qual foi pedido. O valor não vai no pedido:
 * quem o lê tira-o daqui, pelo nome, e não de um endereço que qualquer pessoa pode escrever.
 */
export function packageRequestName(packages: Packages, pkg: Package): string {
  return packages.label ? `${packages.label} ${pkg.name}` : pkg.name;
}

/** Todos os blocos de pacotes de uma página de serviço, pela ordem em que aparecem. */
export function packageGroups(service: { readonly packages: Packages; readonly morePackages?: readonly Packages[] }): readonly Packages[] {
  return [service.packages, ...(service.morePackages ?? [])];
}
