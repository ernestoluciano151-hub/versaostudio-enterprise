// O que a página /pagar/<código> mostra (ADR-046 §3, D5). Componente de servidor e puro: recebe a vista já
// estreita do caso de uso (só o primeiro nome, nunca o NIF, o e-mail nem o telefone do cliente) e a hora.
// O estado vai sempre em texto, nunca só pela cor; a zona do estado é anunciada quando muda.
import type { PublicRequestView } from "@/application/billing/payment-requests";
import { PAYEE, formatRequestAmount as money, groupReference } from "@/domain/billing/payment-request";
import { SITE } from "@/domain/content/site";
import { formatDateTime } from "@/domain/portal/format";
import { CopyButton } from "./copy-button";

const WHATSAPP = `https://wa.me/${SITE.whatsapp}`;

type Tone = "warning" | "success" | "neutral";
const TONES: Record<Tone, string> = {
  warning: "border-gold/50 bg-gold/10 text-gold-light",
  success: "border-success/50 bg-success-container text-success",
  neutral: "border-brown-mid/60 bg-espresso-low text-on-surface-variant",
};

function status(view: PublicRequestView): { tone: Tone; label: string; text: string } {
  if (view.state === "paid") return { tone: "success", label: "Pago", text: "Recebemos o seu pagamento. Obrigado." };
  if (view.state === "cancelled") return { tone: "neutral", label: "Cancelado", text: "Este pedido de pagamento foi cancelado. Não precisa de pagar nada por este link." };
  if (view.referenceState === "active") return { tone: "warning", label: "Por pagar", text: "Depois de pagar, esta página actualiza-se sozinha. A confirmação pode levar alguns minutos." };
  if (view.referenceState === "expired") return { tone: "warning", label: "Referência expirada", text: "A referência deste pagamento expirou. Peça-nos uma nova pelo WhatsApp: o valor continua o mesmo." };
  return { tone: "warning", label: "A preparar a referência", text: "Ainda não há referência para este pagamento. Volte a abrir esta página daqui a pouco ou fale connosco pelo WhatsApp." };
}

export function PayView({ view }: { view: PublicRequestView }) {
  const s = status(view);
  const ref = view.reference;
  return (
    <article className="flex flex-col gap-6" aria-labelledby="pagamento-titulo">
      <header className="flex flex-col gap-2">
        <p className="label-caps text-gold">◆ Pagamento</p>
        <h1 id="pagamento-titulo" className="font-display text-3xl font-bold text-cream">
          {view.firstName ? `Olá, ${view.firstName}` : "Pagamento"}
        </h1>
        <p className="text-sm text-on-surface-variant">Pagamento a <strong className="font-semibold text-cream">{PAYEE.name}</strong>, NIF {PAYEE.taxId}.</p>
      </header>

      <section className="glass flex flex-col gap-4 p-5 sm:p-6" aria-label="Resumo do pagamento">
        <div role="status" aria-live="polite" className="flex flex-col gap-2" data-testid="estado-pagamento">
          <span className={`inline-flex items-center gap-2 self-start rounded-full border px-3 py-1 text-sm font-semibold ${TONES[s.tone]}`}>
            <span aria-hidden="true" className="size-2 rounded-full bg-current" />
            {s.label}
          </span>
          <p className="text-sm text-on-surface-variant">{s.text}</p>
        </div>
        <dl className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-on-surface-variant">Descrição</dt>
            <dd className="break-words text-cream">{view.description}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-on-surface-variant">Montante</dt>
            <dd className="font-display text-3xl font-bold text-cream tabular-nums" data-testid="montante">{money(view.amountMinor, view.currency)}</dd>
          </div>
        </dl>
      </section>

      {view.state === "open" && ref !== null ? (
        <section className="glass flex flex-col gap-4 p-5 sm:p-6" aria-labelledby="dados-titulo">
          <div className="flex flex-col gap-1">
            <h2 id="dados-titulo" className="font-display text-xl font-semibold text-cream">Dados para pagar</h2>
            <p className="text-sm text-on-surface-variant">
              No Multicaixa Express, num ATM ou no balcão do banco, escolha «Pagamentos por referência» e use estes dados.
            </p>
          </div>
          <dl className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-gold/20 p-3">
              <div className="flex min-w-0 flex-col">
                <dt className="text-xs text-on-surface-variant">Entidade</dt>
                <dd className="font-mono text-2xl text-cream tabular-nums" data-testid="entidade">{ref.entity}</dd>
              </div>
              <CopyButton value={ref.entity} label="Entidade" />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-gold/20 p-3">
              <div className="flex min-w-0 flex-col">
                <dt className="text-xs text-on-surface-variant">Referência</dt>
                <dd className="font-mono text-2xl break-all text-cream tabular-nums" data-testid="referencia">{groupReference(ref.reference)}</dd>
              </div>
              <CopyButton value={ref.reference} label="Referência" />
            </div>
            <div className="flex flex-col gap-0.5 px-3">
              <dt className="text-xs text-on-surface-variant">Montante a pagar</dt>
              <dd className="text-cream tabular-nums">{money(view.amountMinor, view.currency)}</dd>
            </div>
            <div className="flex flex-col gap-0.5 px-3">
              <dt className="text-xs text-on-surface-variant">Válida até</dt>
              <dd className="text-cream tabular-nums">{formatDateTime(ref.expiresAt)} (hora de Luanda)</dd>
            </div>
          </dl>
        </section>
      ) : null}

      <p className="text-sm text-on-surface-variant">
        Dúvidas?{" "}
        <a href={WHATSAPP} rel="noopener noreferrer" target="_blank" className="inline-flex min-h-11 items-center text-gold-light underline underline-offset-4">
          Fale connosco pelo WhatsApp<span className="sr-only"> (abre noutra janela)</span>
        </a>
      </p>
    </article>
  );
}
