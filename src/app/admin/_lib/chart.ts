// Escalas dos gráficos dos painéis: eixo a partir de zero, valores redondos, números à angolana.

/** Passo redondo (1, 2 ou 5 × 10ⁿ) que não fica abaixo de `raw`. Acima de 1 é sempre inteiro. */
export function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const step of [1, 2, 5]) {
    if (step * power >= raw) return step * power;
  }
  return 10 * power;
}

/**
 * Marcas do eixo, de 0 até ao primeiro múltiplo do passo que cobre o máximo, com no máximo `count`
 * intervalos. Contagens ficam em inteiros (9 → 0, 5, 10; nunca 2,5 e 7,5).
 */
export function ticks(max: number, count = 4): number[] {
  // Máximo inteiro (contagens, cêntimos): passo inteiro, nunca 0,5 pedidos.
  const raw = niceStep(max / count);
  const step = Number.isInteger(max) ? Math.max(1, raw) : raw;
  const top = Math.max(step, Math.ceil(max / step) * step);
  const marks: number[] = [];
  for (let i = 0; i * step <= top + step / 1e6; i++) marks.push(Number((i * step).toPrecision(12)));
  return marks;
}

const full = new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 1 });
const short = new Intl.NumberFormat("pt-AO", { notation: "compact", maximumFractionDigits: 1 });

/** Por extenso abaixo de 10 000 («1 284»), compacto daí para cima («12,9 mil»). */
export function compactNumber(value: number): string {
  return Math.abs(value) < 10_000 ? full.format(value) : short.format(value);
}

/** Posição de 0 a 100 (percentagem da altura) de um valor num eixo que vai de 0 a `top`. */
export function percentOf(value: number, top: number): number {
  if (top <= 0) return 0;
  return Math.min(100, Math.max(0, (value / top) * 100));
}
