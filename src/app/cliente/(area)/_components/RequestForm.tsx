"use client";
// «Novo pedido de serviço» (ADR-036 Fase 5): um dos 6 serviços, descrição, prazo desejado e projecto opcional.
// As regras são as do domínio, repetidas no servidor; aqui só a ajuda ao preencher.
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { REQUEST_ATTACHMENTS, REQUEST_DESCRIPTION_MAX, REQUEST_DESCRIPTION_MIN } from "@/domain/portal/service-request";
import { INPUT, Notice, Submit } from "../../entrar/_components/fields";
import { type FormState, submitRequestAction } from "../_actions/portal-actions";

const INITIAL: FormState = { status: "idle" };

export function RequestForm(props: {
  services: readonly { key: string; name: string }[];
  projects: readonly { id: string; name: string }[];
  /** `AAAA-MM-DD` de hoje e do último dia aceite, em Luanda. */
  minDate: string;
  maxDate: string;
}) {
  const { services, projects, minDate, maxDate } = props;
  const [state, action] = useActionState(submitRequestAction, INITIAL);
  const [length, setLength] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const id = useId();
  useEffect(() => {
    if (state.status === "ok") formRef.current?.reset();
  }, [state.nonce, state.status]);
  const err = state.fields ?? {};
  const kinds = REQUEST_ATTACHMENTS.extensions.map((e) => e.toUpperCase()).join(", ");

  return (
    <form ref={formRef} action={action} onReset={() => setLength(0)} noValidate className="flex flex-col gap-4">
      {state.status === "ok" && state.message ? <Notice kind="success">{state.message}</Notice> : null}
      {state.status === "error" && state.message ? <Notice kind="error">{state.message}</Notice> : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-service`} className="label-caps text-primary">Tipo de serviço</label>
        <select id={`${id}-service`} name="serviceKey" required defaultValue="" aria-invalid={!!err.serviceKey} aria-describedby={err.serviceKey ? `${id}-service-err` : undefined} className={INPUT}>
          <option value="" disabled>Escolha um serviço</option>
          {services.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
        </select>
        {err.serviceKey ? <p id={`${id}-service-err`} className="text-body-sm text-danger">{err.serviceKey}</p> : null}
      </div>

      {projects.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-project`} className="label-caps text-primary">Projecto (opcional)</label>
          <select id={`${id}-project`} name="projectId" defaultValue="" className={INPUT}>
            <option value="">Um pedido novo, sem projecto</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={`${id}-desc`} className="label-caps text-primary">O que precisa</label>
          <span className="text-body-sm text-on-surface-variant tabular-nums" aria-live="polite">{length}/{REQUEST_DESCRIPTION_MAX}</span>
        </div>
        <textarea
          id={`${id}-desc`}
          name="description"
          required
          rows={5}
          minLength={REQUEST_DESCRIPTION_MIN}
          maxLength={REQUEST_DESCRIPTION_MAX}
          onChange={(e) => setLength(e.currentTarget.value.length)}
          placeholder="Ex.: vídeo de 60 segundos para o lançamento do novo produto, com filmagem na loja de Talatona."
          aria-invalid={!!err.description}
          aria-describedby={`${id}-desc-hint${err.description ? ` ${id}-desc-err` : ""}`}
          className={`${INPUT} min-h-32 py-3`}
        />
        <p id={`${id}-desc-hint`} className="text-body-sm text-on-surface-variant">Pelo menos {REQUEST_DESCRIPTION_MIN} caracteres: objectivo, local, datas e o que já tem.</p>
        {err.description ? <p id={`${id}-desc-err`} className="text-body-sm text-danger">{err.description}</p> : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-date`} className="label-caps text-primary">Prazo desejado (opcional)</label>
        <input id={`${id}-date`} name="desiredBy" type="date" min={minDate} max={maxDate} aria-invalid={!!err.desiredBy} aria-describedby={err.desiredBy ? `${id}-date-err` : undefined} className={INPUT} />
        {err.desiredBy ? <p id={`${id}-date-err`} className="text-body-sm text-danger">{err.desiredBy}</p> : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="label-caps text-primary">Anexos</span>
        <p className="rounded-lg border border-dashed border-outline-variant px-3 py-3 text-body-sm text-on-surface-variant">
          Ainda não é possível juntar ficheiros aqui. Envie-os ao seu gestor de conta pelo WhatsApp ou por e-mail
          (até {REQUEST_ATTACHMENTS.maxFiles} ficheiros de {kinds}, com 50 MB cada).
        </p>
      </div>

      <Submit icon="arrowRight">Enviar pedido</Submit>
    </form>
  );
}
