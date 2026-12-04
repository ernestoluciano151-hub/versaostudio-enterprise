// Identificador nosso de cada cobrança no gateway (ADR-046 D9). A API exige no máximo 15 letras e algarismos,
// únicos. A aplicação do EasyPay é partilhada com o VN INVOICE, cujos identificadores começam por «VN»: o
// prefixo do site é outro, e cada sistema ignora os avisos de identificadores que não são seus.
//
// Função pura: a aleatoriedade vem de quem chama (16 bytes de um gerador criptográfico).

export const SITE_REF_PREFIX = "VD";
export const MERCHANT_REF_LENGTH = 15;

/** Algarismos e maiúsculas sem I nem O, que se confundem com 1 e 0 quando alguém dita a referência. */
const ALPHABET = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const RANDOM_LENGTH = MERCHANT_REF_LENGTH - SITE_REF_PREFIX.length;
const ENTROPY_BYTES = 16;
const SITE_REF = new RegExp(`^${SITE_REF_PREFIX}[${ALPHABET}]{${RANDOM_LENGTH}}$`);

export class MerchantRefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MerchantRefError";
  }
}

/**
 * 16 bytes aleatórios → «VD» + 13 caracteres. Os bytes são lidos como um inteiro de 128 bits e escritos
 * na base 34: o desvio em relação a uma distribuição uniforme é desprezável (34^13 ≈ 2^66).
 */
export function merchantRefFromEntropy(entropy: Uint8Array): string {
  if (entropy.length < ENTROPY_BYTES) throw new MerchantRefError("São precisos 16 bytes aleatórios para o identificador.");
  let n = 0n;
  for (let i = 0; i < ENTROPY_BYTES; i += 1) n = (n << 8n) | BigInt(entropy[i]!);
  const base = BigInt(ALPHABET.length);
  let out = "";
  for (let i = 0; i < RANDOM_LENGTH; i += 1) {
    out += ALPHABET[Number(n % base)]!;
    n /= base;
  }
  return SITE_REF_PREFIX + out;
}

/** Um identificador com a forma dos do site. Os de outro sistema da mesma aplicação dão `false`. */
export function isSiteMerchantRef(ref: string): boolean {
  return SITE_REF.test(ref);
}
