"use client";
// Menu do telemóvel do site público. Continua a ser um <details> (abre sem JavaScript); com JavaScript fecha ao
// escolher uma secção da mesma página e com Escape, e o foco volta ao botão «Menu».
import { type ReactNode, useRef } from "react";

export function SiteMobileMenu({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);

  function close(focus: boolean) {
    const el = ref.current;
    if (!el?.open) return;
    el.open = false;
    if (focus) el.querySelector("summary")?.focus();
  }

  return (
    <details
      ref={ref}
      className="group relative xl:hidden"
      onKeyDown={(e) => {
        if (e.key === "Escape") close(true);
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a")) close(false);
      }}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-full border border-gold/30 px-4 text-sm text-cream [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="flex w-4 flex-col gap-1">
          <span className="h-0.5 rounded bg-current" />
          <span className="h-0.5 rounded bg-current" />
          <span className="h-0.5 rounded bg-current" />
        </span>
        Menu
      </summary>
      <nav
        aria-label="Principal (telemóvel)"
        className="absolute right-0 mt-2 rounded-2xl border border-gold/20 bg-espresso shadow-[0_12px_40px_rgb(0_0_0/0.6)] flex max-h-[calc(100dvh-5rem)] w-[min(18rem,calc(100vw-2rem))] flex-col overflow-y-auto p-2 text-sm"
      >
        {children}
      </nav>
    </details>
  );
}
