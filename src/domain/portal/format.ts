// Formatos do portal do cliente e da Página Inicial (ADR-042 D6): português de Angola, Kz com ponto como
// separador de milhares, datas DD/MM/AA e o fuso de Luanda. Funções puras, sem dependências.

const LUANDA = "Africa/Luanda";

/**
 * Montante na menor unidade (cêntimos, CLAUDE.md regra 1) para texto: `Kz 6.500.000` ou `Kz 1.250,50`.
 * Feito com bigint, sem passar por number: valores acima de 2^53 não perdem precisão.
 */
export function formatKz(amountMinor: bigint): string {
  const negative = amountMinor < 0n;
  const abs = negative ? -amountMinor : amountMinor;
  const units = abs / 100n;
  const cents = abs % 100n;
  const grouped = units.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const decimals = cents === 0n ? "" : `,${cents.toString().padStart(2, "0")}`;
  return `${negative ? "−" : ""}Kz ${grouped}${decimals}`;
}

function luandaParts(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat("pt-AO", {
    timeZone: LUANDA,
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/** `28/11/26`, no dia de Luanda (não no do servidor). */
export function formatShortDate(date: Date): string {
  const p = luandaParts(date);
  return `${p.day}/${p.month}/${p.year}`;
}

/** `28/11/26 14:32`, hora de Luanda. */
export function formatDateTime(date: Date): string {
  const p = luandaParts(date);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** Hora de Luanda (0–23), para a saudação. */
export function luandaHour(date: Date): number {
  return Number(luandaParts(date).hour);
}

/** «Bom dia» até às 12h, «Boa tarde» até às 19h, «Boa noite» depois, na hora de Luanda. */
export function greeting(date: Date): "Bom dia" | "Boa tarde" | "Boa noite" {
  const h = luandaHour(date);
  if (h >= 5 && h < 12) return "Bom dia";
  if (h >= 12 && h < 19) return "Boa tarde";
  return "Boa noite";
}

/** Dias de calendário de Luanda entre hoje e a data (negativo = já passou). */
export function daysUntil(target: Date, now: Date): number {
  const day = (d: Date) => {
    const p = luandaParts(d);
    return Date.UTC(2000 + Number(p.year), Number(p.month) - 1, Number(p.day));
  };
  return Math.round((day(target) - day(now)) / 86_400_000);
}

const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** Tamanho de ficheiro com vírgula decimal: `950 MB`, `8,4 GB`. Base 1024, como o sistema operativo do cliente mostra. */
export function formatFileSize(bytes: bigint | number): string {
  let value = typeof bytes === "bigint" ? Number(bytes) : bytes;
  if (!Number.isFinite(value) || value < 0) return "—";
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 || value >= 100 ? Math.round(value).toString() : (Math.round(value * 10) / 10).toString();
  return `${rounded.replace(".", ",")} ${SIZE_UNITS[unit]}`;
}

/** Iniciais para o avatar: «Manuel dos Santos» → «MS» (ignora partículas como «dos»). */
export function initials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !/^(da|das|de|do|dos|e)$/i.test(w));
  if (words.length === 0) return "?";
  const first = words[0]!.charAt(0);
  const last = words.length > 1 ? words[words.length - 1]!.charAt(0) : "";
  return `${first}${last}`.toUpperCase();
}
