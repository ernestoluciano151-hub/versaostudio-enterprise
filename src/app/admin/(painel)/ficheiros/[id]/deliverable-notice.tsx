import Link from "next/link";
import { DELIVERABLE_STATUS_LABELS, type DeliverableStatus } from "@/domain/delivery/deliverable-admin";
import { Alert } from "../../../_components/ui";

// ADR-027: o aviso «No entregável …» liga ao entregável (para quem tem deliverable:read) e diz o
// estado e se é protegido.
export interface NoticeDeliverable {
  readonly id: string;
  readonly title: string;
  readonly published: boolean;
  readonly status: DeliverableStatus;
  readonly isProtected: boolean;
}

export function DeliverableNotice({ deliverable: d, linked }: { deliverable: NoticeDeliverable; linked: boolean }) {
  const state = d.published ? "publicado ao cliente" : DELIVERABLE_STATUS_LABELS[d.status].toLowerCase();
  return (
    <Alert kind="info">
      No entregável{" "}
      {linked ? (
        <Link href={`/admin/entregaveis/${encodeURIComponent(d.id)}`} className="font-semibold text-gold-light underline underline-offset-4">«{d.title}»</Link>
      ) : <>«{d.title}»</>}
      {" "}({state}{d.isProtected ? ", protegido" : ""}).
      {d.published ? " Não se move nem se elimina enquanto estiver com o cliente." : null}
    </Alert>
  );
}
