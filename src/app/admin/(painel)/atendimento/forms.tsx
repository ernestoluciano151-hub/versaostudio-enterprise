"use client";
// Responder ao cliente e mudar o estado de um pedido (ADR-048, Etapas 1 e 2). O servidor volta a decidir tudo.
// Enter não envia (no telemóvel muda de linha); o botão envia. Depois de um erro, o texto volta ao campo.
import { useActionState, useEffect, useId, useRef } from "react";
import { MESSAGE_MAX } from "@/domain/portal/messages";
import type { RequestStatusValue } from "@/domain/portal/service-request";
import { ActionForm } from "../../_components/action-form";
import { Submit } from "../../_components/submit";
import { Alert } from "../../_components/ui";
import { type ReplyState, changeStatusAction, replyAction } from "./actions";
import { REQUEST_STATUS } from "./labels";

const FIELD = "w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-2.5 text-on-surface focus:border-primary aria-[invalid=true]:border-danger";

/** `conversation`: «p:<projectId>» ou «c:<clientId>» (src/domain/conversations/links.ts). */
export function ReplyForm({ conversation }: { conversation: string }) {
  const [state, action] = useActionState<ReplyState, FormData>(replyAction, {});
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  useEffect(() => {
    if (state.sent) form.current?.reset();
  }, [state.sent]);
  return (
    // data-live-keep: escrever não trava a actualização da conversa; o texto fica (ADR-048 §3.5).
    <form ref={form} action={action} className="flex flex-col gap-2" data-live-keep>
      <input type="hidden" name="conversation" value={conversation} />
      <label htmlFor={`${id}-body`} className="text-label-ui text-on-surface">Responder ao cliente</label>
      <textarea
        id={`${id}-body`} name="body" required rows={3} maxLength={MESSAGE_MAX} defaultValue={state.kept ?? ""}
        aria-describedby={`${id}-help`} aria-invalid={state.error ? true : undefined} className={`${FIELD} min-h-24`}
      />
      <span id={`${id}-help`} className="text-body-sm text-on-surface-variant">Até {MESSAGE_MAX} caracteres. O cliente vê a resposta na Área do Cliente.</span>
      {state.error ? <Alert kind="error">{state.error}</Alert> : null}
      <div className="sm:self-end"><Submit>Enviar resposta</Submit></div>
    </form>
  );
}

export function StatusForm({ requestId, current, options }: { requestId: string; current: RequestStatusValue; options: readonly RequestStatusValue[] }) {
  const id = useId();
  return (
    <ActionForm action={changeStatusAction} className="flex flex-col gap-3">
      <input type="hidden" name="requestId" value={requestId} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label htmlFor={`${id}-status`} className="flex flex-col gap-1.5">
          <span className="text-label-ui text-on-surface">Mudar o estado (agora: {REQUEST_STATUS[current].label})</span>
          <select id={`${id}-status`} name="status" required defaultValue={options[0]} className={`${FIELD} min-h-11`}>
            {options.map((s) => <option key={s} value={s}>{REQUEST_STATUS[s].label}</option>)}
          </select>
        </label>
        <div><Submit variant="ghost">Mudar o estado</Submit></div>
      </div>
    </ActionForm>
  );
}
