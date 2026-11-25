import type { Metadata } from "next";
import Link from "next/link";
import { type DeletionRequestRow, listDeletions } from "@/application/governance/deletions";
import {
  DELETION_CHANNEL_LABELS, DELETION_STATUS_LABELS, DELETION_TARGET_LABELS, reasonLabel, subjectDaysLeft,
} from "@/domain/governance/deletion";
import { deletionDeps } from "@/infra/governance/container";
import { ActionForm, KeptField } from "../../_components/action-form";
import { Submit } from "../../_components/submit";
import { Alert, Section, formatDate } from "../../_components/ui";
import { pickNotice } from "../../_lib/done-notice";
import { requireStaff } from "../../_lib/guard";
import { approveDeletionAction, cancelDeletionAction, rejectDeletionAction } from "./actions";

export const metadata: Metadata = { title: "Autorizações" };

// Eliminações com autorização prévia (ADR-033). O titular (OWNER, deletion:approve) aprova ou recusa; quem pediu
// pode cancelar. Os pedidos do titular dos dados vêm à frente, com os dias que faltam para o prazo da política.
const NOTICES = {
  aprovado: "Aprovado. A eliminação foi feita e ficou registada.",
  recusado: "Recusado. Nada foi eliminado.",
  cancelado: "Pedido cancelado. Nada foi eliminado.",
} as const;

function Target({ row }: { row: DeletionRequestRow }) {
  const what = row.label ?? (row.status === "APPROVED" ? "Eliminado" : "Registo que já não existe");
  return (
    <p className="text-cream">
      <span className="text-on-surface-variant">{DELETION_TARGET_LABELS[row.entityType]}: </span>
      {row.href && row.status === "PENDING" ? <Link href={row.href} className="break-all text-gold-light underline underline-offset-4">{what}</Link> : <span className="break-all">{what}</span>}
    </p>
  );
}

function Reason({ row, now }: { row: DeletionRequestRow; now: Date }) {
  const r = row.reason;
  const days = r.subjectRequestedAt ? subjectDaysLeft(r.subjectRequestedAt, now) : null;
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="text-cream">{reasonLabel(r.reason, row.entityType)}</p>
      {r.channel && r.subjectRequestedAt ? (
        <p className="text-on-surface-variant">
          Pedido por {DELETION_CHANNEL_LABELS[r.channel].toLowerCase()} a {formatDate(r.subjectRequestedAt).split(",")[0]}
          {row.status === "PENDING" && days !== null ? (
            <span className={days <= 5 ? " font-semibold text-danger" : " text-gold-light"}>{days >= 0 ? ` · faltam ${days} dias para o prazo de 30` : ` · o prazo de 30 dias passou há ${-days} dias`}</span>
          ) : null}
        </p>
      ) : null}
      {r.note ? <p className="text-on-surface-variant">Nota: {r.note}</p> : null}
    </div>
  );
}

export default async function AuthorizationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { actor } = await requireStaff();
  const sp = await searchParams;
  const r = await listDeletions(deletionDeps(), actor);
  if (!r.ok) return <Alert kind="error">Não tem permissão para ver as autorizações de eliminação.</Alert>;
  const now = new Date();
  const notice = pickNotice(NOTICES, sp.feito);
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-3xl font-bold text-cream">Autorizações</h1>
        <p className="text-sm text-on-surface-variant">
          {r.canApprove
            ? "Eliminações pedidas pela equipa. Nada se apaga sem a sua aprovação. Os pedidos caducam ao fim de 14 dias, menos os feitos pela própria pessoa."
            : "As eliminações que pediu ficam aqui até o titular (OWNER) as aprovar ou recusar."}
        </p>
      </div>
      {notice ? <Alert kind="success">{notice}</Alert> : null}

      <Section title={`À espera${r.pending.length ? ` (${r.pending.length})` : ""}`}>
        {r.pending.length === 0 ? <p className="text-sm text-on-surface-variant">Não há pedidos à espera.</p> : null}
        <ul className="flex flex-col gap-4">
          {r.pending.map((row) => {
            const own = row.requestedById === actor.userId;
            const hidden = <input type="hidden" name="requestId" value={row.id} />;
            return (
              <li key={row.id} className="flex flex-col gap-3 rounded-xl border border-gold/30 p-4">
                <Target row={row} />
                <Reason row={row} now={now} />
                <p className="text-xs text-on-surface-variant">
                  Pedido por {row.requestedByName} a {formatDate(row.createdAt)}
                  {row.expiresAt ? ` · caduca a ${formatDate(row.expiresAt)}` : " · não caduca"}
                </p>
                {r.canApprove && !own ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <ActionForm action={approveDeletionAction}>
                      {hidden}
                      <p className="text-sm text-on-surface-variant">Elimina agora, em seu nome, com as regras de cada tipo.</p>
                      <div><Submit variant="danger">Aprovar e eliminar</Submit></div>
                    </ActionForm>
                    <ActionForm action={rejectDeletionAction}>
                      {hidden}
                      <KeptField label="Motivo da recusa (opcional)" name="decisionNote" maxLength={300} autoComplete="off" />
                      <div><Submit variant="ghost">Recusar</Submit></div>
                    </ActionForm>
                  </div>
                ) : own ? (
                  <ActionForm action={cancelDeletionAction}>
                    {hidden}
                    <div><Submit variant="ghost">Cancelar o pedido</Submit></div>
                  </ActionForm>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="Decididas" description="As 30 mais recentes, incluindo as eliminações feitas directamente pelo titular.">
        {r.recent.length === 0 ? <p className="text-sm text-on-surface-variant">Ainda não há decisões.</p> : null}
        <ul className="flex flex-col gap-3">
          {r.recent.map((row) => (
            <li key={row.id} className="flex flex-col gap-1 border-b border-gold/10 pb-3 text-sm last:border-0">
              <Target row={row} />
              <p className="text-on-surface-variant">
                {row.direct ? "Eliminado directamente" : DELETION_STATUS_LABELS[row.status]}
                {row.decidedByName ? ` por ${row.decidedByName}` : ""} a {formatDate(row.decidedAt)}
                {row.direct ? "" : ` · pedido por ${row.requestedByName}`} · {reasonLabel(row.reason.reason, row.entityType)}
              </p>
              {row.decisionNote ? <p className="text-on-surface-variant">Motivo da recusa: {row.decisionNote}</p> : null}
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
