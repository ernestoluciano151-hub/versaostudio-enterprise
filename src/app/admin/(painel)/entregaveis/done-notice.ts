// Os avisos de ?feito=<chave> no detalhe do entregável (falha 20; ver _lib/done-notice.ts).
import { pickNotice } from "../../_lib/done-notice";

export const DELIVERABLE_NOTICES = {
  retirado: "Retirado do cliente. Deixa de o ver e de o descarregar; um link já aberto expira em 5 minutos.",
  libertado: "Libertado ao cliente. Passa a descarregar sem o saldo liquidado; nada nas facturas nem no livro-razão mudou.",
  revogado: "Libertação revogada. O cliente volta a precisar do saldo liquidado e de uma cobrança registada.",
} as const;

export const doneNotice = (raw: string | string[] | undefined) => pickNotice(DELIVERABLE_NOTICES, raw);
