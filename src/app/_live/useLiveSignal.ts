"use client";
// Actualização automática (ADR-038, ADR-048 §3.5), partilhada pelos painéis da equipa e pela Área do Cliente: pergunta
// a um sinal («mudou?») ao ritmo do ecrã e, quando mudou, recarrega os dados da página (router.refresh: sem perder o
// scroll nem o estado dos componentes). As regras estão no domínio (src/domain/panels/live.ts); aqui só se lê o
// browser.
//
// Um formulário marcado com `data-live-keep` (o campo de resposta de uma conversa) não trava o recarregamento: o
// router.refresh mantém o que lá está escrito, e a mensagem nova do outro lado aparece por cima enquanto se escreve.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import * as z from "zod/mini";
import { panelSignalResponse } from "@/application/panels/live-contract";
import {
  type FieldState, type LivePace, type LiveStatus, LIVE_REQUEST_TIMEOUT_MS,
  afterSignal, isEditing, isTypingInput, pollDelay, pollGate, statusAnnouncement,
} from "@/domain/panels/live";

const SKIPPED_INPUTS = new Set(["hidden", "submit", "button", "reset", "image"]);
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;
const KEEP = "[data-live-keep]";

function shown(el: Element): boolean {
  return typeof el.checkVisibility === "function" ? el.checkVisibility() : el.getClientRects().length > 0;
}

function fieldsOf(form: HTMLFormElement): FieldState[] {
  const out: FieldState[] = [];
  for (const el of Array.from(form.elements)) {
    if (el instanceof HTMLInputElement) {
      if (SKIPPED_INPUTS.has(el.type)) continue;
      out.push(el.type === "checkbox" || el.type === "radio"
        ? { kind: "check", checked: el.checked, defaultChecked: el.defaultChecked }
        : { kind: "text", value: el.value, defaultValue: el.defaultValue });
    } else if (el instanceof HTMLTextAreaElement) {
      out.push({ kind: "text", value: el.value, defaultValue: el.defaultValue });
    } else if (el instanceof HTMLSelectElement) {
      out.push({ kind: "select", multiple: el.multiple, options: Array.from(el.options, (o) => ({ selected: o.selected, defaultSelected: o.defaultSelected })) });
    }
  }
  return out;
}

/** Alguém a preencher um formulário nesta página? (foco num campo de escrita, ou um formulário visível alterado) */
function editingNow(): boolean {
  const a = document.activeElement;
  const typingFocus = a instanceof HTMLElement && !a.closest(KEEP) && isTypingInput(a.tagName, a.getAttribute("type"), a.isContentEditable);
  const visibleForms = Array.from(document.forms).filter((f) => shown(f) && !f.matches(KEEP)).map(fieldsOf);
  return isEditing({ typingFocus, visibleForms });
}

export interface LiveSignalState {
  readonly status: LiveStatus;
  /** Desde a última vez que os dados foram confirmados como de agora. */
  readonly elapsedMs: number;
  readonly refreshing: boolean;
  /** O que os leitores de ecrã ouvem quando o estado muda. */
  readonly announcement: string;
  /** O botão «Actualizar» (ou «Entrar de novo», com a sessão terminada). */
  readonly manual: () => void;
  /** Verdadeiro quando o browser já armou as perguntas (o HTML do servidor nunca o traz). */
  readonly armed: boolean;
}

/**
 * @param path o sinal a perguntar (`/api/painel/sinal` ou `/api/cliente/sinal`), sem parâmetros.
 * @param token o sinal lido pelo servidor antes dos dados da página: o ponto de partida.
 * @param pace o ritmo do ecrã; pode mudar sem desmontar (a Área do Cliente muda-o ao abrir uma conversa).
 */
