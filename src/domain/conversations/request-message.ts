// A primeira mensagem da conversa de um pedido de serviço (ADR-048 §3.1): o serviço, a data pretendida e a descrição,
// escritos em nome do cliente. O pedido guarda a descrição inteira; a mensagem corta-a se não couber no limite das
// mensagens (2000 caracteres, o CHECK da base). Puro.
import { MESSAGE_MAX } from "@/domain/portal/messages";

const dayMonthYear = (d: Date): string => {
  const [y, m, day] = d.toISOString().slice(0, 10).split("-");
  return `${day}/${m}/${y}`;
};

export function requestMessageBody(input: { readonly serviceName: string; readonly desiredBy: Date | null; readonly description: string }): string {
  const head = [`Pedido de serviço: ${input.serviceName}`, input.desiredBy ? `Para: ${dayMonthYear(input.desiredBy)}` : null]
    .filter((l): l is string => l !== null).join("\n");
  const room = MESSAGE_MAX - head.length - 2;
  const description = input.description.length <= room ? input.description : `${input.description.slice(0, room - 1).trimEnd()}…`;
  return `${head}\n\n${description}`;
}
