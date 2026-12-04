import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { viewPublicRequest } from "@/application/billing/payment-requests";
import { paymentsDeps } from "@/infra/payments/container";
import { PayView } from "./pay-view";
import { StatusWatcher } from "./status-watcher";

// /pagar/<código> (ADR-046 §3): quem recebe o link vê a quem paga, o quê, quanto e os dados para pagar, sem conta.
// Um código desconhecido (ou os pagamentos desligados) dá 404, igual para todos os casos. Limite por endereço
// no caso de uso (60 por minuto); o endereço vem só do X-Real-IP escrito pelo Nginx.
// Sem loading.tsx de propósito: com ele o Next envia a resposta (200) antes de saber que o código não existe, e o
// 404 deixava de ser 404 (visto no e2e a 04/12).
export const dynamic = "force-dynamic";

export default async function PayPage({ params }: { params: Promise<{ codigo: string }> }) {
  const deps = paymentsDeps();
  if (deps === null) notFound();
  const { codigo } = await params;
  const ip = (await headers()).get("x-real-ip");
  const r = await viewPublicRequest(deps, codigo, ip);
  if (!r.ok) {
    if (r.code === "not_found") notFound();
    return (
      <section className="glass flex flex-col gap-2 p-5 sm:p-6" role="alert">
        <h1 className="font-display text-2xl font-bold text-cream">Demasiados pedidos seguidos</h1>
        <p className="text-sm text-on-surface-variant">Por segurança, espere um minuto e volte a abrir esta página.</p>
      </section>
    );
  }
  return (
    <>
      <PayView view={r.view} />
      <StatusWatcher code={codigo} shown={{ state: r.view.state, referenceState: r.view.referenceState }} />
    </>
  );
}
