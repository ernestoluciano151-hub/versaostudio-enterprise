"use client";
// Campos da entrada do cliente (ADR-036 Fase 3, ecrã «Entrada» do Stitch). Alvos de toque de 44 px, rótulos
// sempre visíveis, erros com texto e anunciados (role="alert"), sem depender só da cor.
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { useFormStatus } from "react-dom";
import { passwordStrength } from "@/domain/identity/client-access";
import { PortalIcon, type PortalIconName } from "../../_components/PortalIcon";

export function Notice({ kind, children }: { kind: "error" | "success" | "info"; children: ReactNode }) {
  const styles = {
    error: "border-danger/40 bg-error-container text-on-error-container",
    success: "border-success/40 bg-success-container text-success",
    info: "border-outline-variant bg-surface-container text-on-surface-variant",
  }[kind];
  const icon: PortalIconName = kind === "error" ? "alert" : kind === "success" ? "check" : "clock";
  return (
    <div role={kind === "error" ? "alert" : "status"} className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-body-sm ${styles}`}>
      <PortalIcon name={icon} className="mt-0.5 size-[18px]" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export const INPUT = "min-h-12 w-full min-w-0 rounded-lg border border-outline-variant bg-surface-lowest px-3 text-body-md text-on-surface placeholder:text-outline focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";

export function TextField(props: Omit<ComponentProps<"input">, "className"> & { label: string; icon?: PortalIconName; hint?: string; aside?: ReactNode }) {
  const { label, icon, hint, aside, id: givenId, ...input } = props;
  const autoId = useId();
  const id = givenId ?? autoId;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="label-caps text-primary">{label}</label>
        {aside}
      </div>
      <div className="relative">
        {icon ? <PortalIcon name={icon} className="pointer-events-none absolute left-3 top-1/2 size-[18px] -translate-y-1/2 text-outline" /> : null}
        <input id={id} {...input} aria-describedby={hint ? `${id}-hint` : undefined} className={`${INPUT} ${icon ? "pl-10" : ""}`} />
      </div>
      {hint ? <p id={`${id}-hint`} className="text-body-sm text-on-surface-variant">{hint}</p> : null}
    </div>
  );
}

/** Palavra-passe com «mostrar/ocultar». Com `email`, mostra o indicador de força (só orientação: decide o servidor). */
export function PasswordField(props: { name: string; label: string; autoComplete: "current-password" | "new-password"; aside?: ReactNode; meterFor?: string }) {
  const { name, label, autoComplete, aside, meterFor } = props;
  const id = useId();
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState("");
  const strength = meterFor === undefined ? null : passwordStrength(value, meterFor);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="label-caps text-primary">{label}</label>
        {aside}
      </div>
      <div className="relative">
        <PortalIcon name="key" className="pointer-events-none absolute left-3 top-1/2 size-[18px] -translate-y-1/2 text-outline" />
        <input
          id={id}
          name={name}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          required
          maxLength={128}
          value={value}
          onChange={(e) => setValue(e.currentTarget.value)}
          aria-describedby={strength ? `${id}-strength` : undefined}
          className={`${INPUT} pl-10 pr-12`}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
          aria-controls={id}
          className="absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-lg text-on-surface-variant hover:text-primary"
        >
          <PortalIcon name={visible ? "eyeOff" : "eye"} className="size-5" label={visible ? "Ocultar palavra-passe" : "Mostrar palavra-passe"} />
        </button>
      </div>
      {strength ? (
        <div id={`${id}-strength`} className="flex flex-col gap-1.5" aria-live="polite">
          <div aria-hidden="true" className="grid grid-cols-4 gap-1.5">
            {[1, 2, 3, 4].map((step) => (
              <span
                key={step}
                className={`h-1.5 rounded-full ${step <= strength.score ? (strength.score <= 1 ? "bg-danger" : strength.score === 2 ? "bg-warning" : "bg-success") : "bg-surface-high"}`}
              />
            ))}
          </div>
          <p className="flex flex-wrap justify-between gap-x-3 text-body-sm text-on-surface-variant">
            <span>Força: <strong className="text-on-surface">{strength.label}</strong></span>
            <span>Pelo menos 12 caracteres. Uma frase com várias palavras é boa escolha.</span>
          </p>
        </div>
      ) : null}
    </div>
  );
}

export function Submit({ children, icon = "arrowRight" }: { children: ReactNode; icon?: PortalIconName }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className="btn-prestige flex min-h-12 w-full items-center justify-center gap-2 px-5 text-label-ui font-semibold disabled:opacity-60">
      {pending ? "Um momento…" : <>{children}<PortalIcon name={icon} className="size-[18px]" /></>}
    </button>
  );
}

/** Código de 6 dígitos: um só campo (cola de uma vez e funciona com o preenchimento automático do telemóvel). */
export function CodeField({ label = "Código de 6 dígitos" }: { label?: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="label-caps text-primary">{label}</label>
      <input
        id={id}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 ]{6,7}"
        maxLength={7}
        required
        placeholder="••••••"
        className={`${INPUT} text-center font-display text-headline-sm tracking-[0.5em]`}
      />
    </div>
  );
}
