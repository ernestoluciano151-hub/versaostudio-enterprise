// Relatório do mês para clientes de gestão de redes (ADR-042 Fase 4): alcance e interacções das publicações
// feitas no mês, a partir de SocialMediaPost (números contados, não dinheiro). Meses no fuso de Luanda (UTC+1,
// sem hora de Verão).

export type SocialPlatformValue = "INSTAGRAM" | "FACEBOOK" | "TIKTOK" | "LINKEDIN" | "YOUTUBE" | "WHATSAPP_STATUS" | "X";

export const PLATFORM_LABELS: Readonly<Record<SocialPlatformValue, string>> = {
  INSTAGRAM: "Instagram",
  FACEBOOK: "Facebook",
  TIKTOK: "TikTok",
  LINKEDIN: "LinkedIn",
  YOUTUBE: "YouTube",
  WHATSAPP_STATUS: "Estados do WhatsApp",
  X: "X",
};

export interface PostMetrics {
  readonly platform: SocialPlatformValue;
  readonly impressions: number;
  readonly reach: number;
  readonly engagements: number;
  readonly clicks: number;
  readonly shares: number;
  readonly saves: number;
}

export interface PlatformSummary {
  readonly platform: SocialPlatformValue;
  readonly posts: number;
  readonly reach: number;
  readonly engagements: number;
}

export interface SocialSummary {
  readonly posts: number;
  readonly impressions: number;
  readonly reach: number;
  readonly engagements: number;
  readonly clicks: number;
  readonly shares: number;
  readonly saves: number;
  /** Interacções por alcance, em décimas de ponto percentual (52 = 5,2 %); `null` sem alcance. */
  readonly engagementRatePerMille: number | null;
  /** Por plataforma, da com mais alcance para a com menos. */
  readonly byPlatform: readonly PlatformSummary[];
}

const count = (n: number) => (Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);

export function summarisePosts(posts: readonly PostMetrics[]): SocialSummary {
  const platforms = new Map<SocialPlatformValue, { posts: number; reach: number; engagements: number }>();
  let impressions = 0, reach = 0, engagements = 0, clicks = 0, shares = 0, saves = 0;
  for (const p of posts) {
    impressions += count(p.impressions);
    reach += count(p.reach);
    engagements += count(p.engagements);
    clicks += count(p.clicks);
    shares += count(p.shares);
    saves += count(p.saves);
    const agg = platforms.get(p.platform) ?? { posts: 0, reach: 0, engagements: 0 };
    agg.posts += 1;
    agg.reach += count(p.reach);
    agg.engagements += count(p.engagements);
    platforms.set(p.platform, agg);
  }
  const byPlatform = [...platforms.entries()]
    .map(([platform, v]) => ({ platform, ...v }))
    .sort((a, b) => b.reach - a.reach || a.platform.localeCompare(b.platform));
  return {
    posts: posts.length, impressions, reach, engagements, clicks, shares, saves,
    engagementRatePerMille: reach > 0 ? Math.round((engagements / reach) * 1000) : null,
    byPlatform,
  };
}

export interface ReportMonth {
  readonly year: number;
  /** 1–12 */
  readonly month: number;
}

const LUANDA_OFFSET_MS = 60 * 60 * 1000;

/** Início (incluído) e fim (excluído) do mês em Luanda, como instantes. */
export function luandaMonthRange({ year, month }: ReportMonth): { start: Date; end: Date } {
  return {
    start: new Date(Date.UTC(year, month - 1, 1) - LUANDA_OFFSET_MS),
    end: new Date(Date.UTC(year, month, 1) - LUANDA_OFFSET_MS),
  };
}

/** O mês de Luanda em que `date` cai. */
export function luandaMonthOf(date: Date): ReportMonth {
  const shifted = new Date(date.getTime() + LUANDA_OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1 };
}

/** O mês anterior ao de `date` em Luanda: o relatório «do mês» é o do mês fechado. */
export function previousLuandaMonth(date: Date): ReportMonth {
  const { year, month } = luandaMonthOf(date);
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

const MONTH_NAMES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"] as const;

export function monthLabel({ year, month }: ReportMonth): string {
  return `${MONTH_NAMES[month - 1]} de ${year}`;
}

export function isValidReportMonth(value: ReportMonth): boolean {
  return Number.isInteger(value.year) && value.year >= 2020 && value.year <= 2100 && Number.isInteger(value.month) && value.month >= 1 && value.month <= 12;
}

/** `2026-10` → mês, ou `null`. */
export function parseReportMonth(value: string | undefined): ReportMonth | null {
  const m = /^(\d{4})-(\d{2})$/.exec(value ?? "");
  if (!m) return null;
  const month = { year: Number(m[1]), month: Number(m[2]) };
  return isValidReportMonth(month) ? month : null;
}

/** `{2026, 10}` → `2026-10`. */
export function reportMonthKey(month: ReportMonth): string {
  return `${month.year}-${String(month.month).padStart(2, "0")}`;
}

/** Os últimos `count` meses fechados de Luanda, do mais recente para o mais antigo. */
export function recentReportMonths(now: Date, count: number): ReportMonth[] {
  const months: ReportMonth[] = [];
  let current = previousLuandaMonth(now);
  for (let i = 0; i < count; i++) {
    months.push(current);
    current = current.month === 1 ? { year: current.year - 1, month: 12 } : { year: current.year, month: current.month - 1 };
  }
  return months;
}
