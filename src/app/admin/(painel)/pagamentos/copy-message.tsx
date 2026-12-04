"use client";
// «Copiar mensagem» para o WhatsApp (ADR-046 D2), como nos convites. Nada fica guardado no browser.
import { useState } from "react";

export function CopyMessage({ message, label = "Mensagem para o cliente" }: { message: string; label?: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <textarea
        readOnly
        value={message}
        rows={5}
        aria-label={label}
        onFocus={(e) => e.currentTarget.select()}
        className="w-full rounded-lg border border-outline-variant/60 bg-surface-container px-3 py-2 text-body-sm text-on-surface"
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={copy} className="btn-prestige min-h-11 px-5 py-2.5 text-sm font-semibold">Copiar mensagem</button>
        <span role="status" className="text-body-sm text-on-surface-variant">
          {copied === true ? "Copiada." : copied === false ? "Não foi possível copiar: seleccione o texto e copie à mão." : ""}
        </span>
      </div>
    </div>
  );
}
