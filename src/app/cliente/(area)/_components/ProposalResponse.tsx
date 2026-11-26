"use client";
// Aprovar uma proposta ou pedir alterações (ADR-036 Fase 5). Pedir alterações abre o campo do comentário, que é
// obrigatório (o servidor e a base também o exigem).
import { useActionState, useId, useState } from "react";
import { RESPONSE_COMMENT_MAX } from "@/domain/portal/responses";
import { INPUT, Notice } from "../../entrar/_components/fields";
import { PortalIcon } from "../../_components/PortalIcon";
import { type FormState, respondProposalAction } from "../_actions/portal-actions";

const INITIAL: FormState = { status: "idle" };

export function ProposalResponse({ proposalId, title }: { proposalId: string; title: string }) {
  const [state, action, pending] = useActionState(respondProposalAction, INITIAL);
  const [mode, setMode] = useState<"choose" | "changes">("choose");
  const id = useId();

  if (state.status === "ok") return <Notice kind="success">{state.message}</Notice>;

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="proposalId" value={proposalId} />
      {state.status === "error" && state.message ? <Notice kind="error">{state.message}</Notice> : null}
      {mode === "changes" ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-comment`} className="label-caps text-primary">Que alterações pretende?</label>
          <textarea
            id={`${id}-comment`}
            name="comment"
            required
            rows={4}
            maxLength={RESPONSE_COMMENT_MAX}
            placeholder="Ex.: reduzir para dois dias de filmagem e incluir legendas em inglês."
            className={`${INPUT} min-h-28 py-3`}
          />
          <p className="text-body-sm text-on-surface-variant">Obrigatório. A equipa prepara uma nova versão da proposta.</p>
        </div>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        {mode === "choose" ? (
          <>
            <button type="submit" name="decision" value="approve" disabled={pending} className="btn-prestige flex min-h-12 flex-1 items-center justify-center gap-2 px-5 text-label-ui font-semibold disabled:opacity-60">
              <PortalIcon name="check" className="size-[18px]" />
              {pending ? "Um momento…" : "Aprovar proposta"}
              <span className="sr-only">: {title}</span>
            </button>
            <button type="button" onClick={() => setMode("changes")} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg border border-outline-variant px-5 text-label-ui text-on-surface hover:border-primary hover:text-primary">
              Pedir alterações
            </button>
          </>
        ) : (
          <>
            <button type="submit" name="decision" value="changes" disabled={pending} className="btn-prestige flex min-h-12 flex-1 items-center justify-center gap-2 px-5 text-label-ui font-semibold disabled:opacity-60">
              {pending ? "Um momento…" : "Enviar pedido de alterações"}
            </button>
            <button type="button" onClick={() => setMode("choose")} className="flex min-h-12 flex-1 items-center justify-center rounded-lg border border-outline-variant px-5 text-label-ui text-on-surface-variant hover:text-on-surface">
              Cancelar
            </button>
          </>
        )}
      </div>
    </form>
  );
}
