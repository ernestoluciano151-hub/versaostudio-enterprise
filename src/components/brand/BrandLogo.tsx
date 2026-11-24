import { useId } from "react";

// Logótipo oficial da Versão Digital (Prestige Liquid Glass): os 3 cubos dourados assimétricos. Geometria e
// materiais do prompt «logótipo adaptativo» do responsável (24/11), que manda nunca os alterar:
//   1. quadrado grande (base), em baixo à esquerda;
//   2. quadrado lateral, em baixo à direita, alinhado pela base;
//   3. quadrado superior, por cima da junção, ligeiramente à direita.
// Diferenças em relação ao prompt (escrito para o Next 14), pelas regras do repositório:
//   - o nome vai em «Versão Digital» com `uppercase` por CSS, para o nome acessível não ser lido letra a letra;
//   - a variante `full` não usa <h1>: cada página tem o seu h1;
//   - a assinatura «Agência de marketing» tem 11 px (o mínimo das etiquetas do site), não 9 px.
// O símbolo é decorativo (aria-hidden); quem dá nome às ligações é o texto.

export type LogoVariant = "full" | "header" | "icon" | "watermark";

export const BRAND_TAGLINE = "Agência de marketing";

function Symbol({ size, glow, className = "" }: { size: number; glow: boolean; className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const gold = `gold-${id}`;
  const border = `border-${id}`;
  const shadow = `glow-${id}`;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220" width={size} height={size} className={`shrink-0 ${className}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gold} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fcedc2" stopOpacity="0.95" />
          <stop offset="28%" stopColor="#e8be63" stopOpacity="0.92" />
          <stop offset="65%" stopColor="#b8862a" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#805615" stopOpacity="0.9" />
        </linearGradient>
        <linearGradient id={border} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.85" />
          <stop offset="35%" stopColor="#f0c96a" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#b8862a" stopOpacity="0.4" />
        </linearGradient>
        <filter id={shadow} x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="6" stdDeviation="8" floodColor="#b8862a" floodOpacity="0.35" />
        </filter>
      </defs>
      <g filter={glow ? `url(#${shadow})` : undefined}>
        {/* 1. Quadrado grande (base) */}
        <rect data-cube="base" x="18" y="92" width="108" height="108" rx="22" fill={`url(#${gold})`} stroke={`url(#${border})`} strokeWidth="2.5" />
        <path d="M 34 94 Q 20 94 20 108 L 20 132 Q 32 112 68 102 L 106 94 Z" fill="#ffffff" opacity="0.4" />
        {/* 2. Quadrado lateral (estratégia) */}
        <rect data-cube="lateral" x="138" y="126" width="72" height="72" rx="16" fill={`url(#${gold})`} stroke={`url(#${border})`} strokeWidth="2.2" />
        <path d="M 150 128 Q 140 128 140 138 L 140 152 Q 150 138 175 133 L 198 128 Z" fill="#ffffff" opacity="0.45" />
        {/* 3. Quadrado superior (visão) */}
        <rect data-cube="superior" x="100" y="18" width="62" height="62" rx="14" fill={`url(#${gold})`} stroke={`url(#${border})`} strokeWidth="2.2" />
        <path d="M 110 20 Q 102 20 102 28 L 102 42 Q 112 30 134 25 L 152 20 Z" fill="#ffffff" opacity="0.5" />
      </g>
    </svg>
  );
}

const WORDMARK = "bg-gradient-to-r from-[#eed89f] via-[#f7e5b8] to-[#d4a843] bg-clip-text font-display font-bold uppercase leading-none text-transparent";

export function BrandLogo({ variant = "header", className = "", showTagline = true }: { variant?: LogoVariant; className?: string; showTagline?: boolean }) {
  if (variant === "icon") {
    return <span className={`inline-flex items-center justify-center ${className}`}><Symbol size={36} glow /></span>;
  }
  if (variant === "watermark") {
    return <span className={`pointer-events-none inline-flex select-none items-center justify-center opacity-15 ${className}`} aria-hidden="true"><Symbol size={120} glow={false} /></span>;
  }
  if (variant === "header") {
    return (
      // Telemóvel (até 640 px, testado a 320): símbolo de 32, nome numa linha, sem assinatura; cabe ao lado do Menu.
      <span className={`inline-flex select-none items-center gap-2 sm:gap-3 ${className}`}>
        <Symbol size={38} glow className="size-8 sm:size-[38px]" />
        <span className="flex flex-col">
          <span className={`${WORDMARK} whitespace-nowrap text-sm tracking-[0.1em] sm:text-base sm:tracking-[0.18em] md:text-lg`}>Versão Digital</span>
          {showTagline ? <span className="mt-1 hidden whitespace-nowrap text-[11px] font-semibold uppercase leading-none tracking-[0.3em] text-gold-hover sm:block">{BRAND_TAGLINE}</span> : null}
        </span>
      </span>
    );
  }
  return (
    <span className={`inline-flex select-none flex-col items-center text-center ${className}`}>
      <Symbol size={84} glow />
      <span className={`${WORDMARK} mt-4 text-2xl tracking-[0.22em] md:text-3xl`}>Versão Digital</span>
      <span aria-hidden="true" className="my-2.5 h-px w-40 bg-gradient-to-r from-transparent via-gold-light/70 to-transparent" />
      {showTagline ? <span className="text-xs font-semibold uppercase tracking-[0.4em] text-gold-hover">{BRAND_TAGLINE}</span> : null}
    </span>
  );
}
