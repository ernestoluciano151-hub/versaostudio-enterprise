"use client";
// Gaveta do menu abaixo de 1024 px. Um <details>: abre e fecha sem JavaScript (rede 3G). Com JavaScript fecha
// também ao navegar, ao tocar numa entrada e com Escape, e a página por trás deixa de deslizar.
// Mesmo comportamento da gaveta da equipa (ADR-034), para os unificar depois da fusão.
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { PortalIcon } from "./PortalIcon";

export function PortalMobileNav({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  const close = (focusSummary: boolean) => {
    const details = ref.current;
    if (!details?.open) return;
    details.open = false;
    document.documentElement.classList.remove("overflow-hidden");
    if (focusSummary) details.querySelector("summary")?.focus();
  };

  useEffect(() => close(false), [pathname]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(true);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("overflow-hidden");
    };
  }, []);

  return (
    <details
      ref={ref}
      className="group lg:hidden"
      onToggle={(event) => document.documentElement.classList.toggle("overflow-hidden", event.currentTarget.open)}
    >
      <summary
        aria-label="Menu"
        className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg text-on-surface hover:bg-surface-container [&::-webkit-details-marker]:hidden"
      >
        <PortalIcon name="menu" className="size-6 group-open:hidden" />
        <PortalIcon name="close" className="hidden size-6 group-open:block" />
      </summary>
      <div
        className="fixed inset-x-0 bottom-0 top-16 z-50 overflow-y-auto overscroll-contain border-t border-outline-variant bg-surface-lowest/95 px-4 py-5 backdrop-blur-2xl"
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a")) close(false);
        }}
      >
        {children}
      </div>
    </details>
  );
}
