"use client";
// Escrever ao projecto (ADR-042 Fase 5) ou na conversa de atendimento (ADR-048 D2: `projectId` = «atendimento»). Enter não envia (no telemóvel muda de linha); o botão envia.
import { useActionState, useEffect, useId, useRef } from "react";
import { CLIENT_SERVICE_CONVERSATION } from "@/domain/conversations/links";
import { MESSAGE_MAX } from "@/domain/portal/messages";
import { INPUT, Notice, Submit } from "../../entrar/_components/fields";
import { type FormState, sendMessageAction } from "../_actions/portal-actions";

const INITIAL: FormState = { status: "idle" };

export function MessageComposer({ projectId }: { projectId: string }) {
  const [state, action] = useActionState(sendMessageAction, INITIAL);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  useEffect(() => {
    if (state.status === "ok") form.current?.reset();
  }, [state.nonce, state.status]);
  return (
    // data-live-keep: escrever não trava a actualização da conversa; o texto fica (ADR-048 §3.5).
    <form ref={form} action={action} className="flex flex-col gap-2" data-live-keep>
      <input type="hidden" name="projectId" value={projectId} />
      <label htmlFor={`${id}-body`} className="label-caps text-primary">Nova mensagem</label>
      <textarea id={`${id}-body`} name="body" required rows={3} maxLength={MESSAGE_MAX} placeholder={projectId === CLIENT_SERVICE_CONVERSATION ? "Escreva ao seu gestor de conta…" : "Escreva à equipa deste projecto…"} className={`${INPUT} min-h-24 py-3`} />
      {state.status === "error" && state.message ? <Notice kind="error">{state.message}</Notice> : null}
      <div className="sm:self-end sm:w-56"><Submit icon="arrowRight">Enviar mensagem</Submit></div>
    </form>
  );
}
