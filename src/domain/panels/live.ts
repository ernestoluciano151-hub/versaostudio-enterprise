// Actualização automática dos painéis (ADR-038, Fase 9 do ADR-034): as regras do browser, sem browser. A cada 20 s
// o painel pergunta ao servidor se a organização mudou; só recarrega quando mudou, e nunca debaixo de quem está a
// preencher um formulário. Pára com o separador escondido, sem rede e ao fim de 15 min sem ninguém mexer, para a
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

/** Espera até à próxima pergunta: o intervalo, a dobrar a cada falha seguida, até ao teto. */
export function nextPollDelay(failures: number): number {
  if (!Number.isFinite(failures) || failures <= 0) return LIVE_INTERVAL_MS;
  return Math.min(LIVE_INTERVAL_MS * 2 ** Math.min(failures, 8), LIVE_MAX_BACKOFF_MS);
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

/** O que fazer com a resposta: nada (não mudou), recarregar, ou esperar que a pessoa saia do formulário. */
export function afterSignal(s: { known: string; received: string; editing: boolean }): "none" | "refresh" | "wait" {
  if (s.received === s.known) return "none";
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
export function statusText(status: LiveStatus, elapsedMs: number): string {
  switch (status) {
    case "live": return `Actualizado ${freshnessLabel(elapsedMs)}`;
    case "slow": return `Actualizado ${freshnessLabel(elapsedMs)} · a cada minuto`;
    case "pending": return "Há novidades";
    case "offline": return "Sem ligação";
    case "idle": return "Em pausa (sem actividade)";
    case "stopped": return "Sessão terminada";
  }
}

/** O que os leitores de ecrã ouvem quando o estado muda (não a cada 5 s). Nulo: nada a dizer. */
export function statusAnnouncement(from: LiveStatus, to: LiveStatus): string | null {
  if (from === to) return null;
  switch (to) {
    case "pending": return "Há novidades. O painel actualiza quando sair do formulário.";
    case "offline": return "Sem ligação: o painel não está a actualizar.";
    case "idle": return "Actualização em pausa por inactividade.";
    case "stopped": return "Sessão terminada. Entre de novo para o painel voltar a actualizar.";
    case "live":
    case "slow": return from === "offline" || from === "idle" ? "Painel a actualizar de novo." : null;
  }
}
