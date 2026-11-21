import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDeliverablePage } from "@/application/delivery/deliverables";
import {
  ACCESS_TYPE_LABELS, balanceLabel, canDetachFile, canWithdraw, clientViewLabel, isClientFacing,
} from "@/domain/delivery/deliverable-admin";
import { isSettled } from "@/domain/delivery/download-policy";
import { scopeOf } from "@/domain/identity/authorization";
import { formatBytes } from "@/domain/storage/storage-policy";
import { deliverables } from "@/infra/storage/container";
import { ActionForm, KeptField } from "../../../_components/action-form";
import { Submit } from "../../../_components/submit";
import { Alert, Section, formatDate } from "../../../_components/ui";
import { requireStaff } from "../../../_lib/guard";
import { ScanStatusTag } from "../../ficheiros/scan-tag";
import { deleteDeliverableAction, detachDeliverableFileAction, withdrawDeliverableAction } from "../actions";
import { DeliverableStatusTag } from "../status-tag";

export const metadata: Metadata = { title: "Entregável" };

// Detalhe de um entregável (ADR-027). As acções aparecem só a quem as pode usar e no estado em que
// fazem sentido; cada uma é autorizada outra vez no caso de uso. D3 (21/11): toda a equipa com
// deliverable:read vê «Bloqueado: pagamento pendente»; o saldo e a factura só quem tem ledger:read.
export default async function DeliverablePage({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requireStaff();
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) notFound();
  const r = await getDeliverablePage(deliverables(), actor, id);
  if (!r.ok) {
    if (r.code === "forbidden") return <Alert kind="error">Não tem permissão para ver os entregáveis.</Alert>;
    notFound();
  }
  const { deliverable: d, clientView, finance, deleteMode } = r.page;
  const can = {
    publish: scopeOf(actor, "deliverable:publish") !== null,
    delete: scopeOf(actor, "deliverable:delete") !== null,
    files: scopeOf(actor, "file:read") !== null,
  };
  const purged = d.status === "PURGED";
  const hidden = <input type="hidden" name="deliverableId" value={d.id} />;

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/admin/entregaveis" className="text-sm text-gold-light underline underline-offset-4">← Entregáveis</Link>
        <h1 className="break-all font-display text-2xl font-bold text-cream sm:text-3xl">{d.title}</h1>
        <span className="flex flex-wrap gap-2">
          <DeliverableStatusTag status={d.status} />
          {d.isProtected ? <span className="w-fit rounded-full border border-gold/30 px-2.5 py-0.5 text-xs text-on-surface-variant">Protegido</span> : null}
        </span>
      </div>

      {purged ? <Alert kind="info">Eliminado a {formatDate(d.purgedAt)}. Fica só o registo; os ficheiros saíram dele.</Alert> : null}
      {!purged ? (
        <Alert kind={clientView.kind === "payment_pending" ? "error" : "info"}>
          {clientViewLabel(clientView)}.
          {clientView.kind === "hidden" && d.status === "ARCHIVED" ? " Foi retirado do cliente." : null}
          {clientView.kind === "hidden" && d.status === "DRAFT" ? " Ainda não foi publicado." : null}
        </Alert>
      ) : null}

      {finance && d.isProtected && !purged ? (
        <Section title="Pagamento do projecto" description="Do livro-razão do projecto. Só quem tem acesso às finanças vê esta secção.">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <Item label="Saldo" value={finance.balances.length === 0 ? "Sem movimentos (saldo 0)" : finance.balances.map(balanceLabel).join(" · ")} />
            <Item label="Factura emitida" value={finance.hasIssuedInvoice ? "Sim" : "Não"} />
          </dl>
          {d.releasedAt ? null : !isSettled(finance.balances) || !finance.hasIssuedInvoice ? (
            <p className="text-sm text-on-surface-variant">
              O cliente só descarrega com o saldo liquidado em todas as moedas e pelo menos uma factura emitida.
            </p>
          ) : null}
        </Section>
      ) : null}

      <Section title="Detalhes">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Item label="Projecto" value={`${d.projectCode} · ${d.projectName}`} />
          <Item label="Cliente" value={d.clientName} />
          <Item label="Acesso" value={ACCESS_TYPE_LABELS[d.accessType]} />
          <Item label="Protegido" value={d.isProtected ? "Sim: o cliente só descarrega com o pagamento em dia" : "Não"} />
          <Item label="Criado" value={formatDate(d.createdAt)} />
          <Item label="Publicado" value={d.publishedAt ? formatDate(d.publishedAt) : "Nunca"} />
          {d.approvedAt ? <Item label="Aprovado" value={formatDate(d.approvedAt)} /> : null}
          <Item label="Prazo" value={d.expiresAt ? formatDate(d.expiresAt) : "Sem prazo"} />
          <Item label="Downloads do cliente" value={d.downloadLimit !== null ? `${d.downloadCount} de ${d.downloadLimit}` : String(d.downloadCount)} />
          {d.releasedAt ? <Item label="Libertado pela administração" value={`${formatDate(d.releasedAt)} · ${d.releaseReason ?? ""}`} /> : null}
        </dl>
        {d.description ? <p className="whitespace-pre-line text-sm text-cream">{d.description}</p> : null}
      </Section>

      <Section title="Ficheiros" description={purged ? undefined : canDetachFile(d) ? "Fora do cliente: pode tirar ficheiros. Ficam na biblioteca." : "Com o cliente: para tirar ficheiros, retire primeiro o entregável do cliente."}>
        {d.files.length === 0 ? <p className="text-sm text-on-surface-variant">Sem ficheiros.</p> : (
          <ul className="flex flex-col gap-2">
            {d.files.map((f) => (
              <li key={f.id} className="flex flex-col gap-2 rounded-xl border border-gold/20 px-4 py-3 text-sm">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  {can.files ? (
                    <Link href={`/admin/ficheiros/${encodeURIComponent(f.id)}`} className="break-all font-semibold text-cream underline-offset-4 hover:underline">{f.fileName}</Link>
                  ) : <span className="break-all font-semibold text-cream">{f.fileName}</span>}
                  <span className="text-xs text-on-surface-variant">{formatBytes(f.sizeBytes)} · {formatDate(f.uploadedAt)}{f.deletedAt ? " · eliminado" : ""}</span>
                </span>
                <ScanStatusTag file={f} />
                {can.publish && canDetachFile(d) ? (
                  <ActionForm action={detachDeliverableFileAction}>
                    {hidden}
                    <input type="hidden" name="fileId" value={f.id} />
                    <div><Submit variant="ghost">Tirar do entregável</Submit></div>
                  </ActionForm>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {can.publish && canWithdraw(d) ? (
        <Section title="Retirar do cliente" description="O cliente deixa de ver o entregável e de o descarregar logo a seguir; um link já aberto expira em 5 minutos. A data de publicação fica. Fica no livro de auditoria.">
          <ActionForm action={withdrawDeliverableAction}>
            {hidden}
            <label className="flex items-start gap-3 text-sm text-cream">
              <input type="checkbox" name="confirm" value="sim" required className="mt-1 size-5 shrink-0 accent-gold" />
              <span>Confirmo que quero retirar «{d.title}» de {d.clientName}.</span>
            </label>
            <div><Submit variant="danger">Retirar do cliente</Submit></div>
          </ActionForm>
        </Section>
      ) : null}

      {can.delete && deleteMode ? (
        <Section title="Eliminar" description={deleteMode === "hard"
          ? "Nunca foi publicado e não tem registos de acesso: apaga-se. Os ficheiros saem dele e ficam na biblioteca, como estão."
          : `${isClientFacing(d) ? "Está com o cliente: deixa de o ver logo a seguir. " : ""}Já foi publicado ou tem registos de acesso, por isso o registo fica, com o estado «Eliminado». Os ficheiros saem dele e ficam eliminados na biblioteca; restauram-se durante 30 dias. Fica no livro de auditoria.`}>
          <ActionForm action={deleteDeliverableAction}>
            {hidden}
            <KeptField label={`Para confirmar, escreva o título: ${d.title}`} name="confirm" required maxLength={400} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            <div><Submit variant="danger">Eliminar o entregável</Submit></div>
          </ActionForm>
        </Section>
      ) : null}
    </>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-on-surface-variant">{label}</dt>
      <dd className="break-words text-cream">{value}</dd>
    </div>
  );
}
