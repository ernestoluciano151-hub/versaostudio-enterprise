"use client";
import { useEffect, useRef } from "react";
import { TURNSTILE_FIELD, TURNSTILE_SCRIPT_SRC, TURNSTILE_SITE_KEY, turnstileWidget } from "@/domain/content/turnstile";

// Widget do Cloudflare Turnstile no formulário de orçamento (SP-3.10, ADR-032 §2.3). Em modo «Managed», quase
// sempre confirma sozinho, sem a pessoa fazer nada. O widget acrescenta ao formulário o campo
// cf-turnstile-response, que o servidor confirma na Cloudflare. Só em produção e com a chave do site.
// Cada resposta vale uma vez: depois de um envio recusado, o formulário pede uma nova (`attempt`).

type TurnstileApi = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string | undefined;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile")));
    script.onerror = () => {
      loading = null;
      reject(new Error("turnstile"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export function TurnstileField({ attempt, nodeEnv = process.env.NODE_ENV }: { attempt: unknown; nodeEnv?: string }) {
  const widget = turnstileWidget(TURNSTILE_SITE_KEY, nodeEnv);
  const box = useRef<HTMLDivElement>(null);
  const id = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!widget || !box.current) return;
    let cancelled = false;
    const el = box.current;
    loadTurnstile()
      .then((api) => {
        if (cancelled || id.current) return;
        id.current = api.render(el, {
          sitekey: widget.siteKey,
          action: widget.action,
          "response-field-name": TURNSTILE_FIELD,
          theme: "dark",
          size: "flexible",
          appearance: "interaction-only",
        });
      })
      // Sem o script (bloqueado ou sem rede): o servidor recusa sem resposta e o formulário manda para o WhatsApp.
      .catch(() => {});
    return () => {
      cancelled = true;
      if (id.current) window.turnstile?.remove(id.current);
      id.current = undefined;
    };
    // A chave e a acção são constantes do build: o efeito corre uma vez por montagem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (id.current) window.turnstile?.reset(id.current);
  }, [attempt]);

  if (!widget) return null;
  return <div ref={box} className="min-h-0" data-turnstile="" />;
}
