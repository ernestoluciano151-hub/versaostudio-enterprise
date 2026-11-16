"use client";
import { useFormStatus } from "react-dom";

export function Submit({ children, variant = "primary" }: { children: React.ReactNode; variant?: "primary" | "ghost" | "danger" }) {
  const { pending } = useFormStatus();
  const style = variant === "primary"
    ? "btn-prestige"
    : variant === "danger"
      ? "rounded-full border border-danger/50 text-danger hover:bg-danger/10"
      : "rounded-full border border-gold/40 text-gold-light hover:bg-gold/10";
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={`${style} min-h-11 px-5 py-2.5 text-sm font-semibold disabled:opacity-60`}>
      {pending ? "Um momento…" : children}
    </button>
  );
}
