// Actualização automática dos painéis (ADR-038, Fase 9 do ADR-034) e das conversas (ADR-048 §3.5): as regras do
// browser, sem browser. A cada 20 s (5 s numa conversa aberta, 30 s na Área do Cliente) o ecrã pergunta ao servidor
// se mudou; só recarrega quando mudou, e nunca debaixo de quem está a preencher um formulário. Pára com o separador escondido, sem rede e ao fim de 15 min sem ninguém mexer, para a
// sessão continuar a expirar por inactividade (8 h, ADR-014).

/** Intervalo entre perguntas, com tudo bem (escolha do responsável: 20 s, ADR-034). */
export const LIVE_INTERVAL_MS = 20_000;
/** Sem teclado, rato, toque nem scroll durante este tempo, o painel deixa de perguntar. */
export const LIVE_IDLE_PAUSE_MS = 15 * 60_000;
/** Teto da espera depois de falhas seguidas (20 → 40 → 80 → 160 s). */
export const LIVE_MAX_BACKOFF_MS = 160_000;
/** Quanto espera uma pergunta antes de contar como falha. */
export const LIVE_REQUEST_TIMEOUT_MS = 10_000;
/** De quanto em quanto tempo o indicador se actualiza e as regras se reavaliam. */
export const LIVE_TICK_MS = 5_000;

// ── Ritmos (ADR-048 §3.5) ──────────────────────────────────────────────────────────────────────

/**
 * O ritmo das perguntas de um ecrã: o intervalo com tudo bem, a espera depois de falhas seguidas (a primeira, a
 * dobrar até ao teto), o passo do relógio do browser e o texto quando não há ligação.
 */
export interface LivePace {
  readonly intervalMs: number;
  readonly retryFirstMs: number;
  readonly retryMaxMs: number;
  readonly tickMs: number;
  readonly offlineText: string;
  /** O que se actualiza, para os leitores de ecrã: «o painel», «a conversa», «a página». */
  readonly subject: "o painel" | "a conversa" | "a página";
}

/** Os painéis da equipa e a caixa de atendimento: 20 s; sem rede, 40 → 80 → 160 s (ADR-038, como antes). */
export const PANEL_PACE: LivePace = {
  intervalMs: LIVE_INTERVAL_MS, retryFirstMs: LIVE_INTERVAL_MS * 2, retryMaxMs: LIVE_MAX_BACKOFF_MS, tickMs: LIVE_TICK_MS, offlineText: "Sem ligação", subject: "o painel",
};
/** Uma conversa aberta e visível, nos dois lados: 5 s; sem rede, «A reconectar…» de 10 em 10 s, até 60 s (ADR-048 §3.5). */
export const CONVERSATION_PACE: LivePace = {
  intervalMs: 5_000, retryFirstMs: 10_000, retryMaxMs: 60_000, tickMs: 1_000, offlineText: "A reconectar…", subject: "a conversa",
};
/** Os outros ecrãs da Área do Cliente: 30 s; sem rede, como a conversa (ADR-048 §3.5). */
export const CLIENT_PAGE_PACE: LivePace = {
  intervalMs: 30_000, retryFirstMs: 10_000, retryMaxMs: 60_000, tickMs: LIVE_TICK_MS, offlineText: "A reconectar…", subject: "a página",
};

/** Espera até à próxima pergunta: o intervalo; depois de falhas seguidas, a primeira espera a dobrar, até ao teto. */
export function pollDelay(pace: LivePace, failures: number): number {
  if (!Number.isFinite(failures) || failures <= 0) return pace.intervalMs;
  return Math.min(pace.retryFirstMs * 2 ** Math.min(failures - 1, 8), pace.retryMaxMs);
}

/** A espera dos painéis (20 → 40 → 80 → 160 s). */
export function nextPollDelay(failures: number): number {
  return pollDelay(PANEL_PACE, failures);
}

export type PollGate = "poll" | "hidden" | "offline" | "idle" | "stopped";

/** Pode perguntar agora? A ordem conta: sessão terminada, separador escondido, sem rede, inactividade. */
export function pollGate(s: { stopped: boolean; visible: boolean; online: boolean; idleMs: number }): PollGate {
  if (s.stopped) return "stopped";
  if (!s.visible) return "hidden";
  if (!s.online) return "offline";
  if (s.idleMs >= LIVE_IDLE_PAUSE_MS) return "idle";
  return "poll";
}

/**
 * O que fazer com a resposta: nada (não mudou), recarregar, ou esperar que a pessoa saia do formulário. Depois de uma
 * falta de ligação (`recovered`), recarrega uma vez mesmo com o sinal igual (ADR-048 §3.5: «ao voltar, pede os dados»).
 */
