// Um pedido de eliminação à espera do titular (ADR-033): substitui o formulário de eliminar no detalhe.
import Link from "next/link";
import type { PendingSummary } from "@/application/governance/deletions";
import { formatDate } from "./ui";

export function PendingDeletion({ pending }: { pending: PendingSummary }) {
  return (
    <p role="status" className="rounded-xl border border-gold/40 px-4 py-3 text-sm text-gold-light">
      Eliminação pedida por {pending.requestedByName} a {formatDate(pending.createdAt)}, à espera do titular.{" "}
      <Link href="/admin/autorizacoes" className="underline underline-offset-4">Ver em Autorizações</Link>
    </p>
  );
}
