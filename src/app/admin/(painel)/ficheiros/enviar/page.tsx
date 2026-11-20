import type { Metadata } from "next";
import Link from "next/link";
import { getFilePage } from "@/application/storage/library";
import { getUploadPage } from "@/application/storage/upload";
import { scopeOf } from "@/domain/identity/authorization";
import { formatBytes } from "@/domain/storage/storage-policy";
import { library, uploads } from "@/infra/storage/container";
import { Alert, Section, formatDate } from "../../../_components/ui";
import { requireStaff } from "../../../_lib/guard";
import { Uploader } from "./uploader";

export const metadata: Metadata = { title: "Enviar ficheiros" };

// Envio de ficheiros para o R2 (ST-5.3) e de novas versões (ST-7.3, ?versao=<id>). A página só
// prepara a escolha; quem autoriza cada passo são as rotas /api/files/uploads (requirePermission +
// posse + quota; a nova versão exige também file:update).
export default async function UploadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { actor } = await requireStaff();
  if (!scopeOf(actor, "file:upload")) return <Alert kind="error">Não tem permissão para enviar ficheiros.</Alert>;
  const deps = uploads();
  if (!deps) return <Alert kind="error">O armazenamento de ficheiros não está configurado neste servidor.</Alert>;
  const page = await getUploadPage(deps, actor);
  const versao = (await searchParams).versao;
  let replaces: { fileId: string; projectId: string; fileName: string } | null = null;
  if (typeof versao === "string") {
    const r = scopeOf(actor, "file:update") && /^[A-Za-z0-9_-]{8,64}$/.test(versao) ? await getFilePage(library(), actor, versao) : null;
    if (!r?.ok || r.page.file.deletedAt || r.page.file.purgedAt) {
      return <Alert kind="error">Não é possível enviar uma nova versão deste ficheiro.</Alert>;
    }
    replaces = { fileId: r.page.file.id, projectId: r.page.file.projectId, fileName: r.page.file.fileName };
  }
  const policy = await deps.store.policy(actor);
  const canDownload = scopeOf(actor, "file:download") !== null;

  return (
    <>
      <div className="flex flex-col gap-1">
        <Link href={replaces ? `/admin/ficheiros/${encodeURIComponent(replaces.fileId)}` : "/admin/ficheiros"} className="text-sm text-gold-light underline underline-offset-4">
          {replaces ? "← Ficheiro" : "← Biblioteca"}
        </Link>
        <h1 className="font-display text-3xl font-bold text-cream">{replaces ? "Nova versão" : "Enviar ficheiros"}</h1>
        <p className="text-sm text-on-surface-variant">
          Os ficheiros vão do seu dispositivo directamente para o armazenamento, sem passar por este servidor. Até {formatBytes(policy.maxFileBytes)} por ficheiro;
          tipos aceites: {policy.allowedExtensions.join(", ")}.
        </p>
      </div>

      <Section title="Enviar" description="Pode pausar e retomar. Se a ligação cair, o envio continua de onde ficou, mesmo depois de fechar a página.">
        <Uploader
          projects={page.projects.map((p) => ({ id: p.id, label: `${p.code} · ${p.name} (${p.clientName})` }))}
          categories={page.categories}
          open={page.open.map((o) => ({ id: o.id, fileName: o.fileName, sizeBytes: o.sizeBytes.toString(), uploadedAt: formatDate(o.uploadedAt) }))}
          accept={policy.allowedExtensions.map((e) => `.${e}`).join(",")}
          replaces={replaces}
        />
      </Section>

      <Section title="Enviados recentemente" description="Os seus últimos ficheiros concluídos.">
        {page.recent.length === 0 ? <p className="text-sm text-on-surface-variant">Ainda não enviou ficheiros.</p> : (
          <ul className="flex flex-col gap-2">
            {page.recent.map((f) => (
              <li key={f.id} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="break-all text-cream">{f.fileName}</span>
                <span className="flex items-baseline gap-3 text-on-surface-variant">
                  {f.projectCode} · {formatBytes(f.sizeBytes)} · {formatDate(f.completedAt)}
                  {canDownload && (
                    // Navegação normal: a rota verifica tudo e redirecciona para um URL do R2 de 5 min.
                    <a href={`/api/files/${encodeURIComponent(f.id)}/download`} className="text-gold-light underline underline-offset-4" rel="nofollow">
                      Descarregar
                    </a>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
