// Actualização automática (ADR-038, Fase 9): o indicador desenhado em cada estado, e as ligações que um teste de
// browser não vê bem — a rota lê a sessão sem a prolongar e as páginas lêem o sinal antes dos dados.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LiveIndicator } from "@/app/admin/_components/panel/LiveRefresh";
import { CONVERSATION_PACE, type LivePace, type LiveStatus } from "@/domain/panels/live";

const html = (status: LiveStatus, elapsedMs = 0, extra: { refreshing?: boolean; announcement?: string; armed?: boolean; pace?: LivePace } = {}) =>
  renderToStaticMarkup(createElement(LiveIndicator, { status, elapsedMs, ...extra }));

describe("o indicador", () => {
  it("diz o estado por escrito e tem um botão de 44 px", () => {
    const out = html("live", 15_000);
    expect(out).toContain('data-live-status="live"');
    expect(out).toContain("Actualizado há 15 s");
    expect(out).toContain(">Actualizar<");
    expect(out).toContain("min-h-11");
    expect(html("pending")).toContain("Há novidades");
    expect(html("offline")).toContain("Sem ligação");
    expect(html("idle")).toContain("Em pausa (sem actividade)");
    expect(html("slow", 0)).toContain("a cada minuto");
    // Numa conversa aberta (ADR-048 §3.5), sem ligação diz que está a reconectar.
    expect(html("offline", 0, { pace: CONVERSATION_PACE })).toContain("A reconectar…");
  });

  it("sessão terminada: o botão leva a entrar de novo; a recarregar, fica ocupado", () => {
    expect(html("stopped")).toContain("Entrar de novo");
    const busy = html("live", 0, { refreshing: true });
    expect(busy).toContain("A actualizar…");
    expect(busy).toContain('aria-busy="true"');
    expect(busy).toContain("disabled");
  });

  it("o HTML do servidor não diz que as perguntas estão armadas: só o browser o marca, depois de armar o temporizador", () => {
    for (const s of ["live", "pending", "offline", "idle", "slow", "stopped"] as const) expect(html(s)).not.toContain("data-live-armed");
    // A lógica do browser passou para o hook partilhado com a Área do Cliente (ADR-048 Etapa 3).
    const src = readFileSync("src/app/_live/useLiveSignal.ts", "utf8");
    const armedAt = src.indexOf("setTimeout(() => setArmed(true), 0)");
    expect(armedAt).toBeGreaterThan(src.indexOf("setInterval(check, pace.tickMs)"));
    expect(src.indexOf("setInterval(check, pace.tickMs)")).toBeGreaterThan(-1);
    expect(html("live", 0, { armed: true })).toContain('data-live-armed="true"');
  });

  it("a região dos leitores de ecrã só tem o anúncio da mudança de estado", () => {
    expect(html("live")).toMatch(/<span role="status" aria-live="polite" class="sr-only"><\/span>/);
    expect(html("offline", 0, { announcement: "Sem ligação: o painel não está a actualizar." }))
      .toContain('aria-live="polite" class="sr-only">Sem ligação: o painel não está a actualizar.</span>');
  });
});

describe("as ligações", () => {
  const read = (p: string) => readFileSync(p, "utf8");

  it("a rota do sinal: sessão sem prolongar, sempre dinâmica, sem cache, 401 sem sessão de equipa", () => {
    const route = read("src/app/api/painel/sinal/route.ts");
    expect(route).toContain("resolveActor(identity(), request.headers, { refresh: false })");
    expect(route).toContain('export const dynamic = "force-dynamic"');
    expect(route).toContain('"Cache-Control": "no-store"');
    expect(route).toMatch(/resolution\.status !== "ok"\) return Response\.json\(\{ error: "unauthenticated" \}, \{ status: 401/);
  });

  it("os painéis e o Mapa de Fluxo lêem o sinal antes dos dados e mostram o indicador", () => {
    const panel = read("src/app/admin/(painel)/painel/[papel]/page.tsx");
    expect(panel.indexOf("await panelSignal(liveDeps(), actor)")).toBeGreaterThan(-1);
    expect(panel.indexOf("await panelSignal(liveDeps(), actor)")).toBeLessThan(panel.indexOf("<PanelContent {...props} />"));
    expect(panel).toContain("<LiveRefresh token={live.token} />");
    const flow = read("src/app/admin/(painel)/painel/fluxo/page.tsx");
    expect(flow.indexOf("await panelSignal(liveDeps(), actor)")).toBeGreaterThan(-1);
    expect(flow.indexOf("await panelSignal(liveDeps(), actor)")).toBeLessThan(flow.indexOf("await loadFlowMap("));
    expect(flow).toContain("<LiveRefresh token={live.token} />");
  });
});

describe("as ligações da Etapa 3 (ADR-048 §3.5)", () => {
  const read = (p: string) => readFileSync(p, "utf8");

  it("a rota do sinal do cliente: sessão do portal sem prolongar, sem parâmetros, sem cache, 401 sem empresa", () => {
    const route = read("src/app/api/cliente/sinal/route.ts");
    expect(route).toContain("resolveClientActor(clientAuth(), request.headers, { refresh: false })");
    expect(route).toContain("clientSignal(clientLiveDeps(), resolution.actor)");
    expect(route).toContain('export const dynamic = "force-dynamic"');
    expect(route).toContain('"Cache-Control": "no-store"');
    expect(route).toMatch(/resolution\.status !== "ok"\) return Response\.json\(\{ error: "unauthenticated" \}, \{ status: 401/);
    // A empresa vem da sessão: a rota não lê a query string nem o corpo.
    expect(route).not.toMatch(/searchParams|request\.json|request\.url/);
  });

  it("a Área do Cliente lê o sinal antes de qualquer dado, no contexto que o layout e as páginas esperam", () => {
    const ctx = read("src/app/cliente/_lib/portal.ts");
    expect(ctx.indexOf("await clientSignal(clientLiveDeps(), resolution.actor)")).toBeGreaterThan(ctx.indexOf("await requireClient()"));
    expect(ctx.indexOf("await clientSignal(clientLiveDeps(), resolution.actor)")).toBeLessThan(ctx.indexOf("return { ...resolution"));
    expect(read("src/app/cliente/(area)/layout.tsx")).toContain("<ClientLive token={live.token}>");
    expect(read("src/app/cliente/(area)/_components/ConversationView.tsx")).toContain("<ClientLiveStatus />");
  });

  it("a conversa da equipa pergunta de 5 em 5 s; os campos de resposta não travam a actualização", () => {
    expect(read("src/app/admin/(painel)/atendimento/conversation-screen.tsx")).toContain('<LiveRefresh token={live.token} pace="conversation" />');
    expect(read("src/app/admin/(painel)/atendimento/forms.tsx")).toMatch(/<form ref=\{form\} action=\{action\} className="[^"]*" data-live-keep>/);
    expect(read("src/app/cliente/(area)/_components/MessageComposer.tsx")).toMatch(/<form ref=\{form\} action=\{action\} className="[^"]*" data-live-keep>/);
    // A caixa e a lista dos pedidos ficam nos 20 s dos painéis.
    expect(read("src/app/admin/(painel)/atendimento/page.tsx")).toContain("<LiveRefresh token={live.token} />");
  });
});
