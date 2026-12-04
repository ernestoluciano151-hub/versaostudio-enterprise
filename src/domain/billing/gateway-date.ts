// Datas trocadas com o gateway (ADR-046 D4). A AppyPay escreve as datas sem fuso («2022-01-01T15:00:00») e a
// documentação não diz qual é. Lê-se como UTC: se a hora for a de Luanda (UTC+1), a validade que guardamos fica
// uma hora depois da verdadeira, e nunca antes. Assim o site nunca fecha uma referência que ainda se pode pagar.
// A confirmar no ambiente de testes do gateway. Uma data com fuso explícito é respeitada.

const GATEWAY_DATE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})?$/;

/** «2022-01-01T15:00:00» → Date. O que não for uma data completa dá `null`: uma validade que não se lê não se guarda. */
export function parseGatewayDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const match = GATEWAY_DATE.exec(value.trim());
  if (!match) return null;
  const millis = (match[3] ?? "").slice(0, 3).padEnd(3, "0");
  const zone = match[4] ?? "Z";
  const offset = zone === "Z" || zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const date = new Date(`${match[1]}T${match[2]}.${millis}${offset}`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Date → «2022-01-01T15:00:00», em UTC e sem fuso, como o gateway escreve. */
export function toGatewayDate(date: Date): string {
  return date.toISOString().slice(0, 19);
}
