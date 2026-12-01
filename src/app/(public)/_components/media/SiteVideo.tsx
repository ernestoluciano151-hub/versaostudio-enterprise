"use client";
// Vídeo do site (ADR-041 D4 e D6, pedido do responsável a 01/12): arranca sem som quando entra no ecrã, pausa
// quando sai, e o som só liga com um toque. Tocar no vídeo pausa e retoma (WCAG 2.2.2). Quando o browser não
// o deixa arrancar, ou a pessoa pediu menos animações ou dados, fica a capa com um botão de reproduzir.
// Nada é descarregado antes de o vídeo tocar (o `preload` fica desligado), e a capa só é pedida perto do ecrã.
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { mediaUrl, VIDEO_MOBILE_QUERY, type VideoMedia } from "@/domain/content/media";
import { autoplayAllowed } from "@/domain/content/media-playback";
import * as coordinator from "./video-coordinator";

type NavigatorWithConnection = Navigator & { readonly connection?: { readonly saveData?: boolean } };

const CONTROL = "pointer-events-auto flex size-11 items-center justify-center rounded-full border border-gold/40 bg-espresso/85 text-cream hover:bg-espresso";

function Glyph({ children }: { children: React.ReactNode }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

export function SiteVideo(props: {
  video: VideoMedia;
  /** Só para o vídeo do topo da página: a capa carrega logo e com prioridade. */
  priority?: boolean;
  base?: string;
  className?: string;
}) {
  const { video, priority = false, base, className } = props;
  const key = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLVideoElement>(null);
  const unregister = useRef<(() => void) | null>(null);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [muted, setMuted] = useState(true);
  const [full, setFull] = useState(false);
  const subscribe = useCallback((cb: () => void) => coordinator.subscribe(key, cb), [key]);
  const needsTap = useSyncExternalStore(subscribe, () => coordinator.needsTap(key), () => false);

  useEffect(() => {
    const v = el.current;
    const target = wrap.current;
    if (!v || !target) return;
    v.muted = true;
    v.defaultMuted = true;
    const auto = autoplayAllowed({
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      saveData: (navigator as NavigatorWithConnection).connection?.saveData === true,
    });
    unregister.current = coordinator.register({ key, target, el: v, auto });
    const onPlaying = () => {
      setPlaying(true);
      setStarted(true);
    };
    const onPause = () => {
      setPlaying(false);
      if (coordinator.isExclusive(key)) coordinator.setExclusive(null);
    };
    const onPlay = () => {
      if (v.controls) coordinator.setExclusive(key);
    };
    const onVolume = () => setMuted(v.muted);
    v.addEventListener("playing", onPlaying);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    v.addEventListener("ended", onPause);
    v.addEventListener("volumechange", onVolume);
    return () => {
      unregister.current?.();
      unregister.current = null;
      if (coordinator.isExclusive(key)) coordinator.setExclusive(null);
      v.removeEventListener("playing", onPlaying);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
      v.removeEventListener("ended", onPause);
      v.removeEventListener("volumechange", onVolume);
    };
  }, [key]);

  /** Vídeo completo: tudo no próprio clique, para o browser aceitar o som. Sai da vez dos excertos. */
  function openFull() {
    const v = el.current;
    if (!v || !video.full) return;
    unregister.current?.();
    unregister.current = null;
    v.loop = false;
    v.controls = true;
    v.src = mediaUrl(video.full.file, base);
    v.muted = false;
    setFull(true);
    setStarted(true);
    void v.play().catch(() => undefined);
  }

  const showPlay = !playing && needsTap;
  return (
    <div ref={wrap} data-site-video={video.id} data-playing={playing ? "true" : "false"} className={`relative overflow-hidden bg-surface-container ${className ?? ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- ADR-041: capa já preparada no R2; o nome acessível está no <video> */}
      <img
        src={mediaUrl(video.poster.file, base)}
        alt=""
        loading={priority ? "eager" : "lazy"}
        decoding="async"
        fetchPriority={priority ? "high" : undefined}
        className="absolute inset-0 size-full object-cover"
      />
      <video
        ref={el}
        muted
        playsInline
        loop={!full}
        controls={full}
        preload="none"
        aria-label={video.alt}
        className={`absolute inset-0 size-full object-cover transition-opacity duration-300 motion-reduce:transition-none ${started ? "opacity-100" : "opacity-0"}`}
      >
        {/* A versão leve primeiro: um browser que ignore `media` fica com ela (ADR-041 D4). */}
        <source src={mediaUrl(video.mobile.file, base)} media={VIDEO_MOBILE_QUERY} />
        <source src={mediaUrl(video.desktop.file, base)} />
      </video>
      {full ? null : (
        <>
          <button
            type="button"
            onClick={() => coordinator.toggle(key)}
            aria-label={`${playing ? "Pausar" : "Reproduzir"} o vídeo: ${video.alt}`}
            className="absolute inset-0 flex items-center justify-center"
          >
            {showPlay ? (
              <span className="flex size-16 items-center justify-center rounded-full border border-gold/50 bg-espresso/85 text-gold-light">
                <Glyph><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></Glyph>
              </span>
            ) : null}
          </button>
          {/* A faixa não apanha toques: entre os dois botões, o toque chega ao vídeo e pausa-o. */}
          <div className="pointer-events-none absolute right-3 bottom-3 left-3 flex items-end justify-between gap-2">
            {video.full ? (
              <button type="button" onClick={openFull} className="pointer-events-auto min-h-11 rounded-full border border-gold/40 bg-espresso/85 px-4 text-sm font-semibold text-cream hover:bg-espresso">
                Ver o vídeo completo
              </button>
            ) : <span />}
            {video.sound ? (
              <button
                type="button"
                onClick={() => coordinator.setSound(key, muted)}
                aria-pressed={!muted}
                aria-label={muted ? "Ligar o som" : "Desligar o som"}
                className={CONTROL}
              >
                <Glyph>
                  <path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" />
                  {muted ? <><path d="m16 9.5 5 5" /><path d="m21 9.5-5 5" /></> : <><path d="M15.5 9a4.5 4.5 0 0 1 0 6" /><path d="M18 6.5a8 8 0 0 1 0 11" /></>}
                </Glyph>
              </button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
