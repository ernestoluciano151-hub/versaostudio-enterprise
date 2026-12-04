"use client";
import { useState } from "react";

/** Copia um valor (a referência, a entidade) para colar na aplicação do banco. Sem área de transferência, não faz nada. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }
  return (
    <button type="button" onClick={copy} className="min-h-11 shrink-0 rounded-full border border-gold/40 px-4 text-sm font-semibold text-gold-light hover:bg-gold/10">
      {copied ? "Copiado" : "Copiar"}<span className="sr-only"> {label}</span>
      <span role="status" className="sr-only">{copied ? `${label} copiada.` : ""}</span>
    </button>
  );
}
