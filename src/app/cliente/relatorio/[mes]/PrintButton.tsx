"use client";
import { useEffect } from "react";

/** Abre o diálogo de impressão do browser («Guardar como PDF») ao chegar e num botão. */
export function PrintButton() {
  useEffect(() => {
    const t = window.setTimeout(() => window.print(), 400);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <button type="button" onClick={() => window.print()} className="btn-prestige flex min-h-12 items-center justify-center px-5 text-label-ui font-semibold">
      Guardar em PDF
    </button>
  );
}
