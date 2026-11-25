// Motivo de uma eliminação (ADR-033 D3), igual em todos os formulários de eliminar. Sem JavaScript: os campos do
// titular dos dados aparecem sempre e o servidor só os exige com o primeiro motivo.
import {
  DELETION_CHANNEL_LABELS, DELETION_CHANNELS, DELETION_NOTE_MAX, DELETION_REASONS, type DeletionTarget, reasonLabel,
} from "@/domain/governance/deletion";

const select = "min-h-11 rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream focus:border-gold";

export function DeletionReasonFields({ target, mode, today }: { target: DeletionTarget; mode: "direct" | "request"; today: string }) {
  const who = target === "LEAD" ? "a pessoa" : "o cliente";
  return (
    <fieldset className="flex flex-col gap-3 rounded-xl border border-gold/20 p-4">
      <legend className="px-1 text-sm font-semibold text-cream">Motivo</legend>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-cream">Porque se elimina</span>
        <select name="reason" required defaultValue="" className={select}>
          <option value="" disabled>Escolha o motivo</option>
          {DELETION_REASONS.map((r) => <option key={r} value={r}>{reasonLabel(r, target)}</option>)}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-cream">Por onde {who} pediu</span>
          <select name="channel" defaultValue="" className={select}>
            <option value="">Não se aplica</option>
            {DELETION_CHANNELS.map((c) => <option key={c} value={c}>{DELETION_CHANNEL_LABELS[c]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-cream">Dia em que {who} pediu</span>
          <input type="date" name="subjectRequestedAt" max={today} className={select} />
        </label>
      </div>
      <p className="text-xs text-on-surface-variant">
        Só quando foi {who} a pedir para apagar. A política promete resposta em 30 dias, contados desse dia.
      </p>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-cream">Nota (obrigatória com «Outro»)</span>
        <input name="note" maxLength={DELETION_NOTE_MAX} className={select} autoComplete="off" />
        <span className="text-xs text-on-surface-variant">Sem nomes, telefones nem e-mails: a nota fica no registo das autorizações.</span>
      </label>
      {mode === "request" ? (
        <p className="text-sm text-gold-light">Nada é eliminado agora: o pedido vai para o titular (OWNER), que aprova ou recusa em «Autorizações».</p>
      ) : null}
    </fieldset>
  );
}
