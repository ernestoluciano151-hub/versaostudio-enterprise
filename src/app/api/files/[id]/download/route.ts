import { resolveActor } from "@/application/identity/resolve-actor";
import { downloadFile } from "@/application/storage/download";
import { identity } from "@/infra/identity/container";
import { downloads } from "@/infra/storage/container";
import { ID_PATTERN, downloadFailurePage, downloadNavigationAllowed } from "../../_lib/request-rules";

// Download de um ficheiro (ST-6.2, ARQ §5.5): verifica tudo no servidor e só então redirecciona
// (302) para um URL do R2 de 5 min. O URL não fica em registos nem em cache.
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!downloadNavigationAllowed(request.headers)) return downloadFailurePage("forbidden");
    const { id } = await params;
    if (!ID_PATTERN.test(id)) return downloadFailurePage("not_found");

    const resolution = await resolveActor(identity(), request.headers);
    if (resolution.status !== "ok") return downloadFailurePage("unauthenticated");
    const deps = downloads();
    if (!deps) return downloadFailurePage("unavailable");

    const result = await downloadFile(deps, resolution.actor, id, {
      ip: request.headers.get("x-real-ip"), userAgent: request.headers.get("user-agent"),
    });
    if (!result.ok) return downloadFailurePage(result.code, result.code === "rate_limited" ? result.retryAfterSeconds : undefined);
    return new Response(null, {
      status: 302,
      // no-referrer: a página do R2 não recebe o endereço da aplicação; no-store: o 302 não fica em cache.
      headers: { Location: result.url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch (error) {
    // Só o nome do erro: a mensagem pode trazer dados do pedido.
    console.error(`[files] GET /api/files/:id/download: ${error instanceof Error ? error.name : "erro"}`);
    return downloadFailurePage("unavailable");
  }
}
