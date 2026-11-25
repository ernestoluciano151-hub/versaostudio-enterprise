import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deletionMode } from "@/application/governance/deletions";
import { getFilePage } from "@/application/storage/library";
import { luandaDay } from "@/domain/governance/deletion";
import { scopeOf } from "@/domain/identity/authorization";
import { FILE_KIND_LABELS } from "@/domain/storage/library";
import {
  SCAN_RELEASE_REASON, SHARE_CONFIRMATION_TEXT, type ScanOrigin, type ScanStatus, isReleasable, isRestorable, isShareConfirmable, notScannedNotice,
  scanGate, scanStatusLabel,
} from "@/domain/storage/scan";
import { formatBytes } from "@/domain/storage/storage-policy";
import { deletionDeps } from "@/infra/governance/container";
import { library } from "@/infra/storage/container";
import { ActionForm, KeptField } from "../../../_components/action-form";
import { DeletionReasonFields } from "../../../_components/deletion-reason";
import { PendingDeletion } from "../../../_components/pending-deletion";
import { Submit } from "../../../_components/submit";
import { Alert, Section, formatDate } from "../../../_components/ui";
import { requireStaff } from "../../../_lib/guard";
import {
  confirmClientShareAction, deleteFileAction, moveFileAction, purgeFileAction, releaseUnscannedFileAction, renameFileAction, rescanFileAction, restoreFileAction,
  setFileCategoryAction,
} from "../actions";
import { doneNotice } from "../done-notice";
import { HISTORY_LABELS, formatDay } from "../format";
import { DeliverableNotice } from "./deliverable-notice";

export const metadata: Metadata = { title: "Ficheiro" };

const select = "min-h-11 w-full rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream";

