"use client";
import { createContext, useActionState, useContext, type ComponentProps, type ReactNode } from "react";
import type { FormState } from "../_lib/form";
import { Alert, Field } from "./ui";

const Kept = createContext<Readonly<Record<string, string>>>({});

/** Formulário com server action e mensagens. Os valores de uso único aparecem uma vez. */
export function ActionForm({ action, children, className }: { action: (state: FormState, form: FormData) => Promise<FormState>; children: ReactNode; className?: string }) {
  const [state, formAction] = useActionState(action, {});
  return (
    <form action={formAction} className={className ?? "flex flex-col gap-4"}>
      {state.error ? <Alert kind="error">{state.error}</Alert> : null}
      {state.success ? <Alert kind="success">{state.success}</Alert> : null}
      {state.secretLink ? (
        <div className="flex flex-col gap-2 rounded-xl border border-gold/40 p-4">
          <p className="text-sm text-cream">Copie este link e envie-o pelo canal habitual (WhatsApp). Só aparece agora{state.expiresAt ? `; válido até ${state.expiresAt}` : ""}.</p>
          <input readOnly value={state.secretLink} onFocus={(e) => e.currentTarget.select()} className="min-h-11 w-full rounded-lg bg-espresso-low px-3 text-xs text-gold-light" aria-label="Link de uso único" />
        </div>
      ) : null}
      <Kept.Provider value={state.kept ?? {}}>{children}</Kept.Provider>
    </form>
  );
}

/** Campo que recupera o valor devolvido pela action depois de um erro. O React repõe o formulário
 *  depois de cada submissão; como a reposição usa o `defaultValue`, o valor guardado sobrevive. */
export function KeptField({ fallback, ...props }: Omit<ComponentProps<typeof Field>, "defaultValue"> & { fallback?: string }) {
  const kept = useContext(Kept);
  return <Field {...props} defaultValue={kept[props.name] ?? fallback ?? ""} />;
}
