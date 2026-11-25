// Os avisos de ?feito=<chave> na lista dos pedidos (falha 20; ver _lib/done-notice.ts).
import { pickNotice } from "../../_lib/done-notice";

export const LEAD_NOTICES = {
  eliminado: "Pedido eliminado. Os dados da pessoa saíram da base; fica só o registo de que foi eliminado.",
  pedido: "Pedido de eliminação enviado ao titular. O pedido fica como está até ele aprovar em «Autorizações».",
} as const;

export const doneNotice = (raw: string | string[] | undefined) => pickNotice(LEAD_NOTICES, raw);
