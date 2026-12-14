import { resolveClientActor } from "@/application/client-auth/resolve-client";
import { clientSignal } from "@/application/portal/live";
import type { ClientSignalResponse } from "@/application/portal/live-contract";
import { clientAuth } from "@/infra/client-auth/container";
import { clientLiveDeps } from "@/infra/realtime/panel-signal";

// GET /api/cliente/sinal (ADR-048 §3.5, Etapa 3): «as mensagens ou os pedidos da minha empresa mudaram?» para a Área do
// Cliente se actualizar sozinha. Sessão do portal, resolvida como nas páginas (camada 2), mas lida sem a prolongar:
// perguntar de 5 em 5 s não é actividade. Não aceita parâmetros: a empresa é a da sessão. Não traz dados, só um texto
// opaco que muda.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET(request: Request): Promise<Response> {
  try {
    const resolution = await resolveClientActor(clientAuth(), request.headers, { refresh: false });
    if (resolution.status !== "ok") return Response.json({ error: "unauthenticated" }, { status: 401, headers: NO_STORE });
    const s = await clientSignal(clientLiveDeps(), resolution.actor);
    const body: ClientSignalResponse = { v: s.token, live: s.live };
    return Response.json(body, { headers: NO_STORE });
  } catch (error) {
    console.error(`[cliente/sinal] ${error instanceof Error ? error.name : "erro"}`);
    return Response.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  }
}
