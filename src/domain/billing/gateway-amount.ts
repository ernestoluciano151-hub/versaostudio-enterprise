// Conversão entre a unidade menor (cêntimos, bigint) e o decimal que o gateway usa (ADR-046 §3, CLAUDE.md
// regra 1). Sempre por texto: nenhuma conta em vírgula flutuante. O gateway cobra em kwanzas, com duas casas.

export class GatewayAmountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GatewayAmountError";
  }
}

/** A única moeda cobrada por este gateway. */
export const GATEWAY_CURRENCY = "AOA";

const DECIMALS = 2;
const SCALE = 100n;
const DECIMAL_TEXT = /^(\d+)(?:\.(\d{1,2}))?$/;

/** 650000n → "6500.00". Só valores positivos: um pagamento de zero ou negativo não existe. */
export function minorToGatewayDecimal(amountMinor: bigint): string {
  if (amountMinor <= 0n) throw new GatewayAmountError("O montante de um pagamento é positivo.");
  const whole = amountMinor / SCALE;
  const cents = amountMinor % SCALE;
  return `${whole}.${cents.toString().padStart(DECIMALS, "0")}`;
}

/**
 * "6500", "6500.5", "6500.50" ou o número 6500.5 → 650000n / 650050n. Recusa negativos, mais de duas casas,
 * notação científica e tudo o que não seja um decimal simples: um montante que não se lê com certeza não
 * confirma um pagamento.
 */
export function gatewayDecimalToMinor(value: string | number): bigint {
  if (typeof value === "number" && !Number.isFinite(value)) throw new GatewayAmountError("Montante do gateway não é um número.");
  const text = typeof value === "number" ? String(value) : value.trim();
  const match = DECIMAL_TEXT.exec(text);
  if (!match) throw new GatewayAmountError("Montante do gateway num formato que não se reconhece.");
  const whole = BigInt(match[1]!);
  const cents = BigInt((match[2] ?? "").padEnd(DECIMALS, "0"));
  return whole * SCALE + cents;
}
