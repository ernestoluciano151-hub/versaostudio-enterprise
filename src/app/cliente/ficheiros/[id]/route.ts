import { resolveClientActor } from "@/application/client-auth/resolve-client";
import { notifyDeliverableDownloaded } from "@/application/portal/write-portal";
import { downloadFile } from "@/application/storage/download";
import { portal } from "@/infra/portal/container";
import { clientAuth } from "@/infra/client-auth/container";
import { downloads } from "@/infra/storage/container";
import { ID_PATTERN, downloadNavigationAllowed } from "@/app/api/files/_lib/request-rules";
import { clientDownloadFailurePage } from "../../_lib/download-page";

// Download de um ficheiro entregue, pela Área do Cliente (ADR-042 Fase 5). O mesmo caso de uso da equipa
// (downloadFile): file:download, posse pela empresa do cliente, verificação do ficheiro, entregável publicado, no
// prazo e no limite, saldo do projecto, registo em FileAccessLog e só então um 302 para um URL de 5 min. Depois, o
// evento para a equipa (ADR-042 Fase 6).
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!downloadNavigationAllowed(request.headers)) return clientDownloadFailurePage("forbidden");
    const { id } = await params;
    if (!ID_PATTERN.test(id)) return clientDownloadFailurePage("not_found");

    const resolution = await resolveClientActor(clientAuth(), request.headers);
    if (resolution.status !== "ok") return clientDownloadFailurePage("unauthenticated");
    const deps = downloads();
    if (!deps) return clientDownloadFailurePage("unavailable");

    const result = await downloadFile(deps, resolution.actor, id, { ip: request.headers.get("x-real-ip"), userAgent: request.headers.get("user-agent") });
    if (!result.ok) return clientDownloadFailurePage(result.code, result.code === "rate_limited" ? result.retryAfterSeconds : undefined);
    // Aviso à equipa (Fase 6). O download já está registado; se o aviso falhar, o cliente recebe o ficheiro na mesma.
    await notifyDeliverableDownloaded(portal(), resolution.actor, id).catch((error: unknown) => {
      console.error(`[cliente] aviso de download à equipa: ${error instanceof Error ? error.name : "erro"}`);
    });
    return new Response(null, { status: 302, headers: { Location: result.url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  } catch (error) {
    console.error(`[cliente] GET /cliente/ficheiros/:id: ${error instanceof Error ? error.name : "erro"}`);
    return clientDownloadFailurePage("unavailable");
  }
}
