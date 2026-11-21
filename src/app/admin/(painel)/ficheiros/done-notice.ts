// Os avisos de ?feito=<chave> no detalhe do ficheiro (falha 20; ver _lib/done-notice.ts). Estas três
// acções fazem desaparecer a própria secção; a confirmação da partilha perdia-se assim em produção.
import { pickNotice } from "../../_lib/done-notice";

export const FILE_NOTICES = {
  verificacao: "A verificação vai ser repetida. O resultado aparece aqui dentro de minutos.",
  libertado: "Download libertado. Fica registado no livro de auditoria.",
  partilha: "Partilha com o cliente confirmada. Fica registada no livro de auditoria.",
} as const;

export const doneNotice = (raw: string | string[] | undefined) => pickNotice(FILE_NOTICES, raw);
