// O comprovativo de pagamento enviado ao cliente por e-mail (ADR-046 D6). Função pura: recebe os dados gravados ao
// confirmar o pagamento e devolve o assunto e as linhas. O HTML e o envio ficam na infra. Não é uma factura: a
// factura continua a ser emitida no VN INVOICE, e o texto di-lo.
import { SITE } from "../content/site";
import { formatDateTime } from "../portal/format";
import { PAYEE, formatRequestAmount, groupReference, publicFirstName, type RequestPaymentMethod } from "./payment-request";

/** O que o comprovativo mostra, como ficou gravado na fila quando o pagamento foi confirmado. */
export interface ReceiptFacts {
  readonly clientName: string;
  readonly description: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly capturedAt: Date;
  /** O identificador do pagamento no gateway: serve de número do comprovativo. */
  readonly receiptNumber: string;
  readonly entity: string | null;
  readonly reference: string | null;
  /** Como foi pago (ADR-049). Os comprovativos gravados antes de haver cash e TPA são todos por referência. */
  readonly method: RequestPaymentMethod;
  /** O n.º do talão, num pagamento por TPA. */
  readonly slip: string | null;
}

export interface ReceiptContent {
  readonly subject: string;
  readonly greeting: string;
  readonly intro: string;
  /** Rótulo e valor, pela ordem em que aparecem. */
  readonly rows: readonly (readonly [string, string])[];
  readonly notes: readonly string[];
  readonly signature: string;
}

/** Tira quebras de linha e espaços a mais de um texto que vai para o assunto ou para uma linha. */
const oneLine = (value: string): string => value.replace(/\s+/g, " ").trim();

export function receiptContent(facts: ReceiptFacts): ReceiptContent {
  const amount = formatRequestAmount(facts.amountMinor, facts.currency);
  const first = publicFirstName(facts.clientName);
  const method = methodLine(facts);
  return {
    subject: `Comprovativo de pagamento · ${amount} · Versão Digital`.slice(0, 150),
    greeting: first === "" ? "Olá," : `Olá ${oneLine(first)},`,
    intro: "Recebemos o seu pagamento. Obrigado.",
    rows: [
      ["Comprovativo n.º", facts.receiptNumber],
      ["Pago a", `${PAYEE.name} (NIF ${PAYEE.taxId})`],
      ["Descrição", oneLine(facts.description)],
      ["Montante", amount],
      ["Data", `${formatDateTime(facts.capturedAt)} (hora de Luanda)`],
      ["Forma de pagamento", method],
    ],
    notes: [
      "Este e-mail confirma o pagamento. Não é uma factura: a factura é emitida à parte.",
      `Dúvidas? Responda a este e-mail ou fale connosco pelo WhatsApp: ${SITE.phone}.`,
    ],
    signature: "Versão Digital · Luanda",
  };
}

function methodLine(facts: ReceiptFacts): string {
  if (facts.method === "CASH") return "Cash (numerário), ao balcão";
  if (facts.method === "POS_TERMINAL") return facts.slip === null ? "TPA (cartão Multicaixa), ao balcão" : `TPA (cartão Multicaixa), talão n.º ${oneLine(facts.slip)}`;
  return facts.entity !== null && facts.reference !== null
    ? `Pagamento por referência (entidade ${facts.entity}, referência ${groupReference(facts.reference)})`
    : "Pagamento por referência";
}

/** Um endereço de e-mail com forma aceitável para enviar. A validação a sério é a do fornecedor. */
export function isSendableEmail(value: string): boolean {
  return value.length <= 320 && /^[^\s<>@,;"]+@[^\s<>@,;"]+\.[A-Za-z]{2,}$/.test(value);
}
