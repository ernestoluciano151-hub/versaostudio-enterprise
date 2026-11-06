// Dinheiro em inteiros na unidade menor (cêntimos) + código ISO-4217 (CLAUDE.md, regra 1).
// bigint, nunca number: um number perde precisão acima de 2^53 e soma 0.1 + 0.2 mal.

export type CurrencyCode = "AOA" | "EUR" | "USD";

export interface Money {
  readonly amountMinor: bigint;
  readonly currency: CurrencyCode;
}

export function money(amountMinor: bigint, currency: CurrencyCode): Money {
  return { amountMinor, currency };
}

export function isZero(value: Money): boolean {
  return value.amountMinor === 0n;
}
