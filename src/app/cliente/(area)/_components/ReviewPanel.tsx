"use client";
// Uma versão para aprovação (ADR-042 Fase 5, «Aguardam a sua aprovação» do Stitch): linha do tempo com as notas por
// timecode, nota no momento escolhido, e a decisão: aprovar ou pedir alterações (comentário obrigatório).
// TODO(ADR-042 D2): o vídeo e as notas guardadas chegam com as entidades de feature/paineis-equipa. Até lá só há
// itens de exemplo (fora de produção): as acções são validadas no servidor mas nada fica guardado, e o ecrã di-lo.
import { useActionState, useEffect, useId, useRef, useState } from "react";
import type { PortalReview } from "@/application/portal/dto";
import { formatDateTime } from "@/domain/portal/format";
import { formatTimecode, NOTE_MAX, RESPONSE_COMMENT_MAX } from "@/domain/portal/responses";
import { INPUT, Notice } from "../../entrar/_components/fields";
import { PortalIcon } from "../../_components/PortalIcon";
import { addReviewNoteAction, type FormState, respondReviewAction } from "../_actions/portal-actions";

const INITIAL: FormState = { status: "idle" };

interface Note { id: string; timecodeMs: number | null; authorName: string; fromClient: boolean; text: string }

export function ReviewPanel({ review, viewerName }: { review: PortalReview; viewerName: string }) {
  const id = useId();
  const duration = review.durationSec ?? 0;
  const [position, setPosition] = useState(0);
  const [notes, setNotes] = useState<Note[]>(() => review.comments.map((c) => ({ id: c.id, timecodeMs: c.timecodeMs, authorName: c.authorName, fromClient: c.fromClient, text: c.text })));
  // A nota entra na lista quando o servidor a aceita (num exemplo, só neste ecrã).
  const [noteState, noteAction, notePending] = useActionState(async (prev: FormState, form: FormData) => {
    const result = await addReviewNoteAction(prev, form);
    if (result.status === "ok") {
      const timecodeMs = Number(form.get("timecodeMs"));
      const text = String(form.get("text") ?? "").trim();
      setNotes((list) => [...list, { id: `local-${result.nonce ?? Date.now()}`, timecodeMs, authorName: viewerName, fromClient: true, text }]);
    }
    return result;
  }, INITIAL);
  const [decisionState, decisionAction, decisionPending] = useActionState(respondReviewAction, INITIAL);
  const noteForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (noteState.status === "ok") noteForm.current?.reset();
  }, [noteState.nonce, noteState.status]);

  const sorted = [...notes].sort((a, b) => (a.timecodeMs ?? 0) - (b.timecodeMs ?? 0));
  const decided = decisionState.status === "ok";

  return (
    <article aria-labelledby={`${id}-title`} className="flex flex-col gap-4 rounded-xl border border-outline-variant/60 bg-surface-low/80 p-4 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="label-caps text-outline">{review.projectName}</p>
          <h3 id={`${id}-title`} className="font-display text-headline-sm font-semibold text-on-surface">
            {review.title} <span className="text-primary">· {review.versionLabel}</span>
          </h3>
          <p className="text-body-sm text-on-surface-variant">Enviada a {formatDateTime(review.submittedAt)}</p>
        </div>
        {review.example ? <span className="rounded-full bg-warning-container px-2.5 py-0.5 text-xs font-semibold text-warning">Exemplo</span> : null}
      </header>

      {review.example ? (
        <Notice kind="info">Este item é um exemplo para mostrar como vai funcionar: pode experimentar, mas nada fica guardado.</Notice>
      ) : null}

      {review.kind === "video" ? (
        <>
          <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-espresso text-on-surface-variant">
            <div className="flex flex-col items-center gap-2 px-4 text-center">
              <PortalIcon name="video" className="size-10 text-primary" />
              <p className="text-body-sm">{review.example ? "Exemplo sem vídeo: escolha o momento na linha do tempo." : "Pré-visualização do vídeo"}</p>
            </div>
            <span className="absolute bottom-2 right-2 rounded bg-surface-lowest/80 px-2 py-0.5 font-mono text-xs text-on-surface tabular-nums">
              {formatTimecode(position * 1000)} / {formatTimecode(duration * 1000)}
            </span>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor={`${id}-time`} className="label-caps text-primary">Momento do vídeo</label>
            <div className="relative">
              <input
                id={`${id}-time`}
                type="range"
                min={0}
                max={duration}
                step={1}
                value={position}
                onChange={(e) => setPosition(Number(e.currentTarget.value))}
                aria-valuetext={formatTimecode(position * 1000)}
                className="h-11 w-full accent-primary"
              />
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-2 bottom-0 h-2">
                {sorted.filter((n) => n.timecodeMs !== null && duration > 0).map((n) => (
                  <span key={n.id} className={`absolute size-2 -translate-x-1/2 rounded-full ${n.fromClient ? "bg-primary" : "bg-secondary"}`} style={{ left: `${Math.min(100, ((n.timecodeMs ?? 0) / (duration * 1000)) * 100)}%` }} />
                ))}
              </div>
            </div>
          </div>

          <form
            ref={noteForm}
            action={noteAction}
            className="flex flex-col gap-2"
          >
            <input type="hidden" name="reviewId" value={review.id} />
            <input type="hidden" name="timecodeMs" value={position * 1000} />
            <input type="hidden" name="durationSec" value={review.durationSec ?? ""} />
            <label htmlFor={`${id}-note`} className="label-caps text-primary">Nota em {formatTimecode(position * 1000)}</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input id={`${id}-note`} name="text" required maxLength={NOTE_MAX} placeholder="Ex.: o logótipo aparece muito pequeno aqui." className={INPUT} />
              <button type="submit" disabled={notePending} className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-lg border border-primary px-4 text-label-ui text-primary hover:bg-primary hover:text-on-primary disabled:opacity-60">
                {notePending ? "Um momento…" : "Registar nota"}
              </button>
            </div>
            {noteState.status === "error" && noteState.message ? <Notice kind="error">{noteState.message}</Notice> : null}
          </form>

          <div className="flex flex-col gap-2">
            <h4 className="label-caps text-on-surface-variant">Notas desta versão</h4>
            {sorted.length === 0 ? <p className="text-body-sm text-on-surface-variant">Ainda sem notas.</p> : (
              <ul className="flex flex-col gap-2">
                {sorted.map((n) => (
                  <li key={n.id} className="flex gap-3 rounded-lg bg-surface-container/60 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => setPosition(Math.round((n.timecodeMs ?? 0) / 1000))}
                      className="flex min-h-11 shrink-0 items-center rounded font-mono text-xs text-primary tabular-nums hover:underline"
                    >
                      {n.timecodeMs === null ? "—" : formatTimecode(n.timecodeMs)}
                      <span className="sr-only">: ir para este momento</span>
                    </button>
                    <p className="min-w-0 text-body-sm text-on-surface">
                      <span className="font-semibold">{n.fromClient ? n.authorName : "Equipa Versão Digital"}:</span> {n.text}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : (
        <div className="flex aspect-[3/1] w-full items-center justify-center rounded-lg bg-espresso text-on-surface-variant">
          <div className="flex flex-col items-center gap-2 px-4 text-center">
            <PortalIcon name="camera" className="size-8 text-primary" />
            <p className="text-body-sm">{review.example ? "Exemplo sem fotografias." : "Selecção de fotografias"}</p>
          </div>
        </div>
      )}

      {decided ? (
        <Notice kind="success">{decisionState.message}</Notice>
      ) : (
        <form action={decisionAction} className="flex flex-col gap-3 border-t border-outline-variant/60 pt-4">
          <input type="hidden" name="reviewId" value={review.id} />
          <label htmlFor={`${id}-comment`} className="label-caps text-primary">Comentário</label>
          <textarea
            id={`${id}-comment`}
            name="comment"
            rows={3}
            maxLength={RESPONSE_COMMENT_MAX}
            aria-describedby={`${id}-comment-hint`}
            placeholder="Obrigatório para pedir alterações. Opcional ao aprovar."
            className={`${INPUT} min-h-24 py-3`}
          />
          <p id={`${id}-comment-hint`} className="text-body-sm text-on-surface-variant">Ao aprovar, a equipa é avisada e prepara a versão final.</p>
          {decisionState.status === "error" && decisionState.message ? <Notice kind="error">{decisionState.message}</Notice> : null}
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <button type="submit" name="decision" value="approve" disabled={decisionPending} className="btn-prestige flex min-h-12 flex-1 items-center justify-center gap-2 px-5 text-label-ui font-semibold disabled:opacity-60">
              <PortalIcon name="check" className="size-[18px]" />
              Aprovar versão {review.versionLabel}
            </button>
            <button type="submit" name="decision" value="changes" disabled={decisionPending} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg border border-outline-variant px-5 text-label-ui text-on-surface hover:border-primary hover:text-primary disabled:opacity-60">
              Pedir alterações
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
