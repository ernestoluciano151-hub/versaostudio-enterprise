import { CLIENT_FACING, DELIVERABLE_STATUS_LABELS, type DeliverableStatus } from "@/domain/delivery/deliverable-admin";

// Etiqueta do estado de um entregável (ADR-027): com o cliente, em destaque; eliminado, a vermelho.
export function DeliverableStatusTag({ status }: { status: DeliverableStatus }) {
  const tone = status === "PURGED" ? "danger" : CLIENT_FACING.has(status) ? "client" : "internal";
  const cls = tone === "danger" ? "border-danger/50 text-danger" : tone === "client" ? "border-gold-light/50 text-gold-light" : "border-gold/30 text-on-surface-variant";
  return <span data-tone={tone} className={`w-fit rounded-full border px-2.5 py-0.5 text-xs ${cls}`}>{DELIVERABLE_STATUS_LABELS[status]}</span>;
}
