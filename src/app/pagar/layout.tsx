import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { PAYEE } from "@/domain/billing/payment-request";

// Página de pagamento (ADR-046 §3). Fora do layout do site público de propósito: sem medição de visitas (o endereço
// leva o código do link) e sem menu, para quem paga ver só o pagamento. Não indexável; o Referer não sai daqui.
export const metadata: Metadata = {
  title: "Pagamento",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

export default function PayLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-gold/15 bg-espresso/90">
        <div className="mx-auto flex max-w-xl items-center px-4 py-3">
          <Link href="/" className="shrink-0 rounded-lg"><BrandLogo variant="header" /></Link>
        </div>
      </header>
      <main id="conteudo" className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-8">{children}</main>
      <footer className="border-t border-gold/15 px-4 py-5 text-center text-xs text-on-surface-variant">
        {PAYEE.name} · NIF {PAYEE.taxId}
      </footer>
    </div>
  );
}