export function afterSignal(s: { known: string; received: string; editing: boolean; recovered?: boolean }): "none" | "refresh" | "wait" {
  if (s.received === s.known && !s.recovered) return "none";
  return s.editing ? "wait" : "refresh";
}

// ── Formulários ─────────────────────────────────────────────────────────────────────────────────

/** Um campo como o browser o vê agora e como a página o trouxe. */
export type FieldState =
  | { readonly kind: "text"; readonly value: string; readonly defaultValue: string }
  | { readonly kind: "check"; readonly checked: boolean; readonly defaultChecked: boolean }
  | { readonly kind: "select"; readonly multiple: boolean; readonly options: readonly { readonly selected: boolean; readonly defaultSelected: boolean }[] };

export function fieldChanged(f: FieldState): boolean {
  switch (f.kind) {
    case "text": return f.value !== f.defaultValue;
    case "check": return f.checked !== f.defaultChecked;
    case "select": {
      // Sem nenhuma opção marcada na página, o browser escolhe a primeira (numa lista simples): essa é a de origem.
      const marked = f.options.some((o) => o.defaultSelected);
      return f.options.some((o, i) => o.selected !== (marked ? o.defaultSelected : !f.multiple && i === 0));
    }
  }
}

/**
 * Alguém está a preencher: o foco está num campo de escrita, ou um formulário visível tem campos diferentes do que a
 * página trouxe. Um formulário fechado (dentro de um «details» recolhido) não conta: quem o deixou a meio já saiu dele.
 */
export function isEditing(s: { readonly typingFocus: boolean; readonly visibleForms: readonly (readonly FieldState[])[] }): boolean {
  return s.typingFocus || s.visibleForms.some((form) => form.some(fieldChanged));
}

/** Os tipos de input em que se escreve (o foco neles quer dizer «a meio de escrever»). */
const TYPING_INPUTS = new Set(["text", "search", "email", "tel", "url", "number", "password", "date", "datetime-local", "month", "time", "week"]);
export function isTypingInput(tag: string, type: string | null, contentEditable = false): boolean {
  if (contentEditable) return true;
  const t = tag.toLowerCase();
  if (t === "textarea" || t === "select") return true;
  return t === "input" && TYPING_INPUTS.has((type ?? "text").toLowerCase());
}

// ── Indicador ──────────────────────────────────────────────────────────────────────────────────

export type LiveStatus = "live" | "slow" | "pending" | "offline" | "idle" | "stopped";

/** «agora mesmo», «há 15 s», «há 3 min», «há 2 h». Os segundos de 5 em 5 (o indicador anda de 5 em 5 s). */
export function freshnessLabel(elapsedMs: number): string {
  const s = Math.max(0, Math.floor(elapsedMs / 1000));
  if (s < 10) return "agora mesmo";
  if (s < 60) return `há ${s - (s % 5)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `há ${m} min`;
  return `há ${Math.floor(m / 60)} h`;
}

/** O texto do indicador, para cada estado. O estado vai sempre por escrito, nunca só pela cor. */
export function statusText(status: LiveStatus, elapsedMs: number, pace: LivePace = PANEL_PACE): string {
  switch (status) {
    case "live": return `Actualizado ${freshnessLabel(elapsedMs)}`;
    case "slow": return `Actualizado ${freshnessLabel(elapsedMs)} · a cada minuto`;
    case "pending": return "Há novidades";
    case "offline": return pace.offlineText;
    case "idle": return "Em pausa (sem actividade)";
    case "stopped": return "Sessão terminada";
  }
}

/** O que os leitores de ecrã ouvem quando o estado muda (não a cada 5 s). Nulo: nada a dizer. */
export function statusAnnouncement(from: LiveStatus, to: LiveStatus, pace: LivePace = PANEL_PACE): string | null {
  if (from === to) return null;
  const subject = pace.subject;
  const Subject = subject.charAt(0).toUpperCase() + subject.slice(1);
  const word = subject.slice(subject.indexOf(" ") + 1);
  const noun = word.charAt(0).toUpperCase() + word.slice(1);
  switch (to) {
    case "pending": return `Há novidades. ${Subject} actualiza quando sair do formulário.`;
    case "offline": return `${pace.offlineText.replace(/…$/, "")}: ${subject} não está a actualizar.`;
    case "idle": return "Actualização em pausa por inactividade.";
    case "stopped": return `Sessão terminada. Entre de novo para ${subject} voltar a actualizar.`;
    case "live":
    case "slow": return from === "offline" || from === "idle" ? `${noun} a actualizar de novo.` : null;
  }
}
