import type { HistoryAction } from "@/application/storage/ports";

/** Só o dia, no fuso de Luanda. */
export function formatDay(date: Date | null): string {
  if (!date) return "—";
  return new Intl.DateTimeFormat("pt-AO", { dateStyle: "medium", timeZone: "Africa/Luanda" }).format(date);
}

export const HISTORY_LABELS: Record<HistoryAction, string> = {
  VIEW: "Visto", DOWNLOAD: "Descarregado", PREVIEW: "Pré-visualizado", SHARE_LINK_CREATED: "Link partilhado", DELETE: "Eliminado",
  UPLOAD_STARTED: "Envio iniciado", UPLOAD_COMPLETED: "Envio concluído", UPLOAD_ABORTED: "Envio cancelado", UPLOAD_REJECTED: "Envio recusado",
  ACCESS_DENIED: "Acesso recusado", RENAMED: "Renomeado", MOVED: "Movido", CATEGORY_CHANGED: "Categoria alterada", VERSION_ADDED: "Nova versão",
  RESTORED: "Restaurado", PURGE_REQUESTED: "Eliminação definitiva pedida", PURGED: "Eliminado do armazenamento",
  SCAN_CLEAN: "Verificado: sem ameaças", SCAN_BLOCKED: "Bloqueado: ameaça detectada", SCAN_CHECKSUM_MISMATCH: "Bloqueado: SHA-256 diferente",
  SCAN_SKIPPED: "Não analisado pelo antivírus; SHA-256 verificado", SCAN_ERROR: "Erro na verificação", SCAN_REQUESTED: "Verificação repetida",
  SCAN_RELEASED: "Download libertado por um OWNER (não analisado)",
  SCAN_SHARE_CONFIRMED: "Partilha com o cliente confirmada (não analisado)",
};
