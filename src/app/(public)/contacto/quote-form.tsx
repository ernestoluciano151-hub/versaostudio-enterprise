"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type FormEvent, startTransition, useActionState, useEffect, useRef, useSyncExternalStore } from "react";
import { CONTACT_PAGE } from "@/domain/content/pages";
import { BUDGET_RANGES, LEAD_LIMITS, PRIVACY_PATH, QUOTE_SERVICES, type QuoteServiceKey, urgentHref } from "@/domain/content/quote";
import { whatsappUrl } from "@/domain/content/site";
import { readFirstVisit } from "../_components/first-visit";
import { type QuoteState, submitQuote } from "./actions";
import { TurnstileField } from "./turnstile-field";

// Formulário de orçamento (SP-3, ADR-032). Validação no browser só para ajudar; quem decide é o servidor.
// O envio vai pelo onSubmit (sem o reset automático do React 19): com um erro, o que a pessoa escreveu fica.
// Sem JavaScript o botão fica desligado (o tempo de preenchimento e a chave do formulário vêm do browser);
// o WhatsApp e o telefone continuam ao lado.

const field = "min-h-11 w-full rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream placeholder:text-on-surface-variant/60 aria-[invalid=true]:border-danger";
const KEYS = new Set<string>(QUOTE_SERVICES.map((s) => s.key));
const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;
const noop = () => () => {};

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold text-cream">{label}</label>
      {hint ? <p id={`${id}-dica`} className="text-sm text-on-surface-variant">{hint}</p> : null}
      {children}
      {error ? <p id={`${id}-erro`} className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}

