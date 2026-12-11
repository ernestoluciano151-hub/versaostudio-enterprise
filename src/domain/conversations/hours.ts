// O horário de atendimento (ADR-048 §3.4): o horário publicado do site (SITE.hours), segunda a sexta, das 8h às 18h,
// hora de Luanda. Sem feriados nesta fase. Fora do horário, a conversa diz quando a equipa responde; a mensagem fica
// registada na mesma. Puro.
import { SITE } from "@/domain/content/site";

/** Luanda não tem hora de Verão: UTC+1 todo o ano. */
const LUANDA_OFFSET_MINUTES = 60;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
};

export const SERVICE_HOURS_NOTICE = "A equipa responde de segunda a sexta, das 8h às 18h. A sua mensagem fica registada.";

/** Dentro do horário: num dos dias publicados, entre a abertura (incluída) e o fecho (excluído), hora de Luanda. */
export function withinServiceHours(now: Date): boolean {
  const local = new Date(now.getTime() + LUANDA_OFFSET_MINUTES * 60_000);
  const day = WEEKDAYS[local.getUTCDay()]!;
  if (!(SITE.hours.days as readonly string[]).includes(day)) return false;
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  return minute >= minutesOf(SITE.hours.opens) && minute < minutesOf(SITE.hours.closes);
}
