"use client";
// Pergunta o estado de 5 em 5 segundos enquanto o separador está visível, e logo que volta a ficar visível (quem
// paga sai para a aplicação do banco e volta). Quando muda, pede ao servidor a página outra vez. Pára quando o
// pedido fica pago ou cancelado, ou ao fim de 15 minutos sem mudanças. Respeita o Retry-After.
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { FIRST_POLL_MS, NETWORK_ERROR_MS, POLL_IDLE_LIMIT_MS, nextStep, type PayStatus } from "./poll";

export function StatusWatcher({ code, shown }: { code: string; shown: PayStatus }) {
  const router = useRouter();
  const { state, referenceState } = shown;

  useEffect(() => {
    if (state !== "open") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let inFlight = false;
    let startedAt = Date.now();
    const current: PayStatus = { state, referenceState };
    const url = `/api/pagar/${encodeURIComponent(code)}/estado`;

    const schedule = (ms: number) => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(poll, ms);
    };

    async function poll() {
      if (stopped || inFlight || document.visibilityState !== "visible") return;
      if (Date.now() - startedAt > POLL_IDLE_LIMIT_MS) return;
      inFlight = true;
      try {
        const response = await fetch(url, { cache: "no-store", headers: { Accept: "application/json" } });
        const body: unknown = response.status === 200 ? await response.json().catch(() => null) : null;
        const step = nextStep(current, { status: response.status, retryAfter: response.headers.get("retry-after"), body });
        if (step.kind === "refresh") {
          // Com os dados novos, o efeito recomeça com o estado novo; se a página não mudar, volta a perguntar.
          router.refresh();
          schedule(FIRST_POLL_MS);
        } else if (step.kind === "wait") {
          schedule(step.ms);
        } else {
          stopped = true;
        }
      } catch {
        schedule(NETWORK_ERROR_MS);
      } finally {
        inFlight = false;
      }
    }

    const onVisible = () => {
      if (document.visibilityState !== "visible" || stopped) return;
      startedAt = Date.now();
      clearTimeout(timer);
      void poll();
    };

    document.addEventListener("visibilitychange", onVisible);
    schedule(FIRST_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [code, state, referenceState, router]);

  return null;
}
