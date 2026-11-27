import { panelSignal } from "@/application/panels/live";
import type { PanelSignalResponse } from "@/application/panels/live-contract";
import { resolveActor } from "@/application/identity/resolve-actor";
import { identity } from "@/infra/identity/container";
import { liveDeps } from "@/infra/realtime/panel-signal";

// GET /api/painel/sinal (ADR-038): «a minha organização mudou?» para a actualização automática dos painéis.
// Sessão de equipa com 2FA, como as páginas (camada 2), mas lida sem a prolongar: perguntar de 20 em 20 s não é
// actividade. Não consulta a base além da sessão; não traz dados, só um texto opaco que muda.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET(request: Request): Promise<Response> {
  try {
    const resolution = await resolveActor(identity(), request.headers, { refresh: false });
    if (resolution.status !== "ok") return Response.json({ error: "unauthenticated" }, { status: 401, headers: NO_STORE });
    const s = await panelSignal(liveDeps(), resolution.actor);
    const body: PanelSignalResponse = { v: s.token, live: s.live };
    return Response.json(body, { headers: NO_STORE });
  } catch (error) {
    console.error(`[painel/sinal] ${error instanceof Error ? error.name : "erro"}`);
    return Response.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  }
}
