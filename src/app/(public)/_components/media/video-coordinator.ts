// Um só vídeo a tocar em cada página (ADR-041 D6). Cada <SiteVideo> regista-se aqui; um único
// IntersectionObserver diz quanto de cada um está visível e `pickPlaying` (domínio) decide qual toca.
// Só corre no browser: os componentes chamam-no dentro de efeitos e de cliques.
import { pickPlaying, VIDEO_VISIBLE_RATIO } from "@/domain/content/media-playback";

interface Entry {
  readonly key: string;
  readonly target: Element;
  readonly el: HTMLVideoElement;
  ratio: number;
  auto: boolean;
  userPaused: boolean;
}

const entries = new Map<string, Entry>();
const byTarget = new WeakMap<Element, Entry>();
const listeners = new Map<string, Set<() => void>>();
let observer: IntersectionObserver | null = null;
/** O vídeo em que a pessoa carregou para tocar. Ganha enquanto estiver visível. */
let preferred: string | null = null;
/** Um vídeo completo a tocar com som: enquanto tocar, os outros ficam parados. */
let exclusive: string | null = null;

function notify(key: string): void {
  for (const cb of listeners.get(key) ?? []) cb();
}

function start(entry: Entry): void {
  // O browser pode recusar (por exemplo, iPhone em poupança de energia): o vídeo passa a pedir um toque.
  // Um AbortError (a pausa chegou antes de o vídeo arrancar) não é uma recusa.
  void entry.el.play().catch((err: unknown) => {
    if (err instanceof DOMException && err.name === "NotAllowedError") {
      entry.auto = false;
      notify(entry.key);
    }
  });
}

function sync(): void {
  const playing = exclusive ? null : pickPlaying([...entries.values()], preferred);
  for (const entry of entries.values()) {
    if (entry.key === playing) {
      if (entry.el.paused) start(entry);
    } else if (!entry.el.paused) {
      entry.el.pause();
    }
  }
}

function onIntersect(changes: IntersectionObserverEntry[]): void {
  for (const change of changes) {
    const entry = byTarget.get(change.target);
    if (!entry) continue;
    entry.ratio = change.isIntersecting ? change.intersectionRatio : 0;
    if (entry.ratio < VIDEO_VISIBLE_RATIO) {
      // Saiu do ecrã: a pausa da pessoa e a escolha dela deixam de valer.
      if (entry.userPaused) {
        entry.userPaused = false;
        notify(entry.key);
      }
      if (preferred === entry.key) preferred = null;
    }
  }
  sync();
}

/** Regista um vídeo. Devolve a função que o retira. */
export function register(input: { key: string; target: Element; el: HTMLVideoElement; auto: boolean }): () => void {
  observer ??= new IntersectionObserver(onIntersect, { threshold: [0, 0.25, VIDEO_VISIBLE_RATIO, 0.75, 1] });
  const entry: Entry = { ...input, ratio: 0, userPaused: false };
  entries.set(entry.key, entry);
  byTarget.set(entry.target, entry);
  observer.observe(entry.target);
  notify(entry.key);
  return () => {
    observer?.unobserve(entry.target);
    entries.delete(entry.key);
    if (preferred === entry.key) preferred = null;
    notify(entry.key);
  };
}

/** A pessoa tocou no vídeo: pausa se estava a tocar, toca se estava parado. */
export function toggle(key: string): void {
  const entry = entries.get(key);
  if (!entry) return;
  if (!entry.el.paused) {
    entry.userPaused = true;
    entry.el.pause();
  } else {
    entry.userPaused = false;
    preferred = key;
    for (const other of entries.values()) if (other !== entry && !other.el.paused) other.el.pause();
    start(entry);
  }
  notify(key);
}

/** Liga ou desliga o som de um vídeo. Ligar o som num tira-o aos outros. Só se chama num clique. */
export function setSound(key: string, on: boolean): void {
  const entry = entries.get(key);
  if (!entry) return;
  if (on) for (const other of entries.values()) if (other !== entry) other.el.muted = true;
  entry.el.muted = !on;
  if (on && entry.el.paused) toggle(key);
}

/** Marca (ou desmarca, com `null`) o vídeo completo que está a tocar com som. */
export function setExclusive(key: string | null): void {
  exclusive = key;
  sync();
}

export function isExclusive(key: string): boolean {
  return exclusive === key;
}

/** O vídeo precisa de um toque para tocar: não pode arrancar sozinho, ou a pessoa pausou-o. */
export function needsTap(key: string): boolean {
  const entry = entries.get(key);
  return entry ? !entry.auto || entry.userPaused : false;
}

export function subscribe(key: string, callback: () => void): () => void {
  const set = listeners.get(key) ?? new Set<() => void>();
  listeners.set(key, set);
  set.add(callback);
  return () => {
    set.delete(callback);
    if (set.size === 0) listeners.delete(key);
  };
}
