import Link from "next/link";
import type { ReactNode } from "react";
import { scopeOf } from "@/domain/identity/authorization";
import { signOutAction } from "../actions";
import { Submit } from "../_components/submit";
import { ROLE_LABELS } from "../_components/ui";
import { requireStaff } from "../_lib/guard";
import { BrandLogo } from "@/components/brand/BrandLogo";

// Camada 2 (ADR-014 §2.6): sem actor da equipa com 2FA, nada abaixo deste layout é desenhado.
export default async function PanelLayout({ children }: { children: ReactNode }) {
  const { actor, session, organizationName } = await requireStaff();
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col gap-6 px-4 py-6 md:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/admin" className="rounded-lg"><BrandLogo variant="header" /></Link>
          <div className="flex flex-col">
            <span className="label-caps text-gold">◆ {organizationName}</span>
            <span className="text-sm text-on-surface-variant">{session.user.name} · {ROLE_LABELS[actor.role]}</span>
          </div>
        </div>
        <nav className="flex flex-wrap items-center gap-2 text-sm">
          <Link href="/admin" className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">Início</Link>
          {/* A UI esconde o que não se pode usar; quem protege é o requirePermission. */}
          {scopeOf(actor, "lead:read") ? <Link href="/admin/leads" className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">Pedidos</Link> : null}
          {scopeOf(actor, "user:read") ? <Link href="/admin/equipa" className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">Equipa</Link> : null}
          {scopeOf(actor, "file:read") || scopeOf(actor, "file:upload") ? <Link href="/admin/ficheiros" className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">Ficheiros</Link> : null}
          {scopeOf(actor, "deliverable:read") ? <Link href="/admin/entregaveis" className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">Entregáveis</Link> : null}
          {scopeOf(actor, "org:read") ? <Link href="/admin/armazenamento" className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">Armazenamento</Link> : null}
          <Link href="/admin/conta" className="rounded-full px-3 py-2 text-cream hover:bg-gold/10">A minha conta</Link>
          <form action={signOutAction}><Submit variant="ghost">Sair</Submit></form>
        </nav>
      </header>
      <main className="flex flex-col gap-6">{children}</main>
    </div>
  );
}
