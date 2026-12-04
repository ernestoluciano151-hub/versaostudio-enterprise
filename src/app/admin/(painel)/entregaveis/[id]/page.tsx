import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDeliverablePage } from "@/application/delivery/deliverables";
import { deletionMode } from "@/application/governance/deletions";
import {
  ACCESS_TYPE_LABELS, RETENTION_MAX_YEARS, balanceLabel, canDetachFile, canRelease, canRevokeRelease, canWithdraw, clientViewLabel, isClientFacing,
  luandaDay,
} from "@/domain/delivery/deliverable-admin";
import { isSettled } from "@/domain/delivery/download-policy";
import { scopeOf } from "@/domain/identity/authorization";
import { formatBytes } from "@/domain/storage/storage-policy";
import { deletionDeps } from "@/infra/governance/container";
import { deliverables } from "@/infra/storage/container";
import { ActionForm, KeptField } from "../../../_components/action-form";
import { DeletionReasonFields } from "../../../_components/deletion-reason";
import { PendingDeletion } from "../../../_components/pending-deletion";
import { Submit } from "../../../_components/submit";
import { Alert, Section, formatDate } from "../../../_components/ui";
import { requireStaff } from "../../../_lib/guard";
import { formatDay } from "../../ficheiros/format";
import { ScanStatusTag } from "../../ficheiros/scan-tag";
import {
  deleteDeliverableAction, detachDeliverableFileAction, releaseAction, revokeReleaseAction, setRetentionAction, withdrawDeliverableAction,
} from "../actions";
import { doneNotice } from "../done-notice";
import { DeliverableStatusTag } from "../status-tag";

export const metadata: Metadata = { title: "Entregável" };

