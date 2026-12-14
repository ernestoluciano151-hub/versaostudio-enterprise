// Actualização automática dos painéis (ADR-038, Fase 9): as regras do browser e o caso de uso do sinal.
import { describe, expect, it } from "vitest";
import { type PanelSignalSource, panelSignal } from "@/application/panels/live";
import { panelSignalResponse } from "@/application/panels/live-contract";
import type { ClientActor } from "@/application/client-auth/resolve-client";
import { type ClientSignalSource, clientSignal } from "@/application/portal/live";
import { CLIENT_SIGNAL_PATH, clientSignalResponse } from "@/application/portal/live-contract";
import type { Actor } from "@/domain/identity/authorization";
import {
  CLIENT_PAGE_PACE, CONVERSATION_PACE, type FieldState, LIVE_IDLE_PAUSE_MS, LIVE_INTERVAL_MS, LIVE_MAX_BACKOFF_MS, PANEL_PACE,
  afterSignal, fieldChanged, freshnessLabel, isEditing, isTypingInput, nextPollDelay, pollDelay, pollGate, statusAnnouncement, statusText,
} from "@/domain/panels/live";
import * as z from "zod/mini";

describe("intervalo e falhas", () => {
  it("20 s com tudo bem; a dobrar a cada falha seguida, até 160 s", () => {
    expect(LIVE_INTERVAL_MS).toBe(20_000);
    expect([0, 1, 2, 3, 4, 10, 1000].map(nextPollDelay)).toEqual([20_000, 40_000, 80_000, 160_000, 160_000, 160_000, 160_000]);
    expect(LIVE_MAX_BACKOFF_MS).toBe(160_000);
    expect(nextPollDelay(-1)).toBe(20_000);
    expect(nextPollDelay(Number.NaN)).toBe(20_000);
  });
});

