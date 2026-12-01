import { resolveClientActor } from "@/application/client-auth/resolve-client";
import { documentDownloadLink } from "@/application/portal/write-portal";
import { clientAuth } from "@/infra/client-auth/container";
import { portal } from "@/infra/portal/container";
import { ID_PATTERN, downloadNavigationAllowed } from "@/app/api/files/_lib/request-rules";
import { clientDownloadFailurePage } from "../../../_lib/download-page";

// PDF de uma proposta ou factura da empresa (ADR-036 Fase 5): link de 5 min, com registo no AuditLog.
export const dynamic = "force-dynamic";

const KINDS = { proposta: "proposal", factura: "invoice" } as const;

export async function GET(request: Request, { params }: { params: Promise<{ tipo: string; id: string }> }) {
  try {
    if (!downloadNavigationAllowed(request.headers)) return clientDownloadFailurePage("forbidden");
    const { tipo, id } = await params;
    const kind = tipo === "proposta" || tipo === "factura" ? KINDS[tipo] : null;
    if (!kind || !ID_PATTERN.test(id)) return clientDownloadFailurePage("not_found");

    const resolution = await resolveClientActor(clientAuth(), request.headers);
    if (resolution.status !== "ok") return clientDownloadFailurePage("unauthenticated");

    const result = await documentDownloadLink(portal(), resolution.actor, kind, id, { headers: request.headers, ip: request.headers.get("x-real-ip"), userAgent: request.headers.get("user-agent") });
    if (!result.ok) return clientDownloadFailurePage(result.code === "closed" || result.code === "invalid_input" ? "not_found" : result.code);
    return new Response(null, { status: 302, headers: { Location: result.url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  } catch (error) {
    console.error(`[cliente] GET /cliente/documentos: ${error instanceof Error ? error.name : "erro"}`);
    return clientDownloadFailurePage("unavailable");
  }
}