// Detalhe de um entregável (ADR-027). As acções aparecem só a quem as pode usar e no estado em que
// fazem sentido; cada uma é autorizada outra vez no caso de uso. D3 (21/11): toda a equipa com
// deliverable:read vê «Bloqueado: pagamento pendente»; o saldo e a factura só quem tem ledger:read.
export default async function DeliverablePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requireStaff();
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) notFound();
  const r = await getDeliverablePage(deliverables(), actor, id);
  if (!r.ok) {
    if (r.code === "forbidden") return <Alert kind="error">Não tem permissão para ver os entregáveis.</Alert>;
    notFound();
  }
  const { deliverable: d, clientView, finance, deleteMode, retention } = r.page;
  const can = {
    publish: scopeOf(actor, "deliverable:publish") !== null,
    delete: scopeOf(actor, "deliverable:delete") !== null,
    release: scopeOf(actor, "deliverable:release") !== null,
    files: scopeOf(actor, "file:read") !== null,
  };
  const purged = d.status === "PURGED";
  const notice = doneNotice(sp.feito);
  const hidden = <input type="hidden" name="deliverableId" value={d.id} />;
  // Só para o calendário do browser; quem valida é o caso de uso (parseRetentionDate).
  const today = new Date();
  const tomorrow = luandaDay(new Date(today.getTime() + 86_400_000));
  const maxDay = luandaDay(new Date(Date.UTC(today.getUTCFullYear() + RETENTION_MAX_YEARS, today.getUTCMonth(), today.getUTCDate())));
  // ADR-033: o OWNER elimina; os outros pedem. Um pedido pendente substitui o formulário.
  const deleteAs = deletionMode(actor, "DELIVERABLE");
  const pendingDelete = deleteAs && deleteMode
    ? (await deletionDeps().deletions.pendingFor(actor, "DELIVERABLE", [d.id], today)).get(d.id) ?? null
    : null;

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

      {notice ? <Alert kind="success">{notice}</Alert> : null}
      {purged ? <Alert kind="info">Eliminado a {formatDate(d.purgedAt)}. Fica só o registo; os ficheiros saíram dele.</Alert> : null}
      {!purged ? (
        <Alert kind={clientView.kind === "payment_pending" ? "error" : "info"}>
          {clientViewLabel(clientView)}.
          {clientView.kind === "hidden" && d.status === "ARCHIVED" ? " Foi retirado do cliente." : null}
          {clientView.kind === "hidden" && d.status === "DRAFT" ? " Ainda não foi publicado." : null}
        </Alert>
      ) : null}

      {retention === "due" ? (
        <Alert kind="error">
          A data de retenção passou ({formatDay(d.purgeAt)}). Nada é eliminado sozinho: reveja o entregável e elimine-o em baixo, ou mude a data.
        </Alert>
      ) : null}

      {finance && d.isProtected && !purged ? (
        <Section title="Pagamento do projecto" description="Do livro-razão do projecto. Só quem tem acesso às finanças vê esta secção.">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <Item label="Saldo" value={finance.balances.length === 0 ? "Sem movimentos (saldo 0)" : finance.balances.map(balanceLabel).join(" · ")} />
            <Item label="Cobrança registada" value={finance.hasRegisteredCharge ? "Sim" : "Não"} />
          </dl>
          {d.releasedAt ? null : !isSettled(finance.balances) || !finance.hasRegisteredCharge ? (
            <p className="text-sm text-on-surface-variant">
              O cliente só descarrega com o saldo liquidado em todas as moedas e pelo menos uma cobrança registada no projecto (um pedido de pagamento ou uma factura).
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
          {!purged ? <Item label="Retenção" value={d.purgeAt ? `${formatDay(d.purgeAt)}${retention === "due" ? " (vencida)" : ""}` : "Sem data"} /> : null}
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

      {can.release && canRelease(d) ? (
        <Section title="Libertar ao cliente" description="O cliente passa a descarregar sem o saldo liquidado (projecto sem custo, acordo comercial). Não mexe em facturas, pagamentos nem no livro-razão. O saldo deste momento e a justificação ficam no livro de auditoria (crítico).">
          <ActionForm action={releaseAction}>
            {hidden}
            <KeptField label="Justificação (10 a 500 caracteres)" name="reason" required minLength={10} maxLength={500} />
            <div><Submit variant="danger">Libertar ao cliente</Submit></div>
          </ActionForm>
        </Section>
      ) : null}

      {can.release && canRevokeRelease(d) ? (
        <Section title="Revogar a libertação" description="O cliente volta a precisar do saldo liquidado e de uma cobrança registada para descarregar. Um link já aberto expira em 5 minutos. Fica no livro de auditoria (crítico).">
          <ActionForm action={revokeReleaseAction}>
            {hidden}
            <label className="flex items-start gap-3 text-sm text-cream">
              <input type="checkbox" name="confirm" value="sim" required className="mt-1 size-5 shrink-0 accent-gold" />
              <span>Confirmo que quero revogar a libertação de «{d.title}».</span>
            </label>
            <div><Submit variant="danger">Revogar a libertação</Submit></div>
          </ActionForm>
        </Section>
      ) : null}

      {can.delete && !purged ? (
        <Section title="Retenção" description="O dia em que o entregável deve ser revisto para eliminação. Nada é eliminado sozinho: nesse dia aparece em «Retenção vencida» na lista, e quem elimina decide. Deixe vazio para tirar a data.">
          <ActionForm action={setRetentionAction}>
            {hidden}
            <KeptField label="Data de retenção" name="purgeAt" type="date" fallback={d.purgeAt ? luandaDay(d.purgeAt) : ""} min={tomorrow} max={maxDay} hint={`De ${formatDay(new Date(`${tomorrow}T00:00:00+01:00`))} até ${RETENTION_MAX_YEARS} anos.`} />
            <div><Submit variant="ghost">Guardar a data</Submit></div>
          </ActionForm>
        </Section>
      ) : null}

      {can.delete && deleteMode ? (
        <Section title="Eliminar" description={deleteMode === "hard"
          ? "Nunca foi publicado e não tem registos de acesso: apaga-se. Os ficheiros saem dele e ficam na biblioteca, como estão."
          : `${isClientFacing(d) ? "Está com o cliente: deixa de o ver logo a seguir. " : ""}Já foi publicado ou tem registos de acesso, por isso o registo fica, com o estado «Eliminado». Os ficheiros saem dele e ficam eliminados na biblioteca; restauram-se durante 30 dias. Fica no livro de auditoria.`}>
          {pendingDelete ? (
            <PendingDeletion pending={pendingDelete} />
          ) : (
            <ActionForm action={deleteDeliverableAction}>
              {hidden}
              <KeptField label={`Para confirmar, escreva o título: ${d.title}`} name="confirm" required maxLength={400} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
              <DeletionReasonFields target="DELIVERABLE" mode={deleteAs ?? "request"} today={luandaDay(new Date())} />
              <div><Submit variant="danger">{deleteAs === "request" ? "Pedir a eliminação" : "Eliminar o entregável"}</Submit></div>
            </ActionForm>
          )}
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