describe("ritmos das conversas e da Área do Cliente (ADR-048 §3.5)", () => {
  const delays = (pace: typeof PANEL_PACE) => [0, 1, 2, 3, 4, 5, 50].map((f) => pollDelay(pace, f));

  it("conversa aberta: 5 s; sem rede, de 10 em 10 s a dobrar, até 60 s entre tentativas", () => {
    expect(delays(CONVERSATION_PACE)).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
    // O relógio do browser anda de 1 em 1 s: a pergunta sai no máximo 1 s depois dos 5 s (menos de 10 s ao todo).
    expect(CONVERSATION_PACE.tickMs).toBe(1_000);
  });

  it("outros ecrãs da Área do Cliente: 30 s; sem rede, como a conversa", () => {
    expect(delays(CLIENT_PAGE_PACE)).toEqual([30_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
  });

  it("os painéis não mudam: 20 s; 40 → 80 → 160 s", () => {
    expect(delays(PANEL_PACE)).toEqual([20_000, 40_000, 80_000, 160_000, 160_000, 160_000, 160_000]);
    expect(pollDelay(CONVERSATION_PACE, Number.NaN)).toBe(5_000);
    expect(pollDelay(CONVERSATION_PACE, -3)).toBe(5_000);
  });

  it("sem ligação, a conversa e a Área do Cliente dizem «A reconectar…»; os painéis, «Sem ligação»", () => {
    expect(statusText("offline", 0, CONVERSATION_PACE)).toBe("A reconectar…");
    expect(statusText("offline", 0, CLIENT_PAGE_PACE)).toBe("A reconectar…");
    expect(statusText("offline", 0, PANEL_PACE)).toBe("Sem ligação");
    expect(statusText("idle", 0, CONVERSATION_PACE)).toBe("Em pausa (sem actividade)");
    expect(statusText("live", 0, CONVERSATION_PACE)).toBe("Actualizado agora mesmo");
  });

  it("os leitores de ecrã ouvem de que se trata: a conversa ou a página", () => {
    expect(statusAnnouncement("live", "offline", CONVERSATION_PACE)).toBe("A reconectar: a conversa não está a actualizar.");
    expect(statusAnnouncement("offline", "live", CONVERSATION_PACE)).toBe("Conversa a actualizar de novo.");
    expect(statusAnnouncement("live", "pending", CONVERSATION_PACE)).toBe("Há novidades. A conversa actualiza quando sair do formulário.");
    expect(statusAnnouncement("live", "stopped", CLIENT_PAGE_PACE)).toBe("Sessão terminada. Entre de novo para a página voltar a actualizar.");
    expect(statusAnnouncement("idle", "live", CLIENT_PAGE_PACE)).toBe("Página a actualizar de novo.");
    expect(statusAnnouncement("live", "offline", PANEL_PACE)).toBe("Sem ligação: o painel não está a actualizar.");
  });

  it("ao voltar a ligação, recarrega uma vez mesmo com o sinal igual (e espera por quem está a preencher)", () => {
    expect(afterSignal({ known: "e.3", received: "e.3", editing: false, recovered: true })).toBe("refresh");
    expect(afterSignal({ known: "e.3", received: "e.3", editing: true, recovered: true })).toBe("wait");
    expect(afterSignal({ known: "e.3", received: "e.3", editing: false, recovered: false })).toBe("none");
  });
});

describe("pode perguntar?", () => {
  const ok = { stopped: false, visible: true, online: true, idleMs: 0 };
  it("sim, com o separador visível, rede e alguém por perto", () => {
    expect(pollGate(ok)).toBe("poll");
    expect(pollGate({ ...ok, idleMs: LIVE_IDLE_PAUSE_MS - 1 })).toBe("poll");
  });
  it("não: sessão terminada, separador escondido, sem rede, 15 min sem actividade (por esta ordem)", () => {
    expect(LIVE_IDLE_PAUSE_MS).toBe(15 * 60_000);
    expect(pollGate({ ...ok, idleMs: LIVE_IDLE_PAUSE_MS })).toBe("idle");
    expect(pollGate({ ...ok, online: false, idleMs: LIVE_IDLE_PAUSE_MS })).toBe("offline");
    expect(pollGate({ ...ok, visible: false, online: false })).toBe("hidden");
    expect(pollGate({ stopped: true, visible: false, online: false, idleMs: LIVE_IDLE_PAUSE_MS })).toBe("stopped");
  });
});

describe("depois da resposta", () => {
  it("o mesmo sinal: nada; outro: recarrega, ou espera se alguém está a preencher", () => {
    expect(afterSignal({ known: "e.3", received: "e.3", editing: false })).toBe("none");
    expect(afterSignal({ known: "e.3", received: "e.3", editing: true })).toBe("none");
    expect(afterSignal({ known: "e.3", received: "e.4", editing: false })).toBe("refresh");
    expect(afterSignal({ known: "e.3", received: "e.4", editing: true })).toBe("wait");
    expect(afterSignal({ known: "off.1", received: "x.0", editing: false })).toBe("refresh");
  });
});

describe("a preencher um formulário?", () => {
  const text = (value: string, defaultValue = ""): FieldState => ({ kind: "text", value, defaultValue });
  const check = (checked: boolean, defaultChecked = false): FieldState => ({ kind: "check", checked, defaultChecked });
  const select = (selected: number, defaults: number[], multiple = false): FieldState => ({
    kind: "select", multiple, options: [0, 1, 2].map((i) => ({ selected: i === selected, defaultSelected: defaults.includes(i) })),
  });

  it("um campo conta como alterado quando difere do que a página trouxe", () => {
    expect(fieldChanged(text(""))).toBe(false);
    expect(fieldChanged(text("Olá"))).toBe(true);
    expect(fieldChanged(text("BAI", "BAI"))).toBe(false);
    expect(fieldChanged(text("", "BAI"))).toBe(true);
    expect(fieldChanged(check(false))).toBe(false);
    expect(fieldChanged(check(true))).toBe(true);
    expect(fieldChanged(check(false, true))).toBe(true);
  });

  it("listas: sem opção marcada na página, a de origem é a primeira; com uma marcada, é essa", () => {
    expect(fieldChanged(select(0, []))).toBe(false);
    expect(fieldChanged(select(1, []))).toBe(true);
    expect(fieldChanged(select(2, [2]))).toBe(false);
    expect(fieldChanged(select(0, [2]))).toBe(true);
    // Escolha múltipla sem nada marcado: nenhuma de origem.
    expect(fieldChanged({ kind: "select", multiple: true, options: [{ selected: false, defaultSelected: false }] })).toBe(false);
    expect(fieldChanged({ kind: "select", multiple: true, options: [{ selected: true, defaultSelected: false }] })).toBe(true);
  });

  it("foco num campo de escrita, ou um formulário visível alterado", () => {
    expect(isEditing({ typingFocus: false, visibleForms: [] })).toBe(false);
    expect(isEditing({ typingFocus: true, visibleForms: [] })).toBe(true);
    expect(isEditing({ typingFocus: false, visibleForms: [[text(""), check(false)], [select(0, [])]] })).toBe(false);
    expect(isEditing({ typingFocus: false, visibleForms: [[text("")], [text("a meio")]] })).toBe(true);
  });

  it("campos de escrita: textos, datas, números, listas e áreas de texto; não botões, caixas nem ficheiros", () => {
    for (const type of ["text", "search", "email", "tel", "url", "number", "date", "time", "DATE"]) expect(isTypingInput("INPUT", type)).toBe(true);
    expect(isTypingInput("input", null)).toBe(true);
    expect(isTypingInput("TEXTAREA", null)).toBe(true);
    expect(isTypingInput("SELECT", null)).toBe(true);
    expect(isTypingInput("DIV", null, true)).toBe(true);
    for (const type of ["checkbox", "radio", "submit", "button", "file", "hidden", "reset"]) expect(isTypingInput("INPUT", type)).toBe(false);
    expect(isTypingInput("BUTTON", "submit")).toBe(false);
    expect(isTypingInput("A", null)).toBe(false);
  });
});

describe("indicador", () => {
  it("«agora mesmo», segundos de 5 em 5, minutos, horas", () => {
    expect([0, 9_999, 10_000, 14_999, 15_000, 59_999, 60_000, 3_599_999, 3_600_000, -5].map(freshnessLabel))
      .toEqual(["agora mesmo", "agora mesmo", "há 10 s", "há 10 s", "há 15 s", "há 55 s", "há 1 min", "há 59 min", "há 1 h", "agora mesmo"]);
  });

  it("cada estado diz-se por escrito", () => {
    expect(statusText("live", 15_000)).toBe("Actualizado há 15 s");
    expect(statusText("slow", 0)).toBe("Actualizado agora mesmo · a cada minuto");
    expect(statusText("pending", 0)).toBe("Há novidades");
    expect(statusText("offline", 0)).toBe("Sem ligação");
    expect(statusText("idle", 0)).toBe("Em pausa (sem actividade)");
    expect(statusText("stopped", 0)).toBe("Sessão terminada");
  });

  it("os leitores de ecrã ouvem as mudanças de estado, não cada actualização", () => {
    expect(statusAnnouncement("live", "live")).toBeNull();
    expect(statusAnnouncement("live", "slow")).toBeNull();
    expect(statusAnnouncement("pending", "live")).toBeNull();
    expect(statusAnnouncement("offline", "live")).toBe("Painel a actualizar de novo.");
    expect(statusAnnouncement("idle", "slow")).toBe("Painel a actualizar de novo.");
    expect(statusAnnouncement("live", "pending")).toMatch(/^Há novidades/);
    expect(statusAnnouncement("live", "offline")).toMatch(/^Sem ligação/);
    expect(statusAnnouncement("live", "idle")).toMatch(/inactividade/);
    expect(statusAnnouncement("offline", "stopped")).toMatch(/^Sessão terminada/);
  });
});

describe("o sinal (caso de uso e contrato)", () => {
  it("é o da organização de quem pergunta, nunca outra", async () => {
    const asked: string[] = [];
    const signals: PanelSignalSource = { signal: async (org) => { asked.push(org); return { token: `e.${org}`, live: true }; } };
    const actor: Actor = { userId: "u1", organizationId: "org-a", role: "PRODUCER", grants: [] };
    expect(await panelSignal({ signals }, actor)).toEqual({ token: "e.org-a", live: true });
    expect(asked).toEqual(["org-a"]);
  });

  it("a resposta tem só o sinal e o modo; nada a mais, nada vazio, nada comprido", () => {
    expect(z.safeParse(panelSignalResponse, { v: "abc.1", live: true }).success).toBe(true);
    expect(z.safeParse(panelSignalResponse, { v: "off.1", live: false }).success).toBe(true);
    expect(z.safeParse(panelSignalResponse, { v: "", live: true }).success).toBe(false);
    expect(z.safeParse(panelSignalResponse, { v: "x".repeat(65), live: true }).success).toBe(false);
    expect(z.safeParse(panelSignalResponse, { v: "a", live: "sim" }).success).toBe(false);
    expect(z.safeParse(panelSignalResponse, { v: "a", live: true, org: "org-a" }).success).toBe(false);
  });
});

describe("o sinal da Área do Cliente (caso de uso e contrato, ADR-048 §3.5)", () => {
  it("é o da empresa de quem pergunta, dentro da organização; nunca a organização inteira nem outra empresa", async () => {
    const asked: string[] = [];
    const signals: ClientSignalSource = { clientSignal: async (org, client) => { asked.push(`${org}:${client}`); return { token: "e.1", live: true }; } };
    const actor: ClientActor = { userId: "u-cli", organizationId: "org-a", role: "CLIENT", grants: [], clientId: "cli-a" };
    expect(await clientSignal({ signals }, actor)).toEqual({ token: "e.1", live: true });
    expect(asked).toEqual(["org-a:cli-a"]);
  });

  it("a rota é fixa e a resposta tem a forma da dos painéis: nada a mais", () => {
    expect(CLIENT_SIGNAL_PATH).toBe("/api/cliente/sinal");
    expect(z.safeParse(clientSignalResponse, { v: "abc.1", live: true }).success).toBe(true);
    expect(z.safeParse(clientSignalResponse, { v: "abc.1", live: true, clientId: "cli-a" }).success).toBe(false);
  });
});
