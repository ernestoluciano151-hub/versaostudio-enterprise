import type { Metadata } from "next";
import { getUploadPage } from "@/application/storage/upload";
import { scopeOf } from "@/domain/identity/authorization";
import { formatBytes } from "@/domain/storage/storage-policy";
import { uploads } from "@/infra/storage/container";
import { Alert, Section, formatDate } from "../../_components/ui";
import { requireStaff } from "../../_lib/guard";
import { Uploader } from "./uploader";

export const metadata: Metadata = { title: "Ficheiros" };

// Envio de ficheiros para o R2 (ST-5.3). A página só prepara a escolha; quem autoriza cada passo são
// as rotas /api/files/uploads (requirePermission + posse + quota). A biblioteca completa é a ST-7.1.
export default async function FilesPage() {
  const { actor } = await requireStaff();
  if (!scopeOf(actor, "file:upload")) return <Alert kind="error">Não tem permissão para enviar ficheiros.</Alert>;
  const deps = uploads();
  if (!deps) return <Alert kind="error">O armazenamento de ficheiros não está configurado neste servidor.</Alert>;
  const page = await getUploadPage(deps, actor);
  const policy = await deps.store.policy(actor);
  const canDownload = scopeOf(actor, "file:download") !== null;

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-3xl font-bold text-cream">Ficheiros</h1>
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
