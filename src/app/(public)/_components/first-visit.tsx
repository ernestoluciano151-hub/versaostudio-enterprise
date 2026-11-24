"use client";
import { useEffect } from "react";

// Origem da visita para o pedido de orçamento (SP-3): a primeira página da sessão, o site de onde veio e as
// etiquetas utm. Fica só no sessionStorage deste separador; vai para o servidor apenas se a pessoa enviar o
// formulário (política de privacidade, «Que dados recolhemos»). Sem cookies.
export const FIRST_VISIT_KEY = "vd:first-visit";

export interface FirstVisit {
  readonly landing: string;
  readonly referrer: string;
  readonly utm: Readonly<Record<string, string>>;
}

const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;

export function readFirstVisit(): FirstVisit | null {
  try {
    const raw = window.sessionStorage.getItem(FIRST_VISIT_KEY);
    return raw ? (JSON.parse(raw) as FirstVisit) : null;
  } catch {
    return null;
  }
}

export function FirstVisitTracker() {
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(FIRST_VISIT_KEY)) return;
      const url = new URL(window.location.href);
      const utm: Record<string, string> = {};
      for (const k of UTM) {
        const v = url.searchParams.get(k);
        if (v) utm[k] = v.slice(0, 300);
      }
      let referrer = "";
      if (document.referrer) {
        const r = new URL(document.referrer);
        if (r.origin !== url.origin) referrer = `${r.origin}${r.pathname}`.slice(0, 300);
      }
      const visit: FirstVisit = { landing: `${url.pathname}${url.search}`.slice(0, 300), referrer, utm };
      window.sessionStorage.setItem(FIRST_VISIT_KEY, JSON.stringify(visit));
    } catch {
      // sessionStorage bloqueado: o pedido segue sem a origem.
    }
  }, []);
  return null;
}