export function QuoteForm() {
  const params = useSearchParams();
  const [state, action, pending] = useActionState<QuoteState, FormData>(submitQuote, { status: "idle" });
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const opened = useRef({ started: 0, formKey: "" });
  const done = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLDivElement>(null);

  useEffect(() => {
    opened.current = { started: Date.now(), formKey: window.crypto.randomUUID() };
  }, []);

  useEffect(() => {
    if (state.status === "ok") done.current?.focus();
    else if (state.status !== "idle") summary.current?.focus();
  }, [state]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const visit = readFirstVisit();
    data.set("started", String(opened.current.started));
    data.set("formKey", opened.current.formKey);
    data.set("landing", visit?.landing ?? "");
    data.set("referrer", visit?.referrer ?? "");
    for (const k of UTM) data.set(k, visit?.utm[k] ?? "");
    startTransition(() => action(data));
  }

  const fromUrl = params.get("servico") ?? "";
  const service = KEYS.has(fromUrl) ? fromUrl : "";
  const errors = state.status === "invalid" ? state.fieldErrors : {};
  const pkg = (params.get("pacote") ?? "").slice(0, LEAD_LIMITS.package);
  const urgent = urgentHref(KEYS.has(service) ? (service as QuoteServiceKey) : undefined, pkg || undefined);
  const describe = (id: string, hint = false) => [hint ? `${id}-dica` : "", errors[id] ? `${id}-erro` : ""].filter(Boolean).join(" ") || undefined;

  if (state.status === "ok") {
    return (
      <div ref={done} tabIndex={-1} role="status" className="glass flex flex-col gap-4 p-6 md:p-8">
        <p className="font-display text-2xl font-bold text-cream">Pedido enviado</p>
        <p className="text-on-surface-variant">{CONTACT_PAGE.done}</p>
        <a href={urgent} rel="noopener" className="self-start rounded-full border border-gold/40 px-5 py-3 text-cream hover:bg-gold/10">Falar já no WhatsApp</a>
      </div>
    );
  }

  return (
    <form method="post" onSubmit={onSubmit} className="glass relative flex flex-col gap-5 p-6 md:p-8" aria-describedby="pedido-nota">
      <div ref={summary} tabIndex={-1} aria-live="polite">
        {state.status === "invalid" ? <p className="rounded-xl border border-danger/50 px-4 py-3 text-sm text-danger">Falta corrigir {Object.keys(errors).length === 1 ? "um campo" : "alguns campos"}. Veja as notas a vermelho.</p> : null}
        {state.status === "limited" ? (
          <p className="rounded-xl border border-danger/50 px-4 py-3 text-sm text-danger">
            Recebemos vários pedidos seguidos deste endereço. Tente daqui a {Math.ceil(state.retryAfterSeconds / 60)} min, ou <a href={urgent} className="underline">fale connosco no WhatsApp</a>.
          </p>
        ) : null}
        {state.status === "challenge" ? (
          <p className="rounded-xl border border-danger/50 px-4 py-3 text-sm text-danger">
            Não conseguimos confirmar o envio. Espere uns segundos e carregue outra vez em «Enviar pedido», ou <a href={urgent} className="underline">fale connosco no WhatsApp</a>.
          </p>
        ) : null}
        {state.status === "unavailable" ? (
          <p className="rounded-xl border border-danger/50 px-4 py-3 text-sm text-danger">
            Não conseguimos receber o pedido agora. <a href={whatsappUrl("Olá Versão Digital! Quero pedir um orçamento.")} className="underline">Fale connosco no WhatsApp</a> ou ligue-nos.
          </p>
        ) : null}
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        <Field id="name" label="Nome" error={errors.name}>
          <input id="name" name="name" required minLength={2} maxLength={LEAD_LIMITS.name} autoComplete="name" aria-invalid={Boolean(errors.name)} aria-describedby={describe("name")} className={field} />
        </Field>
        <Field id="phone" label="Telefone ou WhatsApp" error={errors.phone}>
          <input id="phone" name="phone" type="tel" required maxLength={LEAD_LIMITS.phone} autoComplete="tel" inputMode="tel" placeholder="+244 9xx xxx xxx" aria-invalid={Boolean(errors.phone)} aria-describedby={describe("phone")} className={field} />
        </Field>
        <Field id="email" label="E-mail (opcional)" error={errors.email}>
          <input id="email" name="email" type="email" maxLength={LEAD_LIMITS.email} autoComplete="email" aria-invalid={Boolean(errors.email)} aria-describedby={describe("email")} className={field} />
        </Field>
        <Field id="company" label="Empresa ou marca (opcional)" error={errors.company}>
          <input id="company" name="company" maxLength={LEAD_LIMITS.company} autoComplete="organization" aria-invalid={Boolean(errors.company)} aria-describedby={describe("company")} className={field} />
        </Field>
        <Field id="service" label="Serviço" error={errors.service}>
          {/* A chave volta a montar o campo quando um cartão da Página Inicial muda o serviço no endereço. */}
          <select key={service} id="service" name="service" required defaultValue={service} aria-invalid={Boolean(errors.service)} aria-describedby={describe("service")} className={field}>
            <option value="" disabled>Escolha um serviço</option>
            {QUOTE_SERVICES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Field>
        <Field id="budget" label="Orçamento estimado (opcional)" error={errors.budget}>
          <select id="budget" name="budget" defaultValue="" aria-invalid={Boolean(errors.budget)} aria-describedby={describe("budget")} className={field}>
            <option value="">Prefiro não indicar</option>
            {BUDGET_RANGES.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
          </select>
        </Field>
        <Field id="taxId" label="NIF (opcional)" hint="Da empresa ou o seu. Ajuda a preparar a proposta e a factura." error={errors.taxId}>
          <input id="taxId" name="taxId" maxLength={LEAD_LIMITS.taxId} autoComplete="off" inputMode="text" spellCheck={false} placeholder="5000000000" aria-invalid={Boolean(errors.taxId)} aria-describedby={describe("taxId", true)} className={field} />
        </Field>
        <Field id="package" label="Pacote (opcional)" error={errors.package}>
          <input id="package" name="package" maxLength={LEAD_LIMITS.package} defaultValue={pkg} aria-invalid={Boolean(errors.package)} aria-describedby={describe("package")} className={field} />
        </Field>
      </div>

      <Field id="message" label="O que precisa?" hint="A data, o local, o tipo de trabalho, o que tiver em mente." error={errors.message}>
        <textarea id="message" name="message" required minLength={LEAD_LIMITS.messageMin} maxLength={LEAD_LIMITS.message} rows={5} aria-invalid={Boolean(errors.message)} aria-describedby={describe("message", true)} className={field} />
      </Field>

      {/* Armadilha para robôs: invisível e fora da ordem do teclado. Quem a preenche não é uma pessoa. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="website">Não preencha este campo</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="flex items-start gap-3 text-on-surface-variant">
          <input type="checkbox" name="consent" value="sim" required aria-invalid={Boolean(errors.consent)} aria-describedby={errors.consent ? "consent-erro" : undefined} className="mt-1 size-5 shrink-0 accent-gold" />
          <span>Autorizo a Versão Digital a usar estes dados para responder ao pedido, como explica a <Link href={PRIVACY_PATH} className="text-gold-light underline">política de privacidade</Link>.</span>
        </label>
        {errors.consent ? <p id="consent-erro" className="text-sm text-danger">{errors.consent}</p> : null}
      </div>

      <TurnstileField attempt={state} />

      <div className="flex flex-col gap-3 sm:flex-row">
        <button type="submit" disabled={pending || !hydrated} className="btn-prestige px-6 py-3 text-center disabled:opacity-60">
          {pending ? "A enviar…" : "Enviar pedido"}
        </button>
        <a href={urgent} rel="noopener" className="rounded-full border border-gold/40 px-6 py-3 text-center text-cream hover:bg-gold/10">Orçamento urgente no WhatsApp</a>
      </div>
      <p id="pedido-nota" className="text-sm text-on-surface-variant">Respondemos em menos de 24 horas, num dia útil.</p>
    </form>
  );
}
