// Peças de interface do backoffice: mobile-first, alvos de toque ≥ 44 px, sem JavaScript obrigatório.
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand/BrandLogo";

export function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-4 py-10">
      <BrandLogo variant="full" className="self-center" />
      <div className="flex flex-col gap-2">
        <p className="label-caps text-gold">◆ Backoffice</p>
        <h1 className="font-display text-3xl font-bold text-cream">{title}</h1>
        {subtitle ? <p className="text-on-surface-variant">{subtitle}</p> : null}
      </div>
      <div className="glass flex flex-col gap-5 p-5 sm:p-6">{children}</div>
    </main>
  );
}

export function Field(props: {
  label: string; name: string; type?: string; autoComplete?: string; required?: boolean; defaultValue?: string;
  inputMode?: "numeric" | "text" | "email"; maxLength?: number; minLength?: number; pattern?: string; hint?: string; autoFocus?: boolean;
  /** Campos de data: só o calendário do browser; quem valida é o servidor. */
  min?: string; max?: string;
  /** Códigos e tokens: "none", senão o Safari do iPhone põe a primeira letra em maiúscula. */
  autoCapitalize?: "none" | "sentences" | "words"; autoCorrect?: "on" | "off"; spellCheck?: boolean;
}) {
  const { label, hint, ...input } = props;
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-semibold text-cream">{label}</span>
      <input
        {...input}
        type={input.type ?? "text"}
        className="min-h-11 rounded-xl border border-gold/30 bg-espresso-low px-4 py-2.5 text-cream placeholder:text-brown-mid focus:border-gold"
      />
      {hint ? <span className="text-xs text-on-surface-variant">{hint}</span> : null}
    </label>
  );
}

export function Alert({ kind, children }: { kind: "error" | "success" | "info"; children: ReactNode }) {
  const tone = kind === "error" ? "border-danger/50 text-danger" : kind === "success" ? "border-gold/50 text-gold-light" : "border-gold/20 text-on-surface-variant";
  return <p role={kind === "error" ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm ${tone}`}>{children}</p>;
}

export function Section({ title, children, description }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="glass flex flex-col gap-4 p-5 sm:p-6">
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-xl font-semibold text-cream">{title}</h2>
        {description ? <p className="text-sm text-on-surface-variant">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

export const ROLE_LABELS: Record<string, string> = {
  OWNER: "Titular", ADMIN: "Administrador", FINANCE_MANAGER: "Financeiro e comercial", PRODUCER: "Produção e vídeo",
  CONTENT_MANAGER: "Fotografia e conteúdo", CLIENT: "Cliente",
  // Papéis retirados (ADR-040): só aparecem no histórico (AuditLog de antes de 30/11).
  PHOTOGRAPHER: "Fotógrafo", VIDEOGRAPHER: "Videógrafo", EDITOR: "Editor", SALES: "Comercial", STAFF: "Colaborador",
};

export function formatDate(date: Date | string | null): string {
  if (!date) return "—";
  return new Intl.DateTimeFormat("pt-AO", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Luanda" }).format(new Date(date));
}

/**
 * Código de recuperação do 2FA (formato «abcde-fghij», com maiúsculas e minúsculas, que contam).
 * Regressão de 19/11: sem autoCapitalize="none", o Safari do iPhone escrevia a primeira letra em
 * maiúscula e o código certo era recusado.
 */
export function BackupCodeField() {
  return <Field label="Código de recuperação" name="code" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required maxLength={32} autoFocus hint="Escreva-o tal como o guardou: maiúsculas e minúsculas contam." />;
}
