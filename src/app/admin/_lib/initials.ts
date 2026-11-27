/** Iniciais para o avatar: primeira letra do primeiro e do último nome («Ângela M. Costa» → «ÂC»). */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = Array.from(parts[0]!)[0] ?? "";
  const last = parts.length > 1 ? (Array.from(parts[parts.length - 1]!)[0] ?? "") : "";
  return `${first}${last}`.toLocaleUpperCase("pt-AO");
}
