"use client";
// Erro inesperado no backoffice: mensagem genérica, sem detalhes internos (o digest liga aos logs).
export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
      <h1 className="font-display text-2xl text-cream">Algo correu mal</h1>
      <p className="text-on-surface-variant">Não foi possível concluir o pedido. Tente de novo; se continuar, indique esta referência: <code className="text-gold-light">{error.digest ?? "—"}</code></p>
      <button onClick={reset} className="btn-prestige min-h-11 px-5">Tentar de novo</button>
    </main>
  );
}