export function useLiveSignal({ path, token, pace }: { path: string; token: string; pace: LivePace }): LiveSignalState {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [status, setStatus] = useState<LiveStatus>("live");
  const [freshAt, setFreshAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [announcement, setAnnouncement] = useState("");
  const [armed, setArmed] = useState(false);
  const st = useRef({
    known: token, status: "live" as LiveStatus, failures: 0, nextAt: 0, lastInput: 0,
    inFlight: false, stopped: false, pending: false, slow: false, pace,
  });

  const show = useCallback((next: LiveStatus) => {
    const prev = st.current.status;
    if (prev === next) return;
    st.current.status = next;
    setStatus(next);
    const say = statusAnnouncement(prev, next, st.current.pace);
    if (say) setAnnouncement(say);
  }, []);

  const refresh = useCallback(() => {
    st.current.pending = false;
    show(st.current.slow ? "slow" : "live");
    startTransition(() => router.refresh());
  }, [router, show]);

  // Cada página nova do servidor traz o sinal lido antes dos dados: é o novo ponto de partida.
  useEffect(() => {
    st.current.known = token;
  }, [token]);

  // Outro ritmo (abriu ou fechou uma conversa): a próxima pergunta segue-o já, se for mais cedo.
  useEffect(() => {
    const s = st.current;
    s.pace = pace;
    if (s.failures === 0) s.nextAt = Math.min(s.nextAt, Date.now() + pace.intervalMs);
  }, [pace]);

  // Fim de um recarregamento: os dados são de agora.
  const wasRefreshing = useRef(false);
  useEffect(() => {
    if (wasRefreshing.current && !refreshing) setFreshAt(Date.now());
    wasRefreshing.current = refreshing;
  }, [refreshing]);

  const poll = useCallback(async () => {
    const s = st.current;
    s.inFlight = true;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), LIVE_REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(path, { cache: "no-store", credentials: "same-origin", signal: abort.signal, headers: { accept: "application/json" } });
      if (res.status === 401 || res.status === 403) {
        s.stopped = true;
        show("stopped");
        return;
      }
      if (!res.ok) throw new Error("sinal indisponível");
      const parsed = z.safeParse(panelSignalResponse, await res.json());
      if (!parsed.success) throw new Error("resposta inválida");
      const recovered = s.status === "offline";
      s.failures = 0;
      s.slow = !parsed.data.live;
      s.nextAt = Date.now() + s.pace.intervalMs;
      const decision = afterSignal({ known: s.known, received: parsed.data.v, editing: editingNow(), recovered });
      s.known = parsed.data.v;
      if (decision === "refresh") refresh();
      else if (decision === "wait") {
        s.pending = true;
        show("pending");
      } else if (!s.pending) {
        setFreshAt(Date.now());
        show(s.slow ? "slow" : "live");
      }
    } catch {
      s.failures++;
      s.nextAt = Date.now() + pollDelay(s.pace, s.failures);
      show("offline");
    } finally {
      clearTimeout(timer);
      s.inFlight = false;
    }
  }, [path, refresh, show]);

  const check = useCallback(() => {
    const s = st.current;
    const t = Date.now();
    setNow(t);
    const gate = pollGate({ stopped: s.stopped, visible: document.visibilityState === "visible", online: navigator.onLine, idleMs: t - s.lastInput });
    if (gate === "stopped" || gate === "hidden") return;
    if (gate === "offline") return show("offline");
    if (gate === "idle") return show("idle");
    if (s.pending) {
      if (!editingNow()) refresh();
      else show("pending");
    } else if (s.status === "idle") {
      show(s.slow ? "slow" : "live");
    }
    if (!s.inFlight && t >= s.nextAt) void poll();
  }, [poll, refresh, show]);

  useEffect(() => {
    const s = st.current;
    s.lastInput = Date.now();
    s.nextAt = Date.now() + s.pace.intervalMs;
    const tick = setInterval(check, pace.tickMs);
    const now = () => {
      s.nextAt = 0;
      check();
    };
    const activity = () => {
      const wasIdle = s.status === "idle";
      s.lastInput = Date.now();
      if (wasIdle) now();
    };
    const visibility = () => {
      if (document.visibilityState !== "visible") return;
      s.lastInput = Date.now();
      now();
    };
    // Saiu de um campo ou enviou: se havia novidades à espera, talvez já possa recarregar.
    const formDone = () => {
      if (s.pending) setTimeout(check, 0);
    };
    for (const e of ACTIVITY_EVENTS) window.addEventListener(e, activity, { passive: true, capture: true });
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("online", now);
    window.addEventListener("offline", check);
    document.addEventListener("focusout", formDone);
    document.addEventListener("change", formDone);
    document.addEventListener("reset", formDone);
    // Marca-se depois de armar o temporizador, fora do corpo do efeito (os testes no browser esperam por isto).
    const arm = setTimeout(() => setArmed(true), 0);
    return () => {
      clearTimeout(arm);
      setArmed(false);
      clearInterval(tick);
      for (const e of ACTIVITY_EVENTS) window.removeEventListener(e, activity, { capture: true });
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", now);
      window.removeEventListener("offline", check);
      document.removeEventListener("focusout", formDone);
      document.removeEventListener("change", formDone);
      document.removeEventListener("reset", formDone);
    };
  }, [check, pace.tickMs]);

  const manual = useCallback(() => {
    const s = st.current;
    if (s.stopped) {
      window.location.reload();
      return;
    }
    s.lastInput = Date.now();
    s.nextAt = Date.now() + s.pace.intervalMs;
    refresh();
  }, [refresh]);

  return { status, elapsedMs: now - freshAt, refreshing, announcement, manual, armed };
}
