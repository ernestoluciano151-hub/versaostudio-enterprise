// Que vídeo toca (ADR-041 D6, pedido do responsável a 01/12): o vídeo arranca sem som quando entra no ecrã,
// pausa quando sai, e só um toca de cada vez. Puro: o componente dá o que vê e esta função decide.

/** Parte do vídeo que tem de estar visível para ele tocar. */
export const VIDEO_VISIBLE_RATIO = 0.5;

export interface VideoView {
  readonly key: string;
  /** Parte visível, de 0 a 1. */
  readonly ratio: number;
  /** `false` quando não pode arrancar sozinho: o browser recusou, ou a pessoa pediu menos animações ou dados. */
  readonly auto: boolean;
  /** A pessoa pausou este vídeo. Vale até ele sair do ecrã. */
  readonly userPaused: boolean;
}

/**
 * A chave do vídeo que deve estar a tocar, ou `null`.
 * - Só conta quem tem pelo menos metade visível.
 * - O que a pessoa escolheu (`preferred`) ganha enquanto estiver visível.
 * - Senão, o que ocupa mais ecrã; em caso de empate, o primeiro da página.
 * - Um vídeo pausado pela pessoa não volta a tocar sozinho, nem dá a vez a outro.
 * - Um vídeo que não pode arrancar sozinho só toca se a pessoa o escolher.
 */
export function pickPlaying(views: readonly VideoView[], preferred: string | null): string | null {
  const visible = views.filter((v) => v.ratio >= VIDEO_VISIBLE_RATIO);
  let chosen = visible.find((v) => v.key === preferred);
  if (!chosen) {
    for (const v of visible) if (!chosen || v.ratio > chosen.ratio) chosen = v;
  }
  if (!chosen || chosen.userPaused) return null;
  if (!chosen.auto && chosen.key !== preferred) return null;
  return chosen.key;
}

/** O vídeo pode arrancar sozinho? Não, se a pessoa pediu menos animações ou está a poupar dados. */
export function autoplayAllowed(prefs: { readonly reducedMotion: boolean; readonly saveData: boolean }): boolean {
  return !prefs.reducedMotion && !prefs.saveData;
}