// Detalhe de um ficheiro (ST-7.1 a ST-7.3). As acções aparecem só a quem as pode usar e no estado
// em que fazem sentido; cada uma é autorizada outra vez no caso de uso.
export default async function FilePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requireStaff();
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) notFound();
  const r = await getFilePage(library(), actor, id);
  if (!r.ok) {
    if (r.code === "forbidden") return <Alert kind="error">Não tem permissão para ver a biblioteca de ficheiros.</Alert>;
    notFound();
  }
  const { file, history, options } = r.page;
  const can = {
    download: scopeOf(actor, "file:download") !== null,
    update: scopeOf(actor, "file:update") !== null,
    upload: scopeOf(actor, "file:upload") !== null,
    delete: scopeOf(actor, "file:delete") !== null,
    purge: scopeOf(actor, "file:purge") !== null,
    release: scopeOf(actor, "file:release_unscanned") !== null,
    share: scopeOf(actor, "deliverable:publish") !== null,
  };
  const purged = file.purgedAt !== null;
  const notice = doneNotice(sp.feito);
  const active = file.deletedAt === null && !purged;
  const latest = file.versions.find((v) => v.deletedAt === null && v.purgedAt === null);
  const targets = options.projects.filter((p) => p.clientId === file.clientId && p.id !== file.projectId);
  const categories = options.categories.filter((c) => c.isActive || c.id === file.categoryId);
  const hidden = <input type="hidden" name="fileId" value={file.id} />;
  // Fase 8 (ADR-022) e ADR-024: descarrega-se o que o scanGate deixa (o caso de uso decide outra
  // vez); um bloqueado não se restaura.
  const verified = scanGate(file, "team") === "allowed";
  const notScanned = file.scanStatus === "NOT_SCANNED";
  const restorable = isRestorable(file.scanStatus);
  // ADR-033: o OWNER elimina; os outros pedem. Um pedido pendente substitui o formulário.
  const now = new Date();
  const today = luandaDay(now);
  const deleteAs = deletionMode(actor, "FILE");
  const purgeAs = deletionMode(actor, "FILE_PURGE");
  const store = deletionDeps().deletions;
  const [pendingDelete, pendingPurge] = await Promise.all([
    deleteAs && active ? store.pendingFor(actor, "FILE", [file.id], now).then((m) => m.get(file.id) ?? null) : null,
    purgeAs && file.deletedAt && !purged ? store.pendingFor(actor, "FILE_PURGE", [file.id], now).then((m) => m.get(file.id) ?? null) : null,
  ]);

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/admin/ficheiros" className="text-sm text-gold-light underline underline-offset-4">← Biblioteca</Link>
        <h1 className="break-all font-display text-2xl font-bold text-cream sm:text-3xl">{file.fileName}</h1>
        <p className="text-sm text-on-surface-variant">
          Versão {file.version} de {file.versions.length}
          {latest && latest.id !== file.id ? <> · <Link href={`/admin/ficheiros/${encodeURIComponent(latest.id)}`} className="text-gold-light underline underline-offset-4">ver a mais recente (v{latest.version})</Link></> : null}
        </p>
      </div>

      {notice ? <Alert kind="success">{notice}</Alert> : null}
      {purged ? <Alert kind="info">Eliminado do armazenamento a {formatDate(file.purgedAt)}. Fica só o registo.</Alert> : null}
      {!purged && file.purgeRequestedAt ? <Alert kind="info">Eliminação definitiva pedida a {formatDate(file.purgeRequestedAt)}; a tarefa horária conclui-a.</Alert> : null}
      {!purged && file.deletedAt && !file.purgeRequestedAt ? <Alert kind="info">Eliminado a {formatDate(file.deletedAt)}. Restaura-se até {formatDay(file.purgeAt)}.</Alert> : null}
      <ScanNotice status={file.scanStatus} result={file.scanResult} origin={file} />
      {file.deliverable ? <DeliverableNotice deliverable={file.deliverable} linked={scopeOf(actor, "deliverable:read") !== null} /> : null}

      <Section title="Detalhes">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Item label="Projecto" value={`${file.projectCode} · ${file.projectName}`} />
          <Item label="Cliente" value={file.clientName} />
          <Item label="Categoria" value={file.categoryName ?? "Sem categoria"} />
          <Item label="Tipo" value={`${FILE_KIND_LABELS[file.kind]} (${file.mimeType})`} />
          <Item label="Tamanho" value={formatBytes(file.sizeBytes)} />
          <Item label="Enviado" value={`${formatDate(file.uploadedAt)}${file.uploadedByName ? ` por ${file.uploadedByName}` : ""}`} />
          <Item label="SHA-256 (declarado no envio)" value={file.checksumSha256 ?? "—"} mono />
          <Item label="Enviado por" value={file.uploadedByClient ? "Cliente" : "Equipa"} />
          <Item label="Verificação" value={`${scanStatusLabel(file.scanStatus, file.scanResult, file)}${file.scannedAt ? ` · ${formatDate(file.scannedAt)}` : ""}`} />
          <Item label="SHA-256 no servidor" value={file.sha256VerifiedAt ? `Igual ao declarado (${formatDate(file.sha256VerifiedAt)})` : file.scanStatus === "CHECKSUM_MISMATCH" ? "Diferente do declarado" : "Por verificar"} />
          {notScanned && !file.uploadedByClient ? (
            <Item label="Partilha com o cliente" value={file.clientShareConfirmedAt
              ? `Confirmada a ${formatDate(file.clientShareConfirmedAt)}${file.clientShareConfirmedByName ? ` por ${file.clientShareConfirmedByName}` : ""}`
              : "Por confirmar: o cliente ainda não o descarrega"} />
          ) : null}
          {file.scanReleasedAt ? (
            <Item label="Download libertado" value={`${formatDate(file.scanReleasedAt)}${file.scanReleasedByName ? ` por ${file.scanReleasedByName}` : ""} · ${file.scanReleaseReason ?? ""}`} />
          ) : null}
        </dl>
        {active && can.update && file.scanStatus === "ERROR" ? (
          <ActionForm action={rescanFileAction}>
            {hidden}
            <div><Submit variant="ghost">Repetir a verificação</Submit></div>
          </ActionForm>
        ) : null}
        {active && (can.download || (can.update && can.upload)) ? (
          <div className="flex flex-wrap gap-2">
            {can.download && verified ? (
              <a href={`/api/files/${encodeURIComponent(file.id)}/download`} rel="nofollow" className="btn-prestige min-h-11 px-5 py-2.5 text-sm font-semibold">
                {notScanned ? "Descarregar (não analisado)" : "Descarregar"}
              </a>
            ) : null}
            {can.update && can.upload ? (
              <Link href={`/admin/ficheiros/enviar?versao=${encodeURIComponent(file.id)}`} className="min-h-11 rounded-full border border-gold/40 px-5 py-2.5 text-sm font-semibold text-gold-light hover:bg-gold/10">Enviar nova versão</Link>
            ) : null}
          </div>
        ) : null}
      </Section>

      {active && can.release && isReleasable(file) ? (
        <Section title="Libertar o download" description="Este ficheiro foi enviado por um cliente e o antivírus não o analisou todo. Ninguém o descarrega até um OWNER o libertar. A libertação fica no livro de auditoria e não se desfaz.">
          <ActionForm action={releaseUnscannedFileAction}>
            {hidden}
            <KeptField label="Justificação" name="reason" required minLength={SCAN_RELEASE_REASON.min} maxLength={SCAN_RELEASE_REASON.max}
              hint={`Porque é seguro libertar (${SCAN_RELEASE_REASON.min} a ${SCAN_RELEASE_REASON.max} caracteres).`} />
            <div><Submit variant="danger">Libertar o download</Submit></div>
          </ActionForm>
        </Section>
      ) : null}

      {active && can.share && isShareConfirmable(file) ? (
        <Section title="Disponibilizar ao cliente" description="O antivírus não analisou este ficheiro. Antes de chegar ao cliente, quem o partilha confirma; a confirmação fica no livro de auditoria e não se desfaz.">
          <ActionForm action={confirmClientShareAction}>
            {hidden}
            <label className="flex items-start gap-3 text-sm text-cream">
              <input type="checkbox" name="confirm" value="sim" required className="mt-1 size-5 shrink-0 accent-gold" />
              <span>{SHARE_CONFIRMATION_TEXT}</span>
            </label>
            <div><Submit variant="danger">Confirmar a partilha</Submit></div>
          </ActionForm>
        </Section>
      ) : null}

      {active && can.update ? (
        <Section title="Organizar" description="O nome é só da versão; a categoria e o projecto mudam em todas as versões.">
          <ActionForm action={renameFileAction}>
            {hidden}
            <KeptField label="Nome" name="name" fallback={file.fileName} required maxLength={180} hint="A extensão não muda." />
            <div><Submit variant="ghost">Guardar o nome</Submit></div>
          </ActionForm>
          <ActionForm action={setFileCategoryAction}>
            {hidden}
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-cream">Categoria</span>
              <select name="categoryId" defaultValue={file.categoryId ?? ""} className={select}>
                <option value="">Sem categoria</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}{c.isActive ? "" : " (desactivada)"}</option>)}
              </select>
            </label>
            <div><Submit variant="ghost">Guardar a categoria</Submit></div>
          </ActionForm>
          {targets.length > 0 ? (
            <ActionForm action={moveFileAction}>
              {hidden}
              <label className="flex flex-col gap-1.5">
                <span className="text-sm font-semibold text-cream">Mover para outro projecto de {file.clientName}</span>
                <select name="projectId" required defaultValue="" className={select}>
                  <option value="" disabled>Escolha o projecto</option>
                  {targets.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
                </select>
              </label>
              <div><Submit variant="ghost">Mover</Submit></div>
            </ActionForm>
          ) : (
            <p className="text-sm text-on-surface-variant">Não há outro projecto deste cliente para onde mover.</p>
          )}
        </Section>
      ) : null}

      {!purged && can.delete ? (
        <Section title={active ? "Eliminar" : "Restaurar"}>
          {active && pendingDelete ? (
            <PendingDeletion pending={pendingDelete} />
          ) : active ? (
            <ActionForm action={deleteFileAction}>
              {hidden}
              <p className="text-sm text-on-surface-variant">Elimina só esta versão. Durante 30 dias pode restaurá-la; até lá continua a ocupar espaço.</p>
              <DeletionReasonFields target="FILE" mode={deleteAs ?? "request"} today={today} />
              <div><Submit variant="danger">{deleteAs === "request" ? "Pedir a eliminação" : "Eliminar esta versão"}</Submit></div>
            </ActionForm>
          ) : file.purgeRequestedAt ? (
            <p className="text-sm text-on-surface-variant">A eliminação definitiva já foi pedida; já não se restaura.</p>
          ) : !restorable ? (
            <p className="text-sm text-on-surface-variant">Bloqueado pela verificação: não se restaura. Sai do armazenamento a {formatDay(file.purgeAt)}, ou antes, com a eliminação definitiva.</p>
          ) : (
            <ActionForm action={restoreFileAction}>
              {hidden}
              <div><Submit>Restaurar</Submit></div>
            </ActionForm>
          )}
        </Section>
      ) : null}

      {!purged && file.deletedAt && can.purge ? (
        <Section title="Eliminação definitiva" description="Tira o ficheiro do armazenamento agora, sem esperar pelos 30 dias. Não se desfaz.">
          {pendingPurge ? (
            <PendingDeletion pending={pendingPurge} />
          ) : (
            <ActionForm action={purgeFileAction}>
              {hidden}
              <KeptField label={`Para confirmar, escreva o nome: ${file.fileName}`} name="confirm" required maxLength={260} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
              <DeletionReasonFields target="FILE_PURGE" mode={purgeAs ?? "request"} today={today} />
              <div><Submit variant="danger">{purgeAs === "request" ? "Pedir a eliminação definitiva" : "Eliminar definitivamente"}</Submit></div>
            </ActionForm>
          )}
        </Section>
      ) : null}

      <Section title="Versões">
        <ul className="flex flex-col gap-2">
          {file.versions.map((v) => (
            <li key={v.id} className={`flex flex-wrap items-baseline justify-between gap-2 rounded-xl border px-4 py-3 text-sm ${v.id === file.id ? "border-gold/50" : "border-gold/20"}`}>
              <Link href={`/admin/ficheiros/${encodeURIComponent(v.id)}`} className="break-all text-cream underline-offset-4 hover:underline">
                v{v.version} · {v.fileName}
              </Link>
              <span className="text-xs text-on-surface-variant">
                {formatBytes(v.sizeBytes)} · {formatDate(v.uploadedAt)}
                {v.purgedAt ? " · fora do armazenamento" : v.deletedAt ? " · eliminada" : v.id === latest?.id ? " · actual" : ""}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Histórico" description="Todas as versões, do mais recente para o mais antigo.">
        {history.length === 0 ? <p className="text-sm text-on-surface-variant">Sem registos.</p> : (
          <ol className="flex flex-col gap-2">
            {history.map((e, i) => (
              <li key={`${e.at.toISOString()}-${i}`} className="flex flex-col gap-0.5 border-b border-gold/10 pb-2 text-sm last:border-0">
                <span className="text-cream">{HISTORY_LABELS[e.action]} <span className="text-on-surface-variant">· v{e.version}</span></span>
                <span className="text-xs text-on-surface-variant">
                  {formatDate(e.at)} · {e.who ?? "Sistema"}{e.detail ? ` · ${e.detail}` : ""}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </>
  );
}

function Item({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-on-surface-variant">{label}</dt>
      <dd className={`break-all text-cream ${mono ? "font-mono text-xs" : ""}`}>{value}</dd>
    </div>
  );
}

/** Estado da verificação (fase 8). A assinatura só aparece aqui, à equipa; nunca a um cliente. */
function ScanNotice({ status, result, origin }: { status: ScanStatus; result: string | null; origin: ScanOrigin }) {
  switch (status) {
    case "PENDING":
      return <Alert kind="info">Em verificação (antivírus e SHA-256). Até ao resultado, ninguém o descarrega.</Alert>;
    case "BLOCKED":
      return <Alert kind="error">Bloqueado: o antivírus detectou {result ?? "uma ameaça"}. Foi eliminado e não se restaura.</Alert>;
    case "CHECKSUM_MISMATCH":
      return <Alert kind="error">Bloqueado: o ficheiro no armazenamento não é o que o browser declarou (SHA-256 diferente). Envie-o de novo.</Alert>;
    case "NOT_SCANNED":
      return <Alert kind={origin.uploadedByClient && !origin.scanReleasedAt ? "error" : "info"}>{notScannedNotice(result, origin)}</Alert>;
    case "ERROR":
      return <Alert kind="error">A verificação falhou três vezes{result ? ` (${result})` : ""}. Pode repeti-la; até lá, ninguém o descarrega.</Alert>;
    default:
      return null;
  }
}

