"use client";
// Actualização automática dos painéis (ADR-038): pergunta a /api/painel/sinal de 20 em 20 s e, quando a organização
// mudou, recarrega os dados da página (router.refresh: sem perder o scroll nem o estado dos componentes). As regras
// estão no domínio (src/domain/panels/live.ts); aqui só se lê o browser e se mostra o estado.
import { useRouter } from "next/navigation";
import { type Ref, useCallback, useEffect, useRef, useState, useTransition } from "react";
import * as z from "zod/mini";
import { PANEL_SIGNAL_PATH, panelSignalResponse } from "@/application/panels/live-contract";
import {
  type FieldState, type LiveStatus, LIVE_INTERVAL_MS, LIVE_REQUEST_TIMEOUT_MS, LIVE_TICK_MS,
  afterSignal, isEditing, isTypingInput, nextPollDelay, pollGate, statusAnnouncement, statusText,
} from "@/domain/panels/live";
import { Icon } from "./Icon";
import { StatusPill, type Tone } from "./primitives";

const TONE: Record<LiveStatus, Tone> = { live: "success", slow: "warning", pending: "accent", offline: "danger", idle: "neutral", stopped: "danger" };
const SKIPPED_INPUTS = new Set(["hidden", "submit", "button", "reset", "image"]);
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;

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
  const typingFocus = a instanceof HTMLElement && isTypingInput(a.tagName, a.getAttribute("type"), a.isContentEditable);
  const visibleForms = Array.from(document.forms).filter(shown).map(fieldsOf);
  return isEditing({ typingFocus, visibleForms });
}

export function LiveRefresh({ token }: { token: string }) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [status, setStatus] = useState<LiveStatus>("live");
  const [freshAt, setFreshAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [announcement, setAnnouncement] = useState("");
  // O HTML do servidor já diz «live»; só depois do efeito abaixo é que o painel pergunta de facto.
  const root = useRef<HTMLDivElement>(null);
  const st = useRef({
    known: token, status: "live" as LiveStatus, failures: 0, nextAt: 0, lastInput: 0,
    inFlight: false, stopped: false, pending: false, slow: false,
  });

  const show = useCallback((next: LiveStatus) => {
    const prev = st.current.status;
    if (prev === next) return;
    st.current.status = next;
    setStatus(next);
    const say = statusAnnouncement(prev, next);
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
      const res = await fetch(PANEL_SIGNAL_PATH, { cache: "no-store", credentials: "same-origin", signal: abort.signal, headers: { accept: "application/json" } });
      if (res.status === 401 || res.status === 403) {
        s.stopped = true;
        show("stopped");
        return;
      }
      if (!res.ok) throw new Error("sinal indisponível");
      const parsed = z.safeParse(panelSignalResponse, await res.json());
      if (!parsed.success) throw new Error("resposta inválida");
      s.failures = 0;
      s.slow = !parsed.data.live;
      s.nextAt = Date.now() + LIVE_INTERVAL_MS;
      const decision = afterSignal({ known: s.known, received: parsed.data.v, editing: editingNow() });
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
      s.nextAt = Date.now() + nextPollDelay(s.failures);
      show("offline");
    } finally {
      clearTimeout(timer);
      s.inFlight = false;
    }
  }, [refresh, show]);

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
    s.nextAt = Date.now() + LIVE_INTERVAL_MS;
    const tick = setInterval(check, LIVE_TICK_MS);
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
    const el = root.current;
    el?.setAttribute("data-live-armed", "true");
    return () => {
      el?.removeAttribute("data-live-armed");
      clearInterval(tick);
      for (const e of ACTIVITY_EVENTS) window.removeEventListener(e, activity, { capture: true });
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", now);
      window.removeEventListener("offline", check);
      document.removeEventListener("focusout", formDone);
      document.removeEventListener("change", formDone);
      document.removeEventListener("reset", formDone);
    };
  }, [check]);

  const manual = () => {
    const s = st.current;
    if (s.stopped) {
      window.location.reload();
      return;
    }
    s.lastInput = Date.now();
    s.nextAt = Date.now() + LIVE_INTERVAL_MS;
    refresh();
  };

  return <LiveIndicator status={status} elapsedMs={now - freshAt} refreshing={refreshing} announcement={announcement} onRefresh={manual} ref={root} />;
}

/**
 * Só o desenho: o estado por escrito, o botão e a região que os leitores de ecrã ouvem. O LiveRefresh junta-lhe
 * `data-live-armed` quando o browser arma as perguntas: o HTML do servidor nunca o traz, e os testes no browser
 * esperam por ele antes de adiantar o relógio.
 */
export function LiveIndicator(props: { status: LiveStatus; elapsedMs: number; refreshing?: boolean; announcement?: string; onRefresh?: () => void; ref?: Ref<HTMLDivElement> }) {
  const { status, elapsedMs, refreshing = false, announcement = "", onRefresh, ref } = props;
  return (
    <div ref={ref} className="flex flex-wrap items-center justify-end gap-2" data-live-status={status}>
      <StatusPill tone={TONE[status]}>{statusText(status, elapsedMs)}</StatusPill>
      <button
        type="button"
        onClick={onRefresh}
        disabled={refreshing}
        aria-busy={refreshing}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-primary hover:bg-surface-high disabled:opacity-60"
      >
        <Icon name="refresh" className={`size-4 ${refreshing ? "motion-safe:animate-spin" : ""}`} />
        {status === "stopped" ? "Entrar de novo" : refreshing ? "A actualizar…" : "Actualizar"}
      </button>
      <span role="status" aria-live="polite" className="sr-only">{announcement}</span>
    </div>
  );
}
